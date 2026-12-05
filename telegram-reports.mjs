import { requestTelegram } from './telegram-api.mjs';
import { dueTaskTimers, nextTelegramWake, queueExpiredTimers } from './telegram-events.mjs';
import { openSecret, sealSecret } from './secret-box.mjs';
import { taskReachedDeadline, taskTimeZone } from './public/tasks.js';

const day = 86_400_000;
const officeOffset = 4 * 3_600_000;
const defaultTime = '18:00';
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateLabel = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: taskTimeZone });
const tokenCount = new Intl.NumberFormat('ru-RU', { useGrouping: 'always' });
const recentStates = { queued: 'в очереди', running: 'в работе', failed: 'ошибка', complete: 'ответ получен' };

function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function nextTelegramReport(time, now) {
  const [hours, minutes] = time.split(':').map(Number);
  const start = Math.floor((now + officeOffset) / day) * day - officeOffset;
  const candidate = start + (hours * 60 + minutes) * 60_000;
  return candidate > now ? candidate : candidate + day;
}

function summarize(rows, max = 8) {
  return [...rows.slice(0, max).map((text) => `• ${text}`), ...(rows.length > max ? [`… ещё ${rows.length - max}`] : [])];
}

function printable(value, maxLength = 76) {
  const text = String(value ?? '').replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim();
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 1).replace(/[\ud800-\udbff]$/u, '').trimEnd() + '…';
}

const bold = (text) => ({ text, type: 'bold' });
const italic = (text) => ({ text, type: 'italic' });

function telegramMessage(lines) {
  const entities = [];
  let offset = 0;
  const text = lines.map((line) => {
    const value = typeof line === 'string' ? line : line.text;
    // Telegram entity ranges use UTF-16 code units, as does JavaScript string length.
    if (line.type && value.length) entities.push({ type: line.type, offset, length: value.length });
    offset += value.length + 1;
    return value;
  }).join('\n');
  return { text, entities };
}

function formatAlert({ title, detail }) {
  const icon = title === 'Задача выполнена' ? '✅' : '⏱️';
  const [task, ...details] = detail.split('\n');
  return telegramMessage([bold(`${icon} ${title}`), italic('SHIFT HQ'), '', bold(task), ...details]);
}

export function formatDailyReport(room, now = Date.now()) {
  const since = now - day;
  const recent = (at) => Number.isFinite(at) && at > since && at <= now;
  const done = room.tasks.filter(({ status }) => status === 'done');
  const onTime = [];
  const late = [];
  const untimed = [];
  for (const task of done) {
    const completedAt = task.completedAt ?? [...(task.history ?? [])].reverse()
      .find(({ type, detail }) => type === 'status' && /^Готово(?:$| · )/u.test(detail))?.at;
    if (!recent(completedAt)) continue;
    const limit = task.timer?.limitMs;
    const expired = task.completedAfterLimit ?? taskReachedDeadline(task, completedAt);
    const hasDeadline = task.deadline || (Number.isFinite(limit) && limit > 0);
    const group = expired ? late : hasDeadline ? onTime : untimed;
    group.push(printable(task.title));
  }
  const completedCount = onTime.length + late.length + untimed.length;
  const completedGroups = [['В срок', onTime], ['После срока', late], ['Без срока и лимита', untimed]];
  const completedLines = completedGroups.filter(([, titles]) => titles.length)
    .flatMap(([label, titles]) => [bold(`${label} — ${titles.length}`), ...summarize(titles, titles.length)]);
  const emptyGroups = completedGroups.filter(([, titles]) => !titles.length).map(([label]) => `${label} — 0`);
  if (completedCount && emptyGroups.length) completedLines.push(italic(emptyGroups.join(' · ')));

  const open = room.tasks.filter(({ status }) => status !== 'done');
  const openLines = [['doing', 'В работе'], ['todo', 'К выполнению']].flatMap(([status, label]) => {
    const tasks = open.filter((task) => task.status === status);
    const rows = tasks.map(({ title, owner }) => `${printable(title)} · ${printable(owner, 24) || 'без исполнителя'}`);
    return [bold(`${label} — ${tasks.length}`), ...summarize(rows, 4)];
  });
  const agentUpdates = [];
  let answers = 0;
  let failures = 0;
  let inFlight = 0;
  let input = 0;
  let output = 0;
  for (const { title, apiResult, apiJob } of room.tasks) {
    if (recent(apiResult?.completedAt)) {
      answers++;
      input += apiResult.usage?.input ?? 0;
      output += apiResult.usage?.output ?? 0;
      agentUpdates.push(`${printable(apiResult.agentName, 38)} · ответ получен · ${printable(title)}`);
    }
    if (['queued', 'running'].includes(apiJob?.status)) inFlight++;
    else if (apiJob?.status === 'failed' && recent(apiJob.updatedAt)) failures++;
    else continue;
    agentUpdates.push(`${printable(apiJob.agentName, 38)} · ${recentStates[apiJob.status]} · ${printable(title)}`);
  }
  const taskNames = new Map(room.tasks.map(({ id, title }) => [id, title]));
  for (const { taskId, stage, updated } of room.runs ?? []) {
    if (stage === 'complete' && recent(updated)) {
      answers++;
      agentUpdates.push(`Парное ревью завершено · ${printable(taskNames.get(taskId))}`);
    } else if (['draft', 'review'].includes(stage)) {
      inFlight++;
      agentUpdates.push(`Парное ревью в работе · ${printable(taskNames.get(taskId))}`);
    }
  }
  return telegramMessage([
    bold('📋 SHIFT HQ · Ежедневный отчёт'),
    italic(`${dateLabel.format(now)} · Астрахань`),
    '',
    bold(`✅ Выполнено за 24 часа — ${completedCount}`),
    `Всего готово на доске — ${done.length}`,
    ...completedLines,
    '',
    bold(`📌 Открытые задачи — ${open.length}`),
    ...openLines,
    '',
    bold(`🤖 API-агенты — ${room.agents.filter(({ kind }) => kind === 'api').length}`),
    `Ответов за 24 часа — ${answers} · Ошибок — ${failures}`,
    `В очереди или в работе — ${inFlight}`,
    ...summarize(agentUpdates, 6),
    ...(input || output ? [italic(`Токены · ${tokenCount.format(input)} на входе / ${tokenCount.format(output)} на выходе`)] : []),
  ]);
}

export function createTelegramReports({ getRoom, saveRoom, schedule = () => {}, getKey, available = true, fetcher }) {
  const sending = new WeakMap();
  const wakeAt = (room) => sending.get(room) ?? nextTelegramWake(room);
  const reschedule = (id, room) => {
    const next = wakeAt(room);
    return schedule(id, Number.isFinite(next) ? next : null);
  };

  function settings(room) {
    const config = room.telegramReport;
    return {
      available, configured: Boolean(config), chatId: config?.chatId ?? '', time: config?.time ?? defaultTime,
      nextAt: config?.nextAt ?? null, lastDelivery: config?.lastDelivery ?? null, lastAlert: config?.lastAlert ?? null,
    };
  }

  function changeKey() {
    try {
      const key = getKey();
      if (key?.length === 32) return key;
    } catch { /* The configuration error below avoids exposing key material or paths. */ }
    reject(503, 'На сервере недоступен ключ шифрования отчётов.');
  }

  async function send(id, config, payload) {
    let token;
    try { token = openSecret(config.secret, changeKey(), id); }
    catch { reject(503, 'Ключ шифрования изменился. Введи токен бота снова.'); }
    await requestTelegram(token, 'sendMessage', { chat_id: config.chatId, ...payload,
      link_preview_options: { is_disabled: true } }, { fetcher });
  }

  async function deliverDaily(id, room, config, now) {
    if (config.nextAt > now) return;
    // Reserve the daily attempt before I/O, so a replay cannot send the same report twice.
    const reservation = { nextAt: nextTelegramReport(config.time, now), lastDelivery: { at: now, status: 'sending' } };
    saveRoom(id, { ...room, telegramReport: { ...config, ...reservation } });
    Object.assign(config, reservation);
    await reschedule(id, room);
    if (room.telegramReport !== config) return;
    let delivery;
    try {
      await send(id, config, formatDailyReport(room, now));
      delivery = { at: Date.now(), status: 'sent' };
    } catch (error) {
      delivery = { at: Date.now(), status: 'failed', message: error.message };
    }
    if (room.telegramReport === config) {
      config.lastDelivery = delivery;
      saveRoom(id, room);
    }
  }

  async function deliverAlert(id, room, config, now) {
    if (sending.has(room)) return;
    const event = room.telegramEvents?.find(({ nextAt }) => nextAt <= now);
    if (!event) return;
    const reserved = { ...event, attempts: event.attempts + 1, nextAt: now + 30_000 };
    const events = room.telegramEvents.map((item) => item === event ? reserved : item);
    saveRoom(id, { ...room, telegramEvents: events });
    room.telegramEvents = events;
    sending.set(room, reserved.nextAt);
    let delivery;
    let retry = false;
    try {
      await reschedule(id, room);
      if (!room.telegramEvents?.includes(reserved)) return;
      await send(id, config, formatAlert(reserved));
      delivery = { at: Date.now(), status: 'sent' };
    } catch (error) {
      retry = Boolean(error.retryAfter && reserved.attempts < 3);
      if (retry) reserved.nextAt = Date.now() + error.retryAfter * 1000;
      delivery = { at: Date.now(), status: retry ? 'retry' : 'failed', message: error.retryAfter || error.status
        ? error.message : 'Telegram отклонил отправку. Проверь настройки бота.' };
    } finally {
      sending.delete(room);
      if (room.telegramEvents?.includes(reserved)) {
        if (!retry) room.telegramEvents.splice(room.telegramEvents.indexOf(reserved), 1);
        room.telegramReport.lastAlert = delivery;
        saveRoom(id, room);
      }
      await reschedule(id, room);
    }
  }

  async function deliver(id, now = Date.now()) {
    const room = getRoom(id);
    const config = room?.telegramReport;
    if (!config) return;
    if (queueExpiredTimers(room, dueTaskTimers(room, now), now)) saveRoom(id, room);
    const results = await Promise.allSettled([deliverAlert(id, room, config, now), deliverDaily(id, room, config, now)]);
    const failed = results.find(({ status }) => status === 'rejected');
    if (failed) throw failed.reason;
  }

  async function handle(id, room, data, now = Date.now()) {
    switch (data.action) {
      case 'settings':
        return { settings: settings(room) };
      case 'preview': {
        const { text, entities } = formatDailyReport(room, now);
        return { preview: text, previewEntities: entities };
      }
      case 'save': {
        const chatId = typeof data.chatId === 'string' ? data.chatId.trim() : '';
        const token = typeof data.token === 'string' ? data.token.trim() : '';
        const previous = room.telegramReport;
        if (!/^-?[1-9]\d{0,15}$/.test(chatId) || typeof data.time !== 'string' || !validTime.test(data.time)) {
          reject(400, 'Проверь числовой Chat ID и время отправки.');
        }
        if ((!previous && !token) || (token && !/^\d{1,20}:[A-Za-z0-9_-]{20,128}$/.test(token))) reject(400, 'Введи токен Telegram-бота.');
        const key = changeKey();
        const secret = token ? sealSecret(token, key, id) : previous.secret;
        const nextAt = previous?.time === data.time ? previous.nextAt : nextTelegramReport(data.time, now);
        const sameDestination = previous?.chatId === chatId && !token;
        if (!sameDestination) delete room.telegramEvents;
        room.telegramReport = { chatId, time: data.time, secret, nextAt, lastDelivery: previous?.lastDelivery ?? null,
          alertsSince: sameDestination ? previous.alertsSince ?? now : now, lastAlert: sameDestination ? previous.lastAlert : null };
        saveRoom(id, room);
        await reschedule(id, room);
        return { settings: settings(room) };
      }
      case 'disable':
        delete room.telegramReport;
        delete room.telegramEvents;
        saveRoom(id, room);
        await schedule(id, null);
        return { settings: settings(room) };
      case 'test':
        if (!room.telegramReport) reject(409, 'Сначала сохрани настройки бота.');
        try { await send(id, room.telegramReport, formatDailyReport(room, now)); }
        catch (error) { reject(error.status ?? 502, error.message); }
        return { sent: true };
      default:
        reject(400, 'Неизвестная команда Telegram-отчёта.');
    }
  }

  return { deliver, handle, reschedule, wakeAt };
}

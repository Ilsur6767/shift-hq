import assert from 'node:assert/strict';
import test from 'node:test';
import { createTelegramReports, formatDailyReport, nextTelegramReport } from '../telegram-reports.mjs';
import { dueTaskTimers, nextTelegramWake, queueCompletedTask, queueExpiredTimers } from '../telegram-events.mjs';
import { applyTaskAction } from '../public/tasks.js';

const now = Date.UTC(2026, 11, 4, 13);
const fixtureToken = '123456789:only_example_token_for_unit-tests';

function fixture(fetcher, beforeSave = () => {}) {
  const room = {
    agents: [{ id: 'real', kind: 'api', name: 'Редактор' }],
    runs: [],
    tasks: [
      { title: 'Готов новый план', status: 'done', completedAt: now - 60_000 },
      { title: 'Прежний план', status: 'done', completedAt: now - 172_800_000 },
      { title: 'Проверить оценку', status: 'todo' },
      { title: 'Переписать руководство', status: 'doing', owner: 'Антон',
        apiResult: { agentName: 'Редактор', completedAt: now - 120_000, text: 'Приватный текст ответа', usage: { input: 100, output: 50 } } },
      { title: 'Дождаться ревью', status: 'todo', apiJob: { agentName: 'Редактор', status: 'queued' } },
    ],
  };
  const snapshots = [];
  const alarms = [];
  const service = createTelegramReports({
    getRoom: () => room,
    saveRoom: (_id, value) => {
      beforeSave();
      snapshots.push(JSON.stringify(value));
    },
    schedule: (_id, next) => alarms.push(next),
    getKey: () => Buffer.alloc(32, 7),
    fetcher,
  });
  const request = (data) => service.handle('room', room, data, now);
  return { room, service, snapshots, alarms, request };
}

test('a failed room save leaves alerts and daily reports available for the next tick', async () => {
  let failNextSave = false;
  let messages = 0;
  const { room, service, request } = fixture(async () => {
    messages++;
    return Response.json({ ok: true });
  }, () => {
    if (!failNextSave) return;
    failNextSave = false;
    throw new Error('test database unavailable');
  });
  await request({ action: 'save', token: fixtureToken, chatId: '123456789', time: '18:00' });
  queueCompletedTask(room, { title: 'Проверили запись' }, { name: 'Руководитель' }, now);
  failNextSave = true;
  await assert.rejects(service.deliver('room', now), /test database unavailable/);
  assert.equal(room.telegramEvents[0].attempts, 0);
  assert.equal(room.telegramEvents[0].nextAt, now);
  assert.equal(messages, 0);
  await service.deliver('room', now);
  assert.equal(messages, 1);
  assert.equal(room.telegramEvents.length, 0);

  const nextAt = room.telegramReport.nextAt;
  failNextSave = true;
  await assert.rejects(service.deliver('room', nextAt), /test database unavailable/);
  assert.equal(room.telegramReport.nextAt, nextAt);
  assert.equal(room.telegramReport.lastDelivery, null);
  await service.deliver('room', nextAt);
  assert.equal(messages, 2);
  assert.equal(room.telegramReport.lastDelivery.status, 'sent');
});

test('daily summary reflects completed, open, queued and answered work without the content of agent replies', () => {
  const { room } = fixture();
  const { text: report } = formatDailyReport(room, now);
  assert.match(report, /Выполнено за 24 часа — 1\nВсего готово на доске — 2/);
  assert.match(report, /Без срока и лимита — 1\n• Готов новый план/);
  assert.match(report, /Открытые задачи — 3\nВ работе — 1\n• Переписать руководство · Антон\nК выполнению — 2/);
  assert.match(report, /Редактор · ответ получен · Переписать руководство/);
  assert.match(report, /Редактор · в очереди · Дождаться ревью/);
  assert.match(report, /100 на входе \/ 50 на выходе/);
  assert.doesNotMatch(report, /Приватный текст ответа|Прежний план/);
});

test('daily report lists on-time, late and untimed completions separately', () => {
  const { room } = fixture();
  const completion = now - 60_000;
  room.tasks.push(
    { title: 'Проверили вовремя', status: 'done', completedAt: completion,
      completedAfterLimit: false, timer: { limitMs: 60_000, elapsedMs: 59_999 } },
    { title: 'Закрыли после сброса таймера', status: 'done', completedAt: completion,
      completedAfterLimit: true, timer: { limitMs: 60_000, elapsedMs: 0 } },
    { title: 'Закрыли на исчерпанном лимите', status: 'done',
      history: [{ type: 'status', detail: 'Готово · таймер на паузе', at: completion }],
      timer: { limitMs: 60_000, elapsedMs: 0, startedAt: completion - 60_000 } },
    { title: 'Таймер без лимита', status: 'done', completedAt: completion,
      completedAfterLimit: false, timer: { limitMs: null, elapsedMs: 90_000 } },
    { title: 'Просрочена и открыта', status: 'doing', timer: { limitMs: 60_000, elapsedMs: 70_000 } },
  );
  const { text: report } = formatDailyReport(room, now);
  assert.match(report, /Выполнено за 24 часа — 5\n/);
  assert.match(report, /В срок — 1\n• Проверили вовремя\nПосле срока — 2\n• Закрыли после сброса таймера\n• Закрыли на исчерпанном лимите\nБез срока и лимита — 2\n• Готов новый план\n• Таймер без лимита/);
  assert.doesNotMatch(report.split('\n\n')[1], /Просрочена и открыта|Прежний план/);
});

test('a full daily report lists every completion within Telegram’s message limit', () => {
  const { room } = fixture();
  room.tasks = Array.from({ length: 30 }, (_, index) => {
    const done = index < 22;
    return {
      title: `Задача ${index} `.padEnd(86, 'я'), status: done ? 'done' : 'todo',
      owner: 'А'.repeat(24), completedAt: done ? now - 60_000 : undefined,
      timer: { limitMs: 60_000 }, completedAfterLimit: index % 2 === 0,
      apiResult: { agentName: 'А'.repeat(38), completedAt: now - 60_000, usage: { input: 2_000_000, output: 2_000_000 } },
    };
  });
  const { text: report } = formatDailyReport(room, now);
  const completions = report.split('\n\n')[1];
  assert.equal(completions.match(/^• /gm).length, 22);
  assert.ok(report.length <= 4096, `Report length: ${report.length}`);
});

test('Telegram preview and test delivery share emphasis ranges and preserve literal task names', async () => {
  let message;
  const { room, request } = fixture(async (_destination, options) => {
    message = JSON.parse(options.body);
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  room.tasks[0].title = '👩‍💻 <b>Тест</b> & результат';
  await request({ action: 'save', token: fixtureToken, chatId: '123456789', time: '18:00' });
  const { preview, previewEntities } = await request({ action: 'preview' });
  await request({ action: 'test' });
  assert.equal(message.text, preview);
  assert.deepEqual(message.entities, previewEntities);
  assert.equal(message.parse_mode, undefined);
  assert.ok(message.text.includes('👩‍💻 <b>Тест</b> & результат'));
  const headings = message.entities.filter(({ type }) => type === 'bold')
    .map(({ offset, length }) => message.text.slice(offset, offset + length));
  assert.ok(headings.includes('📋 SHIFT HQ · Ежедневный отчёт'));
  assert.ok(headings.includes('📌 Открытые задачи — 3'));
  assert.ok(headings.includes('🤖 API-агенты — 1'));
});

test('daily delivery is scheduled in Astrakhan, survives service re-entry and reserves one attempt before sending', async () => {
  let sent = 0;
  const system = fixture(async (destination, options) => {
    sent++;
    assert.equal(new URL(destination).hostname, 'api.telegram.org');
    assert.equal(options.redirect, 'manual');
    assert.equal(JSON.parse(options.body).chat_id, '-1001234567890');
    const { text, entities } = JSON.parse(options.body);
    assert.match(text, /Ежедневный отчёт/);
    assert.match(text, /Без срока и лимита — 1\n• Готов новый план\nВ срок — 0 · После срока — 0/);
    assert.equal(entities[0].type, 'bold');
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  const { settings } = await system.request({ action: 'save', token: fixtureToken, chatId: '-1001234567890', time: '18:00' });
  assert.equal(settings.nextAt, now + 3_600_000);
  assert.equal(system.alarms[0], settings.nextAt);
  assert.ok(!JSON.stringify(settings).includes(fixtureToken));
  assert.ok(!system.snapshots.some((snapshot) => snapshot.includes(fixtureToken)));
  await system.service.deliver('room', now);
  assert.equal(sent, 0);
  await Promise.all([system.service.deliver('room', settings.nextAt), system.service.deliver('room', settings.nextAt)]);
  assert.equal(sent, 1);
  assert.equal(system.alarms.at(-1), settings.nextAt + 86_400_000);
  assert.equal(nextTelegramReport('18:00', settings.nextAt), settings.nextAt + 86_400_000);
  assert.equal(system.room.telegramReport.lastDelivery.status, 'sent');
  await system.request({ action: 'disable' });
  assert.equal(system.alarms.at(-1), null);
  assert.equal(system.room.telegramReport, undefined);
});

test('delivery errors are retained without writing Telegram response data or bot credentials', async () => {
  const system = fixture(async () => Response.json({ ok: false, description: fixtureToken }, { status: 403 }));
  const { settings } = await system.request({ action: 'save', token: fixtureToken, chatId: '123456789', time: '18:00' });
  await system.service.deliver('room', settings.nextAt);
  assert.equal(system.room.telegramReport.lastDelivery.status, 'failed');
  assert.match(system.room.telegramReport.lastDelivery.message, /Chat ID/);
  assert.ok(!system.snapshots.some((snapshot) => snapshot.includes(fixtureToken)));
  await assert.rejects(system.request({ action: 'save', chatId: 'invalid', time: '18:00' }), { status: 400 });
});

test('a timer wakes the report service at its deadline and only alerts once per goal', async () => {
  const messages = [];
  const system = fixture(async (_destination, options) => {
    messages.push(JSON.parse(options.body));
    return Response.json({ ok: true, result: { message_id: messages.length } });
  });
  const { room, service } = system;
  const member = { id: 'manager', name: 'Ильсур' };
  await system.request({ action: 'save', token: fixtureToken, chatId: '123456789', time: '18:00' });
  const task = { id: 'timer', status: 'todo', title: 'Проверить сборку' };
  room.tasks.push(task);
  const timer = (operation, at, minutes) =>
    applyTaskAction(room, member, { action: 'task-timer', id: task.id, operation, minutes }, { now: at });
  timer('start', now, 1);
  timer('pause', now + 30_000);
  assert.equal(nextTelegramWake(room), room.telegramReport.nextAt);
  timer('start', now + 45_000);
  assert.equal(nextTelegramWake(room), now + 75_000);
  await service.deliver('room', now + 74_999);
  assert.equal(messages.length, 0);
  await Promise.all([service.deliver('room', now + 75_000), service.deliver('room', now + 75_000)]);
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /⏱️ Время по таймеру истекло\nSHIFT HQ\n\nПроверить сборку/);
  assert.equal(messages[0].entities[0].type, 'bold');
  assert.equal(task.timer.startedAt, now + 45_000);
  timer('pause', now + 80_000);
  timer('start', now + 85_000);
  await service.deliver('room', now + 85_000);
  assert.equal(messages.length, 1);

  timer('reset', now + 95_000);
  timer('start', now + 100_000);
  const completion = now + 160_000;
  const before = dueTaskTimers(room, completion);
  applyTaskAction(room, member, { action: 'task-status', id: task.id, status: 'done' }, { now: completion });
  assert(queueExpiredTimers(room, before, completion));
  assert(queueCompletedTask(room, task, member, completion));
  assert.equal(nextTelegramWake(room), completion);
  await service.deliver('room', completion);
  await service.deliver('room', completion);
  assert.equal(messages.length, 3);
  assert.match(messages[1].text, /Время по таймеру истекло/);
  assert.match(messages[2].text, /✅ Задача выполнена\nSHIFT HQ\n\nПроверить сборку/);
  const [completionHeading] = messages[2].entities;
  assert.equal(messages[2].text.slice(0, completionHeading.length), '✅ Задача выполнена');
});

test('calendar deadlines wake Telegram independently of work sessions and classify completion', async () => {
  const messages = [];
  const system = fixture(async (_destination, options) => {
    messages.push(JSON.parse(options.body).text);
    return Response.json({ ok: true, result: { message_id: messages.length } });
  });
  await system.request({ action: 'save', token: fixtureToken, chatId: '123456789', time: '18:00' });
  const { room, service } = system;
  const member = { id: 'manager', name: 'Ильсур' };
  const deadlineAt = now + 60_000;
  const add = (title) => applyTaskAction(room, member, { action: 'task-add', title, deadlineAt },
    { now, createId: () => title });
  const early = add('Закрыта вовремя');
  const late = add('Закрыта позже');
  const complete = (id, at) => applyTaskAction(room, member, { action: 'task-status', id, status: 'done' }, { now: at });
  complete(early.id, deadlineAt - 1);
  assert.equal(nextTelegramWake(room), deadlineAt);
  assert.deepEqual(dueTaskTimers(room, deadlineAt).map(({ title }) => title), [late.title]);
  await service.deliver('room', deadlineAt);
  await service.deliver('room', deadlineAt + 1);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Срок задачи истёк[\s\S]*Закрыта позже/u);
  complete(late.id, deadlineAt + 1);
  assert.match(formatDailyReport(room, deadlineAt + 1).text, /В срок — 1\n• Закрыта вовремя\nПосле срока — 1\n• Закрыта позже/u);
});


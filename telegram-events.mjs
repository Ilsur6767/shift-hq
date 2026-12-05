function timerDeadline({ status, timer, deadline }, since) {
  if (!Number.isFinite(since)) return Infinity;
  if (deadline) return status !== 'done' && !deadline.expiryNotified && deadline.at >= since ? deadline.at : Infinity;
  if (!Number.isFinite(timer?.startedAt) ||
      !Number.isFinite(timer.limitMs) || timer.limitMs <= 0 || timer.expiryNotified) return Infinity;
  const at = Math.max(timer.goalSetAt ?? 0, timer.startedAt + Math.max(0, timer.limitMs - (timer.elapsedMs ?? 0)));
  return at < since ? Infinity : at;
}

export function migrateTelegramEvents(room, now = Date.now()) {
  const config = room.telegramReport;
  if (!config || Number.isFinite(config.alertsSince)) return false;
  // Start collecting new events from the upgrade onward.
  config.alertsSince = now;
  return true;
}

export function nextTelegramWake(room) {
  const config = room?.telegramReport;
  if (!config) return Infinity;
  let next = config.nextAt;
  for (const { nextAt } of room.telegramEvents ?? []) next = Math.min(next, nextAt);
  for (const task of room.tasks) next = Math.min(next, timerDeadline(task, config.alertsSince));
  return next;
}

export function storeTelegramWake(room) {
  const next = nextTelegramWake(room);
  const wake = Number.isFinite(next) ? next : undefined;
  if (wake === room.telegramWakeAt) return false;
  if (wake === undefined) delete room.telegramWakeAt;
  else room.telegramWakeAt = wake;
  return true;
}

export function dueTaskTimers(room, now) {
  const due = [];
  for (const task of room.tasks) {
    const deadline = timerDeadline(task, room.telegramReport?.alertsSince);
    if (deadline <= now) due.push({ record: task.deadline ?? task.timer, title: task.title,
      owner: task.owner, calendar: Boolean(task.deadline) });
  }
  return due;
}

function line(value) {
  return String(value ?? '').replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim()
    .slice(0, 100).replace(/[\ud800-\udbff]$/u, '');
}

function enqueue(room, now, title, detail) {
  (room.telegramEvents ??= []).push({ title, detail, nextAt: now, attempts: 0 });
}

export function queueExpiredTimers(room, expiries, now) {
  let added = false;
  for (const { record, title, owner, calendar } of expiries) {
    if (record.expiryNotified) continue;
    record.expiryNotified = true;
    enqueue(room, now, calendar ? 'Срок задачи истёк' : 'Время по таймеру истекло',
      [line(title), owner ? `Исполнитель — ${line(owner)}` : null].filter(Boolean).join('\n'));
    added = true;
  }
  return added;
}

export function queueCompletedTask(room, task, member, now) {
  if (!room.telegramReport) return false;
  enqueue(room, now, 'Задача выполнена', `${line(task.title)}\nОтметил готовой — ${line(member.name)}`);
  return true;
}

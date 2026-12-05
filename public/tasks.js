import { labels, taskStates } from './world.js';

const taskActions = new Set(['task-add', 'task-edit', 'task-delete', 'task-status', 'task-claim', 'task-assign', 'task-timer', 'task-deadline']);
const taskLimit = 30;
const historyLimit = 12;
export const taskTimeZone = 'Europe/Astrakhan';
const deadlineFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: taskTimeZone });
export const formatTaskDeadline = (at) => deadlineFormatter.format(at);

export const isTaskAction = (action) => taskActions.has(action);

function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

function titleText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').slice(0, 86) : '';
}

function taskBrief(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/gu, '\n').trim().slice(0, 1000) : '';
}

export function elapsedWork(timer, now) {
  return (timer?.elapsedMs ?? 0) + (Number.isFinite(timer?.startedAt) ? Math.max(0, now - timer.startedAt) : 0);
}

export function timerReachedLimit(timer, now) {
  const limit = timer?.limitMs;
  return Number.isFinite(limit) && limit > 0 && elapsedWork(timer, now) >= limit;
}

export function taskReachedDeadline(task, now) {
  return task.deadline ? now >= task.deadline.at : timerReachedLimit(task.timer, now);
}

function pauseTimer(task, now) {
  if (!Number.isFinite(task.timer?.startedAt)) return false;
  task.timer.elapsedMs = elapsedWork(task.timer, now);
  task.timer.startedAt = null;
  return true;
}

function assign(task, owner) {
  if (owner) {
    task.ownerId = owner.id;
    task.owner = owner.name;
  } else {
    delete task.ownerId;
    delete task.owner;
  }
}

function validateTimerMinutes(minutes) {
  if (!Number.isSafeInteger(minutes * 60_000) || !Number.isInteger(minutes) || minutes < 1) {
    reject(400, 'Укажи длительность таймера целым положительным числом минут.');
  }
}

function setDeadline(task, at, now) {
  if (!Number.isInteger(at) || !Number.isFinite(new Date(at).getTime()) || at <= now) {
    reject(400, 'Укажи срок в будущем.');
  }
  if (task.deadline?.at === at) return false;
  task.deadline = { at };
  return true;
}

function setTimerLimit(task, minutes, now) {
  const limitMs = minutes * 60_000;
  if (task.timer?.limitMs === limitMs) return false;
  task.timer = { startedAt: null, elapsedMs: 0, ...task.timer, limitMs, goalSetAt: now, expiryNotified: false };
  return true;
}

function updateTimer(task, data, now) {
  const { operation, minutes } = data;
  if (!['start', 'pause', 'reset', 'set-limit'].includes(operation)) reject(400, 'Неизвестная команда таймера.');
  if (operation === 'start' && task.status === 'done') reject(409, 'Верни завершённую задачу в работу перед запуском таймера.');
  if (minutes !== undefined || operation === 'set-limit') validateTimerMinutes(minutes);
  if (operation === 'set-limit') {
    if (task.status === 'done') reject(409, 'Верни завершённую задачу в работу перед изменением лимита.');
    return setTimerLimit(task, minutes, now) ? 'timer-limit' : null;
  }
  task.timer ??= { startedAt: null, elapsedMs: 0, limitMs: null };
  if (operation === 'pause') return pauseTimer(task, now) ? 'timer-pause' : null;
  if (operation === 'reset') {
    if (!task.timer.elapsedMs && !Number.isFinite(task.timer.startedAt)) return null;
    task.timer = { ...task.timer, startedAt: null, elapsedMs: 0, expiryNotified: false };
    return 'timer-reset';
  }
  const changedLimit = minutes !== undefined && setTimerLimit(task, minutes, now);
  const alreadyRunning = Number.isFinite(task.timer.startedAt);
  if (!alreadyRunning) task.timer.startedAt = now;
  if (task.status === 'todo') task.status = 'doing';
  return !alreadyRunning || changedLimit ? 'timer-start' : null;
}

function recordTask(task, member, type, now, detail = '') {
  const entry = { type, at: now, actorId: member.id, actor: member.name, detail };
  task.history = [...(task.history ?? []), entry].slice(-historyLimit);
  task.updatedAt = now;
}

export function applyTaskAction(office, member, data, { now, roster, createId }) {
  if (data.action === 'task-add') {
    const title = titleText(data.title);
    if (!title) reject(400, 'Введи название задачи.');
    if (office.tasks.length >= taskLimit) reject(409, 'На доске уже 30 задач.');
    const task = { id: createId(), title, brief: taskBrief(data.brief), status: 'todo', createdAt: now };
    recordTask(task, member, 'create', now);
    if (data.ownerId != null) {
      const owner = roster?.find(({ id }) => id === data.ownerId);
      if (!owner) reject(400, 'Исполнитель не входит в эту комнату.');
      assign(task, owner);
      recordTask(task, member, 'assign', now, owner.name);
    }
    if (data.timerLimitMinutes != null) {
      validateTimerMinutes(data.timerLimitMinutes);
      setTimerLimit(task, data.timerLimitMinutes, now);
      recordTask(task, member, 'timer-limit', now, `Лимит ${data.timerLimitMinutes} мин`);
    }
    if (data.deadlineAt != null) {
      setDeadline(task, data.deadlineAt, now);
      recordTask(task, member, 'deadline', now, formatTaskDeadline(data.deadlineAt));
    }
    office.tasks.push(task);
    return task;
  }
  const task = office.tasks.find(({ id }) => id === data.id);
  if (!task) reject(404, 'Задача не найдена.');
  if (data.action === 'task-delete') {
    office.tasks.splice(office.tasks.indexOf(task), 1);
    return task;
  }
  let event;
  let detail;

  switch (data.action) {
    case 'task-edit': {
      const title = titleText(data.title);
      if (!title) reject(400, 'Введи название задачи.');
      const brief = taskBrief(data.brief);
      if (title !== task.title || brief !== (task.brief ?? '')) {
        Object.assign(task, { title, brief });
        event = 'edit';
      }
      break;
    }
    case 'task-status':
      if (!taskStates.includes(data.status)) reject(400, 'Статус недоступен.');
      if (data.status !== task.status) {
        task.status = data.status;
        if (data.status === 'done') {
          task.completedAt = now;
          task.completedAfterLimit = taskReachedDeadline(task, now);
        } else {
          delete task.completedAt;
          delete task.completedAfterLimit;
        }
        const stopped = data.status !== 'doing' && pauseTimer(task, now);
        event = 'status';
        detail = labels[data.status] + (stopped ? ' · таймер на паузе' : '');
      }
      break;
    case 'task-claim':
      if (task.status === 'done') reject(409, 'Эту задачу уже нельзя взять.');
      if (task.ownerId && task.ownerId !== member.id) reject(409, 'Задачу уже взял другой участник.');
      if (task.ownerId) {
        assign(task, null);
        pauseTimer(task, now);
        task.status = 'todo';
      } else {
        assign(task, member);
        task.status = 'doing';
      }
      event = 'assign';
      detail = task.owner ?? 'Без исполнителя';
      break;
    case 'task-assign': {
      const owner = roster.find(({ id }) => id === data.ownerId);
      if (data.ownerId !== null && !owner) reject(400, 'Исполнитель не входит в эту комнату.');
      if ((task.ownerId ?? null) !== data.ownerId) {
        assign(task, owner);
        event = 'assign';
        detail = task.owner ?? 'Без исполнителя';
      }
      break;
    }
    case 'task-timer':
      event = updateTimer(task, data, now);
      if ((event === 'timer-start' || event === 'timer-limit') && task.timer.limitMs) detail = `Лимит ${task.timer.limitMs / 60_000} мин`;
      break;
    case 'task-deadline':
      if (task.status === 'done') reject(409, 'Верни завершённую задачу в работу перед изменением срока.');
      if (setDeadline(task, data.deadlineAt, now)) {
        event = 'deadline';
        detail = formatTaskDeadline(data.deadlineAt);
      }
      break;
    default:
      reject(400, 'Неизвестная команда доски.');
  }
  if (event) recordTask(task, member, event, now, detail);
  return task;
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyTaskAction, elapsedWork } from '../public/tasks.js';

function setup() {
  const lena = { id: 'lena', name: 'Лена' };
  const lev = { id: 'lev', name: 'Лев' };
  const room = { tasks: [], agents: [], runs: [] };
  let time = 10_000;
  function act(action, payload, member = lena) {
    time += 4_000;
    return applyTaskAction(room, member, { action, ...payload },
      { now: time, roster: [lena, lev], people: [lena], createId: () => `task-${room.tasks.length}` });
  }
  return { room, act, lena, lev, now: () => time, advance: (delta) => { time += delta; } };
}

test('one task preserves brief, assignment and a real actor trail', () => {
  const { act, lev } = setup();
  const task = act('task-add', { title: '  Проверить  смену ', brief: 'Строка 1\r\nСтрока 2' });
  assert.equal(task.title, 'Проверить смену');
  assert.equal(task.brief, 'Строка 1\nСтрока 2');
  act('task-assign', { id: task.id, ownerId: lev.id });
  assert.equal(task.owner, lev.name);
  assert.throws(() => act('task-assign', { id: task.id, ownerId: 'outsider' }), { status: 400 });
  act('task-edit', { id: task.id, title: 'Обновлённый бриф', brief: 'Открытые вопросы' }, lev);
  assert.equal(task.title, 'Обновлённый бриф');
  assert.deepEqual(task.history.map(({ type }) => type), ['create', 'assign', 'edit']);
  assert.equal(task.history.at(-1).actor, 'Лев');
});

test('a running timer survives reads, resumes without reset, and stops on completion', () => {
  const { act, now } = setup();
  const task = act('task-add', { title: 'Сверить список гостей' });
  act('task-timer', { id: task.id, operation: 'start', minutes: 12 });
  const started = task.timer.startedAt;
  assert.equal(task.status, 'doing');
  assert.equal(task.timer.limitMs, 720_000);
  act('task-timer', { id: task.id, operation: 'start' });
  assert.equal(task.timer.startedAt, started);
  assert.equal(task.history.filter(({ type }) => type === 'timer-start').length, 1);
  act('task-timer', { id: task.id, operation: 'pause' });
  const before = elapsedWork(task.timer, now());
  assert.equal(before, 8_000);
  act('task-timer', { id: task.id, operation: 'start' });
  act('task-status', { id: task.id, status: 'done' });
  assert.equal(task.completedAt, now());
  assert.equal(task.completedAfterLimit, false);
  assert.equal(task.timer.startedAt, null);
  assert.equal(task.timer.elapsedMs, before + 4_000);
  assert.throws(() => act('task-timer', { id: task.id, operation: 'start' }), { status: 409 });
  act('task-timer', { id: task.id, operation: 'reset' });
  assert.equal(task.timer.elapsedMs, 0);
  assert.equal(task.timer.limitMs, 720_000);
  act('task-status', { id: task.id, status: 'doing' });
  assert.equal(task.completedAt, undefined);
  assert.equal(task.completedAfterLimit, undefined);
});

test('a late completion keeps its timer outcome after the timer is reset', () => {
  const { act, advance } = setup();
  const task = act('task-add', { title: 'Проверить сборку' });
  const id = task.id;
  act('task-timer', { id, operation: 'start', minutes: 1 });
  advance(56_000);
  act('task-status', { id, status: 'done' });
  assert.equal(task.timer.elapsedMs, 60_000);
  assert.equal(task.completedAfterLimit, true);
  act('task-timer', { id, operation: 'reset' });
  assert.equal(task.timer.elapsedMs, 0);
  assert.equal(task.completedAfterLimit, true);
  act('task-status', { id, status: 'doing' });
  assert.equal(task.completedAfterLimit, undefined);
});

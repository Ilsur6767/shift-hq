import assert from 'node:assert/strict';
import test from 'node:test';
import { cancelDirect, configureApiAgent, dispatchDirect, invalidateDirectJob, publicAgents, registerApiAgent } from '../agents.mjs';
import { dialogueContext } from '../agent-conversation.mjs';
import { agentTurnSchema, parseAgentTurn, prepareAgentChanges, proposeAgentChanges, resolveAgentProposal } from '../agent-plans.mjs';
import { createServerModels, modelJobLease, readModelMetadata } from '../model-agents.mjs';
import { createModelKeys } from '../model-keys.mjs';
import { migrateAgentState, newRoom, restoreRoom, serializeRoom } from '../office-identity.mjs';

const now = 1_000_000;
const fixtureKey = 'fixture-only-never-a-real-key-43210';

function setup() {
  const room = newRoom();
  const manager = { id: 'manager', name: 'Ира' };
  const employee = { id: 'employee-one', name: 'Лев' };
  room.members.set('a', manager).set('b', employee);
  room.managerId = manager.id;
  const { id } = registerApiAgent(room, manager, 'Claude', readModelMetadata({ provider: 'anthropic', model: 'qa-claude' }));
  const agent = room.agents.find((entry) => entry.id === id);
  const [task] = room.tasks;
  task.status = 'todo';
  task.brief = 'Сверить список смены.';
  return { room, manager, employee, agent, task };
}

const addTask = (ownerId = null, timerLimitMinutes = null) => ({
  kind: 'task_add', title: 'Проверить приёмку', brief: 'Открыть доску.', ownerId, timerLimitMinutes, deadline: null,
});

function runner(room, fetcher) {
  return createServerModels({
    getRoom: () => room,
    saveRoom: () => {},
    guide: () => '# Agent',
    keys: { read: () => fixtureKey },
    fetcher,
  });
}

function answer(text) {
  return Response.json({ content: [{ type: 'text', text }] });
}

test('encrypted model credentials survive a room reload and remain bound to its provider and room', () => {
  const keys = createModelKeys(() => Buffer.alloc(32, 9));
  const room = newRoom();
  const sealed = keys.protect('room-a', 'anthropic', fixtureKey);
  room.modelKeys = { anthropic: sealed, openai: sealed };
  const payload = serializeRoom(room);
  const restored = restoreRoom(payload).room;
  const restartedKeys = createModelKeys(() => Buffer.alloc(32, 9));
  assert.equal(restored.modelKeys.anthropic, sealed);
  assert.ok(!payload.includes(fixtureKey));
  assert.notEqual(keys.protect('room-a', 'anthropic', fixtureKey), sealed);
  assert.equal(restartedKeys.read('room-a', restored, 'anthropic'), fixtureKey);
  assert.equal(restartedKeys.read('room-b', restored, 'anthropic'), null);
  assert.equal(restartedKeys.read('room-a', restored, 'openai'), null);
  assert.equal(createModelKeys(() => Buffer.alloc(32, 8)).read('room-a', restored, 'anthropic'), null);
  assert.throws(() => keys.protect('room-a', 'anthropic', 'invalid'), { status: 400 });
  assert.throws(() => createModelKeys(() => null).protect('room-a', 'anthropic', fixtureKey), { status: 503 });
});

test('office proposals use different schemas by role and stage changes atomically', () => {
  const { room, manager, employee } = setup();
  const positionAdd = { kind: 'position_add', title: 'Тех.Лид', parent: 'head' };
  const allowed = (member) => agentTurnSchema(room, member).properties.changes.items.anyOf.map(({ properties }) => properties.kind.enum[0]);
  assert.deepEqual(allowed(employee), ['task_add', 'task_assign', 'task_set_limit', 'task_set_deadline']);
  assert.ok(allowed(manager).includes('position_add'));
  assert.ok(allowed(manager).includes('position_update'));
  assert.throws(() => parseAgentTurn(JSON.stringify({ text: 'Предложение', report: false,
    changes: [{ kind: 'model_key_update' }] })), { status: 502 });
  const originalCount = room.tasks.length;
  assert.throws(() => prepareAgentChanges(room, employee, [positionAdd], now), { status: 403 });
  assert.throws(() => prepareAgentChanges(room, manager, [addTask(employee.id),
    { kind: 'position_update', positionId: 'head', title: 'Новый владелец', parent: null }], now), { status: 400 });
  assert.throws(() => prepareAgentChanges(room, employee, [addTask(manager.id)], now), { status: 403 });
  assert.equal(room.tasks.length, originalCount);
  assert.deepEqual(room.positions.map(({ id }) => id), ['head', 'employee']);
});

test('the department head can confirm a new position and move another role under it in one batch', () => {
  const { room, manager, employee, task } = setup();
  const steps = [{ kind: 'position_add', title: 'Тех.Лид', parent: 'head' },
    { kind: 'position_update', positionId: 'employee', title: null, parent: 'Тех.Лид' }];
  assert.deepEqual(parseAgentTurn(JSON.stringify({ text: 'Предложение', report: false, changes: steps })).changes, steps);
  const proposal = proposeAgentChanges(room, manager, { id: 'new-org' }, steps, now);
  task.agentChat = [{ id: 'new-org', requesterId: manager.id, prompt: 'Добавь Тех.Лид', reply: 'Предложение', proposal }];
  assert.equal(room.positions.length, 2);
  assert.throws(() => resolveAgentProposal(room, task, employee, proposal.id, 'agent-confirm', now + 1), { status: 404 });

  const changes = resolveAgentProposal(room, task, manager, proposal.id, 'agent-confirm', now + 2);
  const lead = changes.positions.find(({ title }) => title === 'Тех.Лид');
  assert.equal(lead.parentId, 'head');
  assert.equal(changes.positions.find(({ id }) => id === 'employee').parentId, lead.id);
  assert.equal(changes.tasks[0].agentChat[0].completion.lines.length, 2);
  assert.equal(room.positions.length, 2);

  room.positions.find(({ id }) => id === 'employee').title = 'Другое название';
  assert.throws(() => resolveAgentProposal(room, task, manager, proposal.id, 'agent-confirm', now + 3), { status: 409 });
  assert.equal(room.positions.length, 2);
});

test('confirmed organization proposals can assign or remove a position but never move the department head', () => {
  const { room, manager, employee } = setup();
  const assign = { kind: 'member_position', memberId: employee.id, positionId: 'Тех.Лид' };
  const steps = [{ kind: 'position_add', title: 'Тех.Лид', parent: 'head' }, assign];
  const staged = prepareAgentChanges(room, manager, steps, now);
  const lead = staged.positions.find(({ title }) => title === 'Тех.Лид');
  assert.equal(staged.members.get('b').positionId, lead.id);
  assert.equal(room.members.get('b').positionId, undefined);
  const removed = prepareAgentChanges({ ...room, ...staged }, manager, [{ kind: 'position_remove', positionId: lead.id }], now + 1);
  assert.equal(removed.members.get('b').positionId, null);
  assert.equal(removed.positions.some(({ id }) => id === lead.id), false);
  assert.throws(() => prepareAgentChanges(room, manager, [{ ...assign, positionId: 'head' }], now), { status: 409 });
});

test('the chat confirms only applied task changes and records the result once', () => {
  const { room, manager, employee, task } = setup();
  const proposal = proposeAgentChanges(room, manager, { id: 'draft' }, [addTask(employee.id)], now);
  task.agentChat = [{ id: 'draft', requesterId: manager.id, prompt: 'Создай задачу', reply: 'Предложение', proposal }];
  const discarded = resolveAgentProposal(room, task, manager, 'draft', 'agent-discard', now + 1);
  assert.equal(discarded.tasks[0].agentChat[0].completion, undefined);
  assert.equal(task.agentChat[0].completion, undefined);
  const applied = resolveAgentProposal(room, task, manager, 'draft', 'agent-confirm', now + 2);
  assert.deepEqual(applied.tasks[0].agentChat[0].completion, {
    at: now + 2, lines: ['Создана задача «Проверить приёмку». Исполнитель — Лев.'],
  });
  Object.assign(room, applied);
  assert.deepEqual(resolveAgentProposal(room, room.tasks[0], manager, 'draft', 'agent-confirm', now + 3), {});
  assert.match(dialogueContext(room.tasks[0], { id: 'next', requestedById: manager.id }).at(-1).text, /Создана задача/);
});

test('a saved pending proposal for an old organization command cannot be confirmed after upgrade', () => {
  const { room, manager, task } = setup();
  task.agentChat = [{
    id: 'legacy', requesterId: manager.id, prompt: 'Добавь должность',
    proposal: { id: 'legacy', status: 'pending', expiresAt: now + 1000,
      steps: [{ kind: 'position_add', title: 'Тех.Лид', parent: 'head' }],
      preview: [{ text: 'Создать должность «Тех.Лид»', effect: 'Руководитель — Начальник отдела' }] },
  }];
  assert.throws(() => resolveAgentProposal(room, task, manager, 'legacy', 'agent-confirm', now + 1));
  assert.deepEqual(room.positions.map(({ id }) => id), ['head', 'employee']);
  const discarded = resolveAgentProposal(room, task, manager, 'legacy', 'agent-discard', now + 2);
  assert.equal(discarded.tasks[0].agentChat[0].proposal.status, 'discarded');
});

test('task limits use validated minutes and are written only after confirmation', () => {
  const { room, manager, employee, task } = setup();
  const parse = (step) => parseAgentTurn(JSON.stringify({ text: 'Предложение', report: false, changes: [step] })).changes;
  for (const invalid of ['45', 2.5]) {
    assert.throws(() => parse(addTask(employee.id, invalid)), { status: 502 });
  }
  assert.throws(() => prepareAgentChanges(room, manager, parse(addTask(employee.id, 0)), now), { status: 400 });
  assert.equal(prepareAgentChanges(room, manager, parse(addTask(employee.id, 10_080)), now).tasks.at(-1).timer.limitMs, 604_800_000);
  const previous = { startedAt: now - 60_000, elapsedMs: 120_000, limitMs: 30 * 60_000 };
  task.timer = previous;
  task.ownerId = manager.id;
  const changeLimit = { kind: 'task_set_limit', taskId: task.id, timerLimitMinutes: 45 };
  assert.throws(() => prepareAgentChanges(room, employee, [changeLimit], now), { status: 403 });
  const steps = [addTask(employee.id, 90), ...parse(changeLimit)];
  const proposal = proposeAgentChanges(room, manager, { id: 'timed' }, steps, now);
  task.agentChat = [{ id: 'timed', requesterId: manager.id, proposal }];
  assert.equal(room.tasks.some(({ title }) => title === steps[0].title), false);
  assert.equal(task.timer.limitMs, 30 * 60_000);
  assert.match(proposal.preview[0].effect, /Исполнитель — Лев. Лимит таймера — 90 мин/u);
  assert.match(proposal.preview[1].effect, /30 мин → 45 мин/u);
  const restored = restoreRoom(serializeRoom(room), now).room;
  assert.equal(restored.tasks[0].agentChat[0].proposal.status, 'pending');
  const applied = resolveAgentProposal(restored, restored.tasks[0], manager, proposal.id, 'agent-confirm', now + 1);
  const created = applied.tasks.find(({ title }) => title === steps[0].title);
  assert.deepEqual([created.status, created.ownerId, created.timer.limitMs, created.timer.startedAt],
    ['todo', employee.id, 90 * 60_000, null]);
  assert.deepEqual(applied.tasks[0].timer, { ...previous, limitMs: 45 * 60_000, goalSetAt: now + 1, expiryNotified: false });
  assert.match(applied.tasks[0].agentChat[0].completion.lines[1], /45 мин/u);
  task.timer = { ...previous, limitMs: 40 * 60_000 };
  assert.throws(() => resolveAgentProposal(room, task, manager, proposal.id, 'agent-confirm', now + 2), { status: 409 });
});

test('calendar deadlines start from the original message and survive confirmation and room reload', () => {
  const { room, manager, employee, task } = setup();
  const requestedAt = Date.parse('2026-12-05T20:00:00+04:00');
  const week = 7 * 86_400_000;
  const steps = [{ ...addTask(employee.id), deadline: 10_080 },
    { kind: 'task_set_deadline', taskId: task.id, deadline: '2026-12-11T18:00+04:00' }];
  const { changes } = parseAgentTurn(JSON.stringify({ text: 'Сроки', report: false, changes: steps }));
  const proposal = proposeAgentChanges(room, manager, { id: 'deadline', queuedAt: requestedAt }, changes, requestedAt + 5000);
  task.agentChat = [{ id: 'deadline', requesterId: manager.id, proposal }];
  assert.match(proposal.preview[0].effect, /Срок — 12 дек\. 2026 г\., 20:00/u);
  assert.equal(task.deadline, undefined);
  const restored = restoreRoom(serializeRoom(room), requestedAt + 60_000).room;
  const applied = resolveAgentProposal(restored, restored.tasks[0], manager, 'deadline', 'agent-confirm', requestedAt + 60_000);
  assert.equal(applied.tasks.at(-1).deadline.at, requestedAt + week);
  assert.equal(applied.tasks.at(-1).timer, undefined);
  assert.equal(applied.tasks[0].deadline.at, Date.parse('2026-12-11T14:00:00Z'));
  assert.throws(() => prepareAgentChanges(room, employee, [steps[1]], requestedAt), { status: 403 });
  for (const invalid of [0, '2027-02-29T18:00+04:00', '2027-02-28T18:00', '2026-12-04T18:00+04:00']) {
    assert.throws(() => prepareAgentChanges(room, manager, [{ ...steps[0], deadline: invalid }], requestedAt), { status: 400 });
  }
});

test('only the department head creates and pauses hosted model profiles', () => {
  const { room, manager, employee, agent } = setup();
  const model = readModelMetadata({ provider: 'anthropic', model: 'qa-claude' });
  assert.throws(() => registerApiAgent(room, employee, 'Другая модель', model), { status: 403 });
  assert.throws(() => registerApiAgent(room, manager, '  claude ', model), { status: 409 });
  assert.throws(() => configureApiAgent(room, employee, { id: agent.id, mode: 'paused' }), { status: 403 });
  configureApiAgent(room, manager, { id: agent.id, mode: 'paused' });
  const visible = publicAgents(room, now, () => true)[0];
  assert.equal(visible.reported, 'paused');
  assert.equal(visible.credential, undefined);
  assert.equal(visible.token, undefined);
});

test('a resumed server queue expires a previously claimed job without charging it again', async () => {
  const { room, manager, agent, task } = setup();
  const dispatch = (at) => dispatchDirect(room, { taskId: task.id, agentId: agent.id, requestedById: manager.id }, at);
  dispatch(now);
  Object.assign(task.apiJob, { status: 'running', updatedAt: now + 1 });
  Object.assign(task.apiJob, { status: 'running', updatedAt: now + 1 });
  let requests = 0;
  const models = runner(room, () => {
    requests++;
    return answer('Expected fixture answer');
  });
  await models.run('room', now + modelJobLease);
  assert.equal(task.apiJob.status, 'running');
  await models.run('room', now + modelJobLease + 1);
  assert.equal(task.apiJob.status, 'failed');
  assert.equal(requests, 0);
  dispatch(now + modelJobLease + 2);
  await models.run('room', now + modelJobLease + 2);
  assert.equal(task.apiJob.status, 'complete');
  assert.equal(task.apiResult.text, 'Expected fixture answer');
  assert.equal(requests, 1);
});

test('migrating old agents removes credentials and queued jobs while preserving completed replies', () => {
  const { room, agent, manager, task } = setup();
  const other = room.tasks[1];
  for (const entry of [task, other]) {
    dispatchDirect(room, { taskId: entry.id, agentId: agent.id, requestedById: manager.id }, now);
  }
  const external = { id: 'legacy-external', kind: 'api', credential: 'fixture-hash', connectInvite: { hash: 'fixture-invite' } };
  room.agents.push(external);
  const completedRun = { id: 'older-run', stage: 'complete', messages: [{ text: 'Исторический ответ' }] };
  room.runs.push({ id: 'legacy-run', stage: 'draft', messages: [] }, completedRun);
  task.apiJob.agentId = external.id;
  task.agentChat = [{ proposal: { status: 'pending', steps: [{ kind: 'position_add' }] } }];
  Object.assign(agent, { execution: 'browser', modelTab: 'old', modelSeen: now, credential: 'fixture-model-hash' });
  other.apiJob.status = 'complete';
  other.apiResult = { jobId: other.apiJob.id, text: 'Старый ответ' };
  assert.equal(migrateAgentState(room, now + 1), true);
  assert.deepEqual(room.agents.map(({ id }) => id), [agent.id]);
  assert.equal(agent.execution, 'server');
  assert.equal(agent.credential, undefined);
  assert.equal(agent.modelTab, undefined);
  assert.equal(agent.modelSeen, undefined);
  assert.equal(task.apiJob.status, 'failed');
  assert.equal(room.runs[0].stage, 'cancelled');
  assert.equal(room.runs[1], completedRun);
  assert.equal(task.agentChat[0].proposal.status, 'discarded');
  assert.equal(other.apiResult.text, 'Старый ответ');
  assert.equal(migrateAgentState(room, now + 2), false);
});

test('editing the brief invalidates the running job and a late provider answer cannot touch its replacement', async () => {
  const { room, manager, agent, task } = setup();
  const dispatch = (at) => dispatchDirect(room, { taskId: task.id, agentId: agent.id, requestedById: manager.id }, at);
  dispatch(now);
  const original = task.apiJob.id;
  const exchange = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let requests = 0;
  const models = runner(room, () => {
    requests++;
    if (requests > 1) return answer('Ответ на обновлённую задачу');
    requested.resolve();
    return exchange.promise;
  });
  const running = models.run('room', now);
  try {
    await Promise.race([requested.promise, running.then(() => assert.fail('Provider request was never called'))]);
    task.timer = { elapsedMs: 42, startedAt: now + 10 };
    assert.equal(invalidateDirectJob(task, now + 11), false);
    task.brief = 'Проверить маршрут до кухни.';
    assert.equal(invalidateDirectJob(task, now + 12), true);
    assert.equal(task.apiJob.status, 'stale');
    dispatch(now + 13);
    assert.throws(() => cancelDirect(room, { taskId: task.id, jobId: original }, now + 14), { status: 409 });
  } finally {
    exchange.resolve(answer('Ответ со старым брифом'));
    await running;
  }
  assert.equal(task.apiJob.status, 'queued');
  assert.equal(task.apiResult, undefined);
  await models.run('room', now + 15);
  assert.equal(task.apiJob.status, 'complete');
  assert.equal(task.apiResult.text, 'Ответ на обновлённую задачу');
});

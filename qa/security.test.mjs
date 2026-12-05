import assert from 'node:assert/strict';
import test from 'node:test';
import { createServerModels } from '../model-agents.mjs';
import { createModelKeys } from '../model-keys.mjs';
import { fetchModelReply } from '../model-provider.mjs';
import { createOfficeApi } from '../office-api.mjs';
import { newRoom, randomId, serializeRoom } from '../office-identity.mjs';

const providerKey = 'fixture-only-not-a-real-provider-key';

function fixture(options = {}) {
  const id = randomId();
  const room = newRoom();
  const store = {
    createRoom: () => id,
    getRoom: (requestedId) => requestedId === id ? room : null,
    saveRoom: () => {},
  };
  const keys = createModelKeys(() => Buffer.alloc(32, 7));
  const providerCalls = [];
  const telegramCalls = [];
  let nextReply;
  const models = createServerModels({ ...store, keys, guide: () => 'Task assistant',
    fetcher(address, options) {
      providerCalls.push({ address, ...options });
      return nextReply;
    },
  });
  const telegram = {
    handle(_id, _room, data) {
      telegramCalls.push(data.action);
      return { enabled: false };
    },
  };
  const api = createOfficeApi(store, { telegram, models, modelKeys: keys, ...options });
  const path = `/api/rooms/${id}`;

  function request(endpoint, { body, token, origin = 'https://office.example', method = body === undefined ? 'GET' : 'POST' } = {}) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const url = endpoint === '' ? `${origin}/api/rooms` : `${origin}${path}/${endpoint}`;
    return api(new Request(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }));
  }

  async function post(endpoint, body, actor, status = 200) {
    const response = await request(endpoint, { body, token: actor?.token });
    assert.equal(response.status, status, `${endpoint} ${body.action ?? ''}`);
    return response.json();
  }

  return {
    room, request, post, providerCalls, telegramCalls,
    join: (name) => post('join', { name }, undefined, 201),
    sync: (actor, body, status) => post('sync', body, actor, status),
    async connect(manager) {
      await post('model-keys', { action: 'save', provider: 'anthropic', key: providerKey }, manager);
      return (await post('sync', { action: 'agent-add-model', name: 'Проверка', provider: 'anthropic', model: 'fixture' }, manager)).modelAgentId;
    },
    async runAgent(text, changes = [], report = false) {
      nextReply = Response.json({ content: [{ type: 'text', text: JSON.stringify({ text, changes, report }) }] });
      await models.run(id);
    },
  };
}

test('room bootstrap sets the owner immediately and restricted rooms allow only returning sessions', async () => {
  const office = fixture({ bootstrapOwner: true, allowNewMembers: false });
  const owner = await office.post('', { name: 'Руководитель' }, undefined, 201);
  assert.equal(office.room.managerId, owner.player.id);
  assert.equal(owner.state.team[0].role, 'manager');
  assert.equal(JSON.stringify(owner.state).includes(owner.token), false);

  await office.post('join', { name: 'Пришёл по старой ссылке' }, undefined, 403);
  const resumed = await office.post('join', {}, owner);
  assert.equal(resumed.player.id, owner.player.id);
  assert.notEqual(resumed.lease, owner.lease);
});

test('only the department head administers model keys, agents, reporting and positions', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const employee = await office.join('Сотрудник');
  const agentId = await office.connect(head);

  for (const body of [
    { action: 'save', provider: 'anthropic', key: providerKey },
    { action: 'remove', provider: 'anthropic' },
  ]) await office.post('model-keys', body, employee, 403);
  await office.post('model-keys', { action: 'remove', provider: 'anthropic' }, undefined, 401);
  const insecure = await office.request('model-keys', { origin: 'http://office.example', token: head.token,
    body: { action: 'remove', provider: 'anthropic' } });
  assert.equal(insecure.status, 403);
  for (const body of [
    { action: 'agent-add-model', provider: 'anthropic', model: 'fixture', name: 'Модель' },
    { action: 'agent-config-model', id: agentId, model: 'new-fixture' },
    { action: 'agent-config-api', id: agentId, mode: 'paused' },
    { action: 'position-create', title: 'Должность' },
    { action: 'member-position', id: employee.player.id, positionId: 'head' },
  ]) await office.sync(employee, body, 403);

  await office.post('telegram', { action: 'settings' }, employee, 403);
  const insecureTelegram = await office.request('telegram', { origin: 'http://office.example', token: head.token,
    body: { action: 'save', token: '000000:fixture-only-not-a-real-bot-token' } });
  assert.equal(insecureTelegram.status, 403);
  await office.post('telegram', { action: 'settings' }, head);
  assert.deepEqual(office.telegramCalls, ['settings']);
  const sealed = office.room.modelKeys.anthropic;
  assert.equal(typeof sealed, 'string');
  assert.doesNotMatch(serializeRoom(office.room), /fixture-only-not-a-real-provider-key/);
  for (const actor of [head, employee]) {
    const state = await office.sync(actor, { action: 'observe' });
    assert.equal(state.modelProviders.anthropic, true);
    assert.equal(JSON.stringify(state).includes(providerKey), false);
    assert.equal(state.modelKeys, undefined);
    assert.ok(!JSON.stringify(state).includes(sealed));
    assert.equal(state.modelKeySaved?.anthropic, actor === head ? true : undefined);
  }
  const removed = await office.post('model-keys', { action: 'remove', provider: 'anthropic' }, head);
  assert.equal(removed.modelProviders.anthropic, false);
  assert.equal(removed.modelKeySaved.anthropic, false);
  assert.equal(office.room.modelKeys.anthropic, undefined);
});

test('removed agent routes and actions are unavailable even to the department head', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const agentId = await office.connect(head);
  for (const endpoint of ['agent', `agents/${agentId}`, `agents/${agentId}/board`, `agents/${agentId}/guide.md`,
    `agents/${agentId}/connect/${'x'.repeat(48)}.md`]) {
    const response = await office.request(endpoint, { token: head.token });
    assert.equal(response.status, 404, endpoint);
  }
  await office.sync(head, { action: 'agent-add-api', name: 'Внешний агент' }, 400);
  await office.sync(head, { action: 'agent-invite', id: agentId }, 400);
  assert.equal(office.room.agents.length, 1);
});

test('provider failures keep credentials and upstream response bodies out of the office', async () => {
  for (const [provider, endpoint] of [
    ['anthropic', 'https://api.anthropic.com/v1/messages'],
    ['openai', 'https://api.openai.com/v1/responses'],
  ]) {
    const calls = [];
    const result = await fetchModelReply({ agent: { provider, model: 'fixture' }, key: providerKey,
      input: { message: 'Подготовь сводку' }, guide: 'Task assistant',
      fetcher(address, options) {
        calls.push({ address, ...options });
        return Response.json({ error: `Private upstream details: ${providerKey}` }, { status: 401 });
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].address, endpoint);
    assert.equal(calls[0].redirect, 'manual');
    assert.equal(calls[0].body.includes(providerKey), false);
    assert.match(result.error, /отклонил API-ключ/u);
    assert.equal(JSON.stringify(result).includes(providerKey), false);
    assert.equal(JSON.stringify(result).includes('Private upstream details'), false);
  }
});

async function position(office, head, actor, title, parentId = 'head') {
  const state = await office.sync(head, { action: 'position-create', title, parentId });
  const id = state.positions.find((value) => value.title === title).id;
  await office.sync(head, { action: 'member-position', id: actor.player.id, positionId: id });
  return id;
}

test('model context, reports and task proposals respect the requester’s reporting branch', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const lead = await office.join('Лид');
  const teammate = await office.join('В своей ветке');
  const other = await office.join('В чужой ветке');
  const leadPosition = await position(office, head, lead, 'Лид');
  await position(office, head, teammate, 'Специалист', leadPosition);
  await position(office, head, other, 'Другая ветка');
  const agentId = await office.connect(head);

  const add = (title, owner, brief = 'Проверить рабочий процесс') => office.sync(head, {
    action: 'task-add', title, brief, ownerId: owner.player.id,
  });
  const { task } = await add('Задача лида', lead);
  await add('Задача своей ветки', teammate, 'Бриф другой задачи своей ветки');
  await add('Задача соседней ветки', other);
  const send = () => office.sync(lead, { action: 'agent-send-task', taskId: task.id, agentId });
  const confirm = (actor, proposalId, status) => office.sync(actor, { action: 'agent-confirm', taskId: task.id, proposalId }, status);
  const snapshot = () => office.sync(lead, { action: 'observe' });
  const turnFrom = (state) => state.tasks.find(({ id }) => id === task.id).agentChat?.at(-1);
  const newTask = { kind: 'task_add', title: 'Проверить новый экран', brief: 'Открыть экран и сверить текст.', timerLimitMinutes: 45, deadline: null };

  await send();
  await office.runAgent('Подготовил сводку и поручения', [
    { ...newTask, ownerId: teammate.player.id },
    { ...newTask, title: 'Проверить соседнюю ветку', ownerId: other.player.id },
  ], true);
  const [call] = office.providerCalls;
  assert.equal(call.address, 'https://api.anthropic.com/v1/messages');
  assert.equal(call.redirect, 'manual');
  assert.equal(new Headers(call.headers).get('Authorization'), `Bearer ${providerKey}`);
  assert.equal(call.body.includes(providerKey), false);
  const context = JSON.parse(JSON.parse(call.body).messages[0].content);
  assert.equal(context.roster.some(({ id }) => id === other.player.id), false);
  assert.equal(context.board.tasks.some(({ title }) => title === 'Задача своей ветки'), true);
  assert.equal(call.body.includes('Бриф другой задачи своей ветки'), false);
  assert.equal(call.body.includes('Задача соседней ветки'), false);

  const rejected = await snapshot();
  const blockedTurn = turnFrom(rejected);
  assert.equal(blockedTurn.proposal, undefined);
  assert.equal(rejected.tasks.some(({ title }) => title === newTask.title), false);
  assert.match(blockedTurn.report.text, /Задача своей ветки/u);
  assert.doesNotMatch(blockedTurn.report.text, /Задача соседней ветки/u);

  await send();
  await office.runAgent(`Ответ для лида. ${providerKey}`, [{ ...newTask, ownerId: teammate.player.id }]);
  const pending = await snapshot();
  const ownTurn = turnFrom(pending);
  assert.equal(ownTurn.proposal.status, 'pending');
  assert.equal(ownTurn.reply.includes(providerKey), false);
  assert.match(ownTurn.reply, /Ответ для лида/u);
  assert.equal(pending.tasks.some(({ title }) => title === newTask.title), false);

  const coworker = await office.sync(other, { action: 'observe' });
  assert.equal(turnFrom(coworker), undefined);
  assert.equal(JSON.stringify(coworker).includes('Ответ для лида'), false);
  await confirm(other, ownTurn.proposal.id, 403);
  await confirm(head, ownTurn.proposal.id, 404);
  const applied = await confirm(lead, ownTurn.proposal.id);
  const created = applied.tasks.find(({ title }) => title === newTask.title);
  assert.equal(created.ownerId, teammate.player.id);
  assert.equal(created.timer.limitMs, 45 * 60_000);
  assert.match(turnFrom(applied).completion.lines[0], /Проверить новый экран/u);
  const repeated = await confirm(lead, ownTurn.proposal.id);
  assert.equal(repeated.tasks.filter(({ title }) => title === newTask.title).length, 1);

  const assignment = { kind: 'task_assign', taskId: task.id, ownerId: teammate.player.id };
  await send();
  await office.runAgent('Подготовил назначение', [assignment]);
  office.room.tasks.find(({ id }) => id === task.id).agentChat.at(-1).proposal.expiresAt = Date.now() - 1;
  await confirm(lead, turnFrom(await snapshot()).proposal.id, 409);

  await send();
  await office.runAgent('Обновил назначение', [assignment]);
  const proposed = turnFrom(await snapshot()).proposal;
  await office.sync(head, { action: 'member-position', id: teammate.player.id, positionId: null });
  await confirm(lead, proposed.id, 403);
  assert.equal((await snapshot()).tasks.find(({ id }) => id === task.id).ownerId, lead.player.id);
});

test('queued tasks are withheld from the provider when the requester loses access', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const employee = await office.join('Сотрудник');
  const agentId = await office.connect(head);
  const { task } = await office.sync(head, { action: 'task-add', title: 'Сверка', brief: 'Проверь список задач.', ownerId: employee.player.id });
  await office.sync(employee, { action: 'agent-send-task', taskId: task.id, agentId });
  await office.sync(head, { action: 'task-assign', id: task.id, ownerId: head.player.id });

  await office.runAgent('Ответ');
  assert.equal(office.providerCalls.length, 0);
  const state = await office.sync(head, { action: 'observe' });
  assert.ok(['failed', 'cancelled'].includes(state.tasks.find(({ id }) => id === task.id).apiJob.status));
});

test('a provider reply to an older assignment without a conversation remains private', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const requester = await office.join('Исполнитель');
  const coworker = await office.join('Коллега');
  const agentId = await office.connect(head);
  const { task } = await office.sync(head, { action: 'task-add', title: 'Сверка', brief: 'Проверь список задач.', ownerId: requester.player.id });
  await office.sync(requester, { action: 'agent-send-task', taskId: task.id, agentId });
  delete office.room.tasks.find(({ id }) => id === task.id).agentChat;
  await office.runAgent('Ответ исполнителю');

  const resultFor = async (viewer) => (await office.sync(viewer, { action: 'observe' })).tasks
    .find(({ id }) => id === task.id).apiResult;
  assert.match((await resultFor(requester)).text, /Ответ исполнителю/u);
  assert.equal((await resultFor(coworker)).text, '');
});

test('model dispatch respects the per-member request window before queuing a provider call', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const employee = await office.join('Сотрудник');
  const agentId = await office.connect(head);
  const { task } = await office.sync(head, { action: 'task-add', title: 'Сверка', brief: 'Проверь список задач.', ownerId: employee.player.id });
  const send = (status) => office.sync(employee, { action: 'agent-send-task', taskId: task.id, agentId }, status);
  const now = Date.now();
  office.room.modelDispatches = Array.from({ length: 8 }, () => ({ at: now, member: employee.player.id }));

  await send(429);
  await office.runAgent('Заглушка ответа');
  assert.equal(office.providerCalls.length, 0);
  assert.equal(office.room.tasks.find(({ id }) => id === task.id).apiJob, undefined);

  office.room.modelDispatches.forEach((entry) => { entry.at = now - 61_000; });
  assert.equal((await send()).task.apiJob.status, 'queued');
});

test('agents require head approval for position changes and cannot change project configuration', async () => {
  const office = fixture();
  const head = await office.join('Руководитель');
  const staff = await office.join('Сотрудник');
  const agentId = await office.connect(head);
  const { task } = await office.sync(head, { action: 'task-add', title: 'Сверка', brief: 'Проверь список задач.' });
  const original = JSON.stringify(office.room.positions);
  const step = { kind: 'position_add', title: 'Тестовая должность', parent: 'head' };

  await office.sync(head, { action: 'agent-send-task', taskId: task.id, agentId });
  await office.runAgent('Попытка изменить настройки', [{ kind: 'model_key_update' }]);
  assert.equal(office.room.tasks.find(({ id }) => id === task.id).agentChat.at(-1).proposal, undefined);

  await office.sync(head, { action: 'agent-chat', taskId: task.id, agentId, message: 'Добавь должность' });
  await office.runAgent('Подготовил должность', [step]);
  const proposal = office.room.tasks.find(({ id }) => id === task.id).agentChat.at(-1).proposal;
  assert.equal(proposal.status, 'pending');
  assert.equal(JSON.stringify(office.room.positions), original);
  await office.sync(staff, { action: 'agent-confirm', taskId: task.id, proposalId: proposal.id }, 403);
  await office.sync(head, { action: 'agent-confirm', taskId: task.id, proposalId: proposal.id });
  assert.equal(office.room.positions.at(-1).title, step.title);
  assert.equal(office.room.managerId, head.player.id);

  const { task: personnelTask } = await office.sync(head, { action: 'task-add', ownerId: staff.player.id,
    title: 'Сверка сотрудника', brief: 'Проверь список задач.' });
  await office.sync(staff, { action: 'agent-send-task', taskId: personnelTask.id, agentId });
  await office.runAgent('Подготовил должность', [{ ...step, title: 'Запрещённая должность' }]);
  const denied = office.room.tasks.find(({ id }) => id === personnelTask.id).agentChat.at(-1);
  assert.equal(denied.proposal, undefined);
  assert.match(denied.reply, /начальник отдела/);
  assert.equal(office.room.positions.length, 3);
});

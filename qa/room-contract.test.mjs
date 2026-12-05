import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function unusedPort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function serverFixture(t) {
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', './qa/provider-fixture.mjs', 'server.mjs'], {
    cwd: root, windowsHide: true,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), SHIFT_DB_PATH: ':memory:', SHIFT_QA_PRELOAD_MODELS: '1',
      SHIFT_TELEGRAM_KEY: '07'.repeat(32) },
  });
  t.after(() => child.kill());
  let errors = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
  const [chunk] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'close').then(([code]) => assert.fail(`Fixture server stopped before listening (${code})\n${errors}`)),
  ]);
  assert.match(String(chunk), /SHIFT HQ/);
  return base;
}

async function post(base, path, body, token, expect = 200) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, expect);
  return response.json();
}

test('room views use scoped credentials, revision deltas and protected presence leases', { timeout: 12_000 }, async (t) => {
  const base = await serverFixture(t);
  const firstRoom = await post(base, '/api/rooms', {}, '', 201);
  const otherRoom = await post(base, '/api/rooms', {}, '', 201);
  const path = `/api/rooms/${firstRoom.id}`;
  const first = await post(base, path + '/join', { name: 'Ира' }, '', 201);
  const second = await post(base, path + '/join', { name: 'Лев' }, '', 201);
  const sync = (actor, body, status = 200) => post(base, path + '/sync', body, actor.token, status);
  assert.deepEqual(second.state.agents, []);
  await post(base, path + '/telegram', { action: 'settings' }, second.token, 403);
  const report = await post(base, path + '/telegram', { action: 'preview' }, first.token);
  assert.match(report.preview, /Ежедневный отчёт/);
  await sync(second, { action: 'task-agent', id: 'review', kind: 'shift-summary' }, 400);
  assert.deepEqual(second.state.team.map(({ role }) => role), ['manager', 'employee']);
  await post(base, `/api/rooms/${otherRoom.id}/sync`, { action: 'observe' }, first.token, 401);

  const delta = await sync(first, { action: 'presence', revision: second.state.revision });
  assert.equal(delta.presenceOnly, true);
  assert.equal(delta.tasks, undefined);
  assert.equal(delta.team, undefined);
  assert.ok(delta.people.every(({ name, avatar }) => name === undefined && avatar === undefined));
  assert.equal(delta.people.length, 2);
  const created = await sync(first, { action: 'task-add', title: 'Проверить приёмку', brief: 'Открытый бриф комнаты' });
  assert.ok(created.task.id);
  const taskId = created.task.id;
  await sync(second, { action: 'task-add', title: 'Нет права создать' }, 403);
  await sync(second, { action: 'task-claim', id: taskId }, 403);
  await sync(second, { action: 'task-assign', id: taskId, ownerId: second.player.id }, 403);
  await sync(second, { action: 'task-status', id: taskId, status: 'done' }, 403);
  await sync(first, { action: 'task-assign', id: taskId, ownerId: second.player.id });
  await sync(second, { action: 'task-edit', id: taskId, title: 'Изменить распоряжение' }, 403);
  await sync(second, { action: 'task-delete', id: taskId }, 403);
  await sync(second, { action: 'task-status', id: taskId, status: 'doing' });
  const modelKey = 'fixture-only-never-a-real-key-43210';
  await post(base, path + '/model-keys', { action: 'save', provider: 'anthropic', key: modelKey }, first.token);
  const connection = await sync(first, { action: 'agent-add-model', name: 'Сверка', provider: 'anthropic', model: 'qa-claude' });
  const agentId = connection.agents.find(({ name }) => name === 'Сверка').id;
  assert.ok(!JSON.stringify(connection).includes(modelKey));
  assert.equal(connection.credentials, undefined);
  for (const action of [
    { action: 'agent-add-model', name: 'Другая модель', provider: 'anthropic', model: 'qa-claude' },
    { action: 'agent-config-model', id: agentId, model: 'qa-claude' },
    { action: 'agent-config-api', id: agentId, mode: 'paused' },
  ]) await sync(second, action, 403);
  for (const action of ['agent-mode', 'agent-add-api', 'agent-invite', 'agent-dispatch']) {
    await sync(first, { action, id: agentId }, 400);
  }
  for (const endpoint of ['/agent', path + '/agent', path + '/agents/' + agentId,
    path + '/agents/' + agentId + '/board', path + '/agents/' + agentId + '/guide.md']) {
    for (const method of ['GET', 'POST']) {
      const response = await fetch(base + endpoint, { method, headers: { Authorization: `Bearer ${first.token}` },
        signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 404, `${method} ${endpoint}`);
    }
  }
  await post(base, path + '/model-keys', { action: 'save', provider: 'anthropic', key: modelKey }, second.token, 403);
  await post(base, path + '/model-keys', { action: 'remove', provider: 'anthropic' }, second.token, 403);
  await sync(second, { action: 'agent-send-task', taskId: 'review', agentId }, 403);
  const handedOff = await sync(second, { action: 'agent-send-task', taskId, agentId });
  assert.equal(handedOff.task.apiJob.status, 'queued');
  const cancelled = await sync(second, { action: 'agent-cancel-task', taskId, jobId: handedOff.task.apiJob.id });
  assert.equal(cancelled.task.apiJob.status, 'cancelled');
  const stale = await sync(first, { action: 'presence', revision: second.state.revision });
  assert.equal(stale.presenceOnly, undefined);
  assert.equal(stale.tasks.find(({ id }) => id === created.task.id)?.owner, 'Лев');

  await sync(first, { action: 'leave', lease: first.lease });
  const observation = await sync(first, { action: 'observe' });
  assert.deepEqual(observation.people.map(({ name }) => name), ['Лев']);
  assert.ok(observation.team.some(({ name, online }) => name === 'Ира' && online === false));
  assert.ok(!JSON.stringify(observation).includes(first.token));
  const street = await sync(first, { action: 'observe', view: 'street' });
  assert.equal(street.people.length, 1);
  assert.equal(street.runs, undefined);
  assert.equal(street.tasks.find(({ id }) => id === created.task.id)?.brief, undefined);
  const resumed = await post(base, path + '/join', {}, first.token);
  assert.equal(resumed.state.team.find(({ id }) => id === first.player.id)?.role, 'manager');
  assert.notEqual(resumed.lease, first.lease);
  await sync(first, { action: 'leave', lease: first.lease });
  const after = await sync(second, { action: 'observe' });
  assert.ok(after.people.some(({ name }) => name === 'Ира'));
});

test('a reporting chain grants authority downward and across no other branch', { timeout: 12_000 }, async (t) => {
  const base = await serverFixture(t);
  const room = await post(base, '/api/rooms', {}, '', 201);
  const path = `/api/rooms/${room.id}`;
  const join = (name) => post(base, path + '/join', { name }, '', 201);
  const actors = [];
  for (const name of ['Начальник', 'Второй', 'Третий', 'Четвёртый', 'Пятый', 'Восьмой']) actors.push(await join(name));
  const [manager, a, peer, child, sibling, grandchild] = actors;
  const sync = (actor, body, status = 200) => post(base, path + '/sync', body, actor.token, status);
  const addPosition = async (title, parentId, actor) => {
    const data = await sync(manager, { action: 'position-create', title, parentId });
    const id = data.positions.at(-1).id;
    await sync(manager, { action: 'member-position', id: actor.player.id, positionId: id });
    return id;
  };
  const aPosition = await addPosition('Второй', 'head', a);
  await addPosition('Третий', 'head', peer);
  const childPosition = await addPosition('Четвёртый', aPosition, child);
  const siblingPosition = await addPosition('Пятый', aPosition, sibling);
  const leaf = await addPosition('Восьмой', childPosition, grandchild);

  const give = (from, to, status = 200) => sync(from, { action: 'task-add', title: 'Поручение', ownerId: to.player.id }, status);
  await give(manager, peer);
  await give(a, peer, 403);
  await give(peer, child, 403);
  await give(child, sibling, 403);
  await give(sibling, grandchild, 403);
  await give(child, grandchild);
  const downstream = await give(a, grandchild);
  assert.equal(downstream.task.ownerId, grandchild.player.id);
  await sync(peer, { action: 'task-assign', id: downstream.task.id, ownerId: sibling.player.id }, 403);
  const relay = await give(manager, child);
  await sync(child, { action: 'task-assign', id: relay.task.id, ownerId: sibling.player.id }, 403);
  const reassigned = await sync(child, { action: 'task-assign', id: relay.task.id, ownerId: grandchild.player.id });
  assert.equal(reassigned.task.ownerId, grandchild.player.id);
  await sync(grandchild, { action: 'task-assign', id: relay.task.id, ownerId: child.player.id }, 403);
  await sync(grandchild, { action: 'task-status', id: downstream.task.id, status: 'doing' });
  await sync(a, { action: 'position-update', id: leaf, title: 'Обход прав' }, 403);
  await sync(manager, { action: 'position-update', id: 'head', parentId: leaf }, 400);
  await sync(manager, { action: 'position-update', id: aPosition, parentId: leaf }, 409);

  await sync(manager, { action: 'position-update', id: leaf, parentId: siblingPosition, title: 'Новое название' });
  await give(child, grandchild, 403);
  await give(sibling, grandchild);
  const pruned = await sync(manager, { action: 'position-delete', id: siblingPosition });
  assert.equal(pruned.positions.find(({ id }) => id === leaf).parentId, aPosition);
  assert.equal(pruned.team.find(({ id }) => id === sibling.player.id).positionId, null);
  await give(a, grandchild);
  const cleaned = await sync(manager, { action: 'member-remove', id: grandchild.player.id });
  assert.ok(cleaned.tasks.some(({ id, ownerId }) => id === downstream.task.id && !ownerId));
  assert.ok(!cleaned.team.some(({ id }) => id === grandchild.player.id));
  await sync(grandchild, { action: 'observe' }, 401);
});

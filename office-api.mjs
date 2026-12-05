import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { avatars, cast, avatarIndex, chairs, position, blocksWalking, world, spriteGrid } from './public/world.js';
import { applyTaskAction, isTaskAction } from './public/tasks.js';
import { bearer, isHostedAgent, tokenHash, randomId } from './office-identity.mjs';
import { orgActions } from './org-admin.mjs';
import { taskScope } from './public/org.js';
import { clean, fail, publicAgents, registerApiAgent, configureApiAgent, managedApiAgent, dispatchDirect, cancelDirect } from './agents.mjs';
import { applyOfficeChange, mayUseTask, requireTaskAccess } from './office-actions.mjs';
import { readModelMetadata, stopModel } from './model-agents.mjs';
import { requireModelProvider } from './model-keys.mjs';
import { viewTaskConversation } from './agent-conversation.mjs';
import { resolveAgentProposal } from './agent-plans.mjs';
import { dueTaskTimers, nextTelegramWake, queueCompletedTask, queueExpiredTimers } from './telegram-events.mjs';

const floorVersion = 2;
const presenceLifetime = 12_000;
const managerActions = new Set(['agent-write-task', 'agent-add-model', 'agent-config-model']);
const timerChanges = new Set(['task-add', 'task-deadline', 'task-timer', 'task-status', 'task-claim', 'task-delete', 'member-remove']);

async function readJson(req) {
  if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') fail(415, 'Ожидается JSON.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.body ?? []) {
    length += chunk.length;
    if (length > 4096) fail(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    return fail(400, 'Не удалось прочитать JSON.');
  }
}

export function responseHeaders(type, cache = 'no-store') {
  return {
    'Content-Type': type,
    'Cache-Control': cache,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    ...(type.startsWith('text/html') ? {
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
    } : {}),
  };
}

export function json(status, data) {
  return new Response(JSON.stringify(data), { status, headers: responseHeaders('application/json; charset=utf-8') });
}

function visibleTask(room, viewer, task) {
  return viewTaskConversation(task, viewer?.id, mayUseTask(room, viewer, task), Boolean(viewer && viewer.id === room.managerId));
}

function snapshot(id, room, now, models, viewer = null, presenceOnly = false) {
  const members = [...room.members.values()];
  const people = members.filter((member) => now - member.seen < presenceLifetime).map(viewPlayer);
  const modelProviders = models.availability(id, room);
  const agents = publicAgents(room, now, (agent) => agent.execution === 'server' && modelProviders[agent.provider]);
  const keySettings = viewer && room.managerId === viewer.id ? {
    modelKeySaved: Object.fromEntries(Object.keys(modelProviders).map((provider) => [provider, Boolean(room.modelKeys?.[provider])])),
    modelKeyStorage: models.canStoreKeys(),
  } : {};
  if (presenceOnly) {
    // At this revision, each browser already has identity and task details.
    return {
      revision: room.revision, now, presenceOnly: true, modelProviders, ...keySettings,
      people: people.map(({ id, x, y, direction, gait, chair, cup }) => ({ id, x, y, direction, gait, chair, cup })),
      agents: agents.map(({ id, reported, providerReady }) => ({ id, reported, providerReady })),
    };
  }
  const online = new Set(people.map(({ id }) => id));
  const team = members.map((member) => ({
    ...taskScope(room, member), name: member.name, avatar: avatarIndex(member.avatar),
    color: member.color, online: online.has(member.id),
  }));
  const tasks = room.tasks.map((task) => visibleTask(room, viewer, task));
  const runScope = room.runs.length ? new Set(room.tasks.filter((task) => mayUseTask(room, viewer, task)).map(({ id: taskId }) => taskId)) : null;
  const runs = room.runs.map((run) => runScope.has(run.taskId) ? run : { ...run, messages: [] });
  return { people, team, agents, modelProviders, ...keySettings, positions: room.positions,
    revision: room.revision, now, tasks, runs };
}

function streetSnapshot(id, room, now, models) {
  const people = [...room.members.values()].filter((member) => now - member.seen < presenceLifetime).map(viewPlayer);
  const flags = models.availability(id, room);
  const agents = publicAgents(room, now, ({ provider }) => flags[provider]);
  const replies = new Map();
  for (const { apiResult } of room.tasks) {
    if (apiResult) replies.set(apiResult.agentId, (replies.get(apiResult.agentId) ?? 0) + 1);
  }
  return {
    people,
    agents: agents.map(({ id, name, reported }) => ({ id, name, reported, replies: replies.get(id) ?? 0 })),
    tasks: room.tasks.map(({ id, title, status, ownerId, timer, result }) => ({
      id, title, status, ownerId, timer: timer ? { startedAt: timer.startedAt } : null,
      result: result ? { kind: result.kind } : null,
    })),
  };
}

function handleMemberAction(id, room, member, data, now, models) {
  if (managerActions.has(data.action) && room.managerId !== member.id) {
    fail(403, 'Это действие доступно начальнику отдела.');
  }
  if (orgActions.has(data.action) || isTaskAction(data.action)) return applyOfficeChange(room, member, data, now);
  switch (data.action) {
    case 'presence':
      if (!member.chair) {
        if (Number.isFinite(data.x) && Number.isFinite(data.y)) {
          const point = position(data.x, data.y);
          if (!blocksWalking(point.x, point.y)) Object.assign(member, point);
        }
        if ([0, 1, 2, 3].includes(data.direction)) member.direction = data.direction;
        if (Number.isInteger(data.gait) && data.gait >= 0 && data.gait < spriteGrid.frames) member.gait = data.gait;
      }
      if (typeof data.cup === 'boolean') member.cup = data.cup;
      break;
    case 'chair': {
      if (data.id === null) {
        if (member.chair) {
          const seat = chairs.find(({ id }) => id === member.chair);
          if (seat) Object.assign(member, seat.approach);
          member.chair = null;
        }
        break;
      }
      const seat = chairs.find(({ id }) => id === data.id);
      if (!seat) fail(400, 'Кресло не найдено.');
      const occupant = [...room.members.values()].find((person) => person.chair === seat.id && person.id !== member.id);
      if (occupant && now - occupant.seen < presenceLifetime) fail(409, 'Кресло занято.');
      if (occupant) occupant.chair = null;
      Object.assign(member, { chair: seat.id, x: seat.x, y: seat.y, direction: seat.direction, gait: 0 });
      break;
    }
    case 'rename': {
      const name = clean(data.name, 24);
      if (!name) fail(400, 'Введи имя игрока.');
      for (const task of room.tasks) if (task.ownerId === member.id) task.owner = name;
      member.name = name;
      break;
    }
    case 'avatar':
      if (!Number.isInteger(data.avatar) || data.avatar < 0 || data.avatar >= cast.length) fail(400, 'Облик недоступен.');
      member.avatar = data.avatar;
      break;
    case 'agent-add-model': {
      if ('key' in data) fail(400, 'Введи ключ отдельно в настройках API-агентов.');
      const metadata = readModelMetadata(data);
      models.requireProvider(id, room, metadata.provider);
      const { id: modelAgentId } = registerApiAgent(room, member, data.name, metadata);
      return { modelAgentId };
    }
    case 'agent-config-model': {
      if ('key' in data) fail(400, 'Введи ключ отдельно в настройках API-агентов.');
      const agent = managedApiAgent(room, member, data.id);
      const { model } = readModelMetadata({ ...data, provider: agent.provider });
      if (model !== agent.model) {
        stopModel(room, agent, 'Модель агента изменена. Отправь задачу повторно.', now);
        agent.model = model;
      }
      return { modelAgentId: agent.id };
    }
    case 'agent-config-api': {
      const agent = managedApiAgent(room, member, data.id);
      if (data.mode === 'active') models.requireProvider(id, room, agent.provider);
      configureApiAgent(room, member, data);
      if (data.mode === 'paused') stopModel(room, agent, 'Подключение поставлено на паузу.', now);
      return {};
    }
    case 'agent-chat':
    case 'agent-send-task':
    case 'agent-write-task': {
      const agent = room.agents.find(({ id }) => id === data.agentId);
      if (!isHostedAgent(agent) || agent.mode !== 'active') fail(409, 'Выбери включённого API-агента.');
      const task = data.action === 'agent-write-task' ? null : requireTaskAccess(room, member, data.taskId);
      const recordDispatch = models.checkDispatch(id, room, agent, member.id, now);
      const dispatch = (target, chatPrompt, followUp = false) => {
        dispatchDirect(room, { taskId: target.id, agentId: agent.id, requestedById: member.id, chatPrompt, followUp }, now);
        recordDispatch();
        return { task: target };
      };
      if (!task) {
        if (typeof data.brief !== 'string' || !data.brief.trim()) fail(400, 'Опиши задачу и ожидаемый результат.');
        const newTask = applyTaskAction(room, member, { ...data, action: 'task-add' }, { now, createId: randomId });
        return dispatch(newTask, newTask.brief);
      }
      if (data.action === 'agent-chat') {
        const prompt = typeof data.message === 'string' ? data.message.trim() : '';
        if (!prompt || prompt.length > 1200) fail(400, 'Напиши сообщение до 1 200 символов.');
        return dispatch(task, prompt, true);
      }
      if (!task.brief?.trim()) fail(400, 'Сначала добавь описание задачи.');
      return dispatch(task, task.brief);
    }
    case 'agent-cancel-task':
      requireTaskAccess(room, member, data.taskId);
      return { task: cancelDirect(room, data, now) };
    default:
      fail(400, 'Неизвестное действие.');
  }
  return {};
}

function viewPlayer({ id, name, color, x, y, avatar, direction = 0, gait = 0, chair = null, cup = false }) {
  return { id, name, color, x, y, avatar: avatarIndex(avatar), direction, gait, chair, cup };
}

export function matchRoomPath(pathname) {
  const route = /^\/api\/rooms\/([\w-]{24})\/(join|sync|report|telegram|model-keys)$/.exec(pathname);
  return route ? { id: route[1], endpoint: route[2] } : null;
}

export function secureCredentialRequest(url, allowLoopback) {
  return url.protocol === 'https:' ||
    (allowLoopback && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
}

export function createOfficeApi({ createRoom, getRoom, saveRoom },
  { reportRoom, reportKey = '', telegram, models, modelKeys, localKeyEntry = false,
    bootstrapOwner = false, allowNewMembers = true } = {}) {

  function changeModelKey(id, room, { action, provider, key }, now) {
    requireModelProvider(provider);
    if (!['save', 'remove'].includes(action)) fail(400, 'Неизвестное действие с ключом.');
    if (action === 'remove' && !room.modelKeys?.[provider]) return;

    // Write only the sealed credential and commit any job cancellations together.
    const state = { ...room, modelKeys: { ...room.modelKeys }, revision: room.revision + 1 };
    if (action === 'save') {
      state.modelKeys[provider] = modelKeys.protect(id, provider, key);
    } else {
      delete state.modelKeys[provider];
      const affected = new Set(room.agents.filter((agent) => agent.provider === provider).map(({ id: agentId }) => agentId));
      state.agents = room.agents.map((agent) => affected.has(agent.id) ? { ...agent } : agent);
      state.tasks = room.tasks.map((task) => affected.has(task.apiJob?.agentId) && ['queued', 'running'].includes(task.apiJob.status)
        ? { ...task, apiJob: { ...task.apiJob } } : task);
      for (const agent of state.agents) {
        if (affected.has(agent.id)) stopModel(state, agent, 'Ключ провайдера отключён. Введи ключ и отправь задачу повторно.', now);
      }
    }
    saveRoom(id, state);
    Object.assign(room, state);
  }
  function memberSession(id, room, member, token, now) {
    return { token, lease: member.lease, player: viewPlayer(member), state: snapshot(id, room, now, models, member) };
  }

  function joinNewMember(id, room, data, now) {
    if (room.members.size >= 100) fail(409, 'Комната заполнена.');
    const token = randomId();
    const index = room.members.size;
    const point = position(world.spawn.x + (index % 8 - 3) * 16, world.spawn.y + Math.floor(index % 32 / 8) * 8);
    const member = {
      id: randomId(), name: clean(data.name, 24) || 'Гость',
      ...(blocksWalking(point.x, point.y) ? world.spawn : point), floorVersion,
      avatar: avatarIndex(data.avatar ?? index),
      color: avatars[index % avatars.length], seen: now, lease: randomId(),
    };
    room.members.set(tokenHash(token), member);
    room.managerId ??= member.id;
    room.revision++;
    saveRoom(id, room);
    return memberSession(id, room, member, token, now);
  }

  async function api(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const now = Date.now();
    if (path === '/api/rooms' && req.method === 'POST') {
      const data = await readJson(req);
      const id = createRoom();
      if (!id) fail(503, 'Достигнут лимит комнат.');
      return json(201, bootstrapOwner ? { id, ...joinNewMember(id, getRoom(id), data, Date.now()) } : { id });
    }

    const route = matchRoomPath(path);
    if (!route) fail(404, 'Адрес не найден.');
    const { id, endpoint } = route;
    if (endpoint === 'report') {
      const sent = Buffer.from(bearer(req));
      const expected = Buffer.from(reportKey);
      if (reportRoom !== id || expected.length < 24 || sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
        fail(404, 'Сводка недоступна.');
      }
      if (req.method !== 'GET') fail(405, 'Метод недоступен.');
    }
    const room = getRoom(id);
    if (!room) fail(404, 'Комната закрыта или ссылка устарела.');
    if (endpoint === 'report') {
      const state = streetSnapshot(id, room, now, models);
      return json(200, {
        people: state.people.length,
        open: state.tasks.filter(({ status }) => status === 'todo').length,
        doing: state.tasks.filter(({ status }) => status === 'doing').length,
        done: state.tasks.filter(({ status }) => status === 'done').length,
        agents: state.agents.length,
        working: state.agents.filter(({ reported }) => reported === 'working').length,
      });
    }

    if (req.method !== 'POST') fail(405, 'Метод недоступен.');
    const data = await readJson(req);
    if (endpoint === 'join') {
      const resumed = bearer(req);
      const existing = resumed && room.members.get(tokenHash(resumed));
      if (existing) {
        if (existing.floorVersion !== floorVersion || blocksWalking(existing.x, existing.y)) {
          Object.assign(existing, world.spawn, { floorVersion, chair: null, direction: 0, gait: 0 });
        }
        existing.seen = now;
        existing.lease = randomId();
        return json(200, { token: resumed, lease: existing.lease, player: viewPlayer(existing), state: snapshot(id, room, now, models, existing) });
      }
      if (data.resumeOnly === true) fail(401, 'Сеанс игрока закончился.');
      if (!allowNewMembers) fail(403, 'Эта комната доступна участникам с действующим сеансом.');
      return json(201, joinNewMember(id, room, data, Date.now()));
    }

    const token = bearer(req);
    const member = token && room.members.get(tokenHash(token));
    if (!member) fail(401, 'Сеанс игрока закончился.');
    if (endpoint === 'model-keys') {
      if (member.id !== room.managerId) fail(403, 'Ключи API-агентов настраивает начальник отдела.');
      if (!modelKeys) fail(503, 'На сервере офиса недоступно управление ключами.');
      if (!secureCredentialRequest(url, localKeyEntry)) {
        fail(403, 'Открой офис по HTTPS для управления ключами.');
      }
      changeModelKey(id, room, data, Date.now());
      if (data.action === 'remove') await models.schedule(id);
      return json(200, snapshot(id, room, Date.now(), models, member));
    }
    if (endpoint === 'telegram') {
      if (member.id !== room.managerId) fail(403, 'Отчёты настраивает начальник отдела.');
      if (!telegram) fail(503, 'Отчёты на этом сервере недоступны.');
      if (!secureCredentialRequest(url, localKeyEntry)) fail(403, 'Открой офис по HTTPS для настройки отчётов.');
      return json(200, await telegram.handle(id, room, data, now));
    }
    // The street may watch an open invitation without making the visitor appear on the floor.
    if (data.action === 'observe') {
      return json(200, data.view === 'street' ? streetSnapshot(id, room, Date.now(), models) : snapshot(id, room, Date.now(), models, member));
    }
    if (data.action === 'leave') {
      // A previous page can finish a keepalive after a new visit has started.
      if (member.lease && data.lease === member.lease) {
        if (member.chair) {
          const seat = chairs.find(({ id }) => id === member.chair);
          if (seat) Object.assign(member, seat.approach);
        }
        Object.assign(member, { seen: 0, chair: null, cup: false, gait: 0 });
      }
      return json(200, snapshot(id, room, Date.now(), models, member, true));
    }
    const mutationAt = Date.now();
    if (['agent-confirm', 'agent-discard'].includes(data.action)) {
      const task = requireTaskAccess(room, member, data.taskId);
      const changes = resolveAgentProposal(room, task, member, data.proposalId, data.action, mutationAt);
      if (changes.tasks) {
        const state = { ...room, ...changes, revision: room.revision + 1 };
        const timerWakeChanged = telegram && nextTelegramWake(state) !== nextTelegramWake(room);
        saveRoom(id, state);
        Object.assign(room, state);
        if (timerWakeChanged) await telegram.reschedule(id, room);
      }
      return json(200, snapshot(id, room, mutationAt, models, room.members.get(tokenHash(token))));
    }
    const changesTimers = Boolean(telegram && room.telegramReport && timerChanges.has(data.action));
    const dueBefore = changesTimers ? dueTaskTimers(room, mutationAt) : [];
    const wasDone = data.action === 'task-status' && room.tasks.find(({ id }) => id === data.id)?.status === 'done';
    const result = handleMemberAction(id, room, member, data, mutationAt, models);
    if (changesTimers) {
      queueExpiredTimers(room, [...dueBefore, ...dueTaskTimers(room, mutationAt)], mutationAt);
      if (data.action === 'task-status' && !wasDone && result.task?.status === 'done') {
        queueCompletedTask(room, result.task, member, mutationAt);
      }
    }
    member.seen = Date.now();
    if (!['presence', 'chair'].includes(data.action)) {
      room.revision++;
      saveRoom(id, room);
    }
    if (['agent-chat', 'agent-send-task', 'agent-write-task'].includes(data.action) && result.task?.apiJob.execution === 'server') {
      await models.schedule(id);
    }
    if (changesTimers) await telegram.reschedule(id, room);
    const currentPresence = data.action === 'presence' && data.revision === room.revision;
    if (result.task) result.task = visibleTask(room, member, result.task);
    return json(200, { ...snapshot(id, room, Date.now(), models, member, currentPresence), ...result });
  }

  return async (request) => {
    try {
      return await api(request);
    } catch (error) {
      if (!error.status) console.error('Ошибка обработки запроса офиса.');
      return json(error.status ?? 500, { error: error.status ? error.message : 'Ошибка сервера.' });
    }
  };
}

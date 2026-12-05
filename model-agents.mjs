import { agentAction, fail, failDirectJob } from './agents.mjs';
import { fetchModelReply, modelRequestTimeout } from './model-provider.mjs';
import { modelProviders, requireModelProvider } from './model-keys.mjs';
import { dialogueContext, trimConversation, turnFor } from './agent-conversation.mjs';
import { agentDirectory, agentTurnSchema, parseAgentTurn, prepareAgentReply, projectAgentBoard } from './agent-plans.mjs';
import { taskTimeZone } from './public/tasks.js';
import { mayUseTask } from './office-actions.mjs';
import { findRoomMember, isHostedAgent } from './office-identity.mjs';

export const modelJobLease = modelRequestTimeout + 15_000;
const dispatchWindow = 60_000;
const dispatchPerMember = 8;
const dispatchPerRoom = 20;

export function readModelMetadata({ provider, model }) {
  requireModelProvider(provider);
  if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,99}$/.test(model.trim())) {
    fail(400, 'Укажи идентификатор модели из кабинета провайдера.');
  }
  return { provider, model: model.trim(), execution: 'server' };
}

export function stopModel(room, agent, message, now) {
  for (const task of room.tasks) {
    if (task.apiJob?.agentId === agent.id && failDirectJob(task, task.apiJob.id, message, now)) {
      agent.reported = 'idle';
    }
  }
}

export function modelWakeAt(room) {
  let queued = Infinity;
  let recovery = Infinity;
  for (const { apiJob: job } of room?.tasks ?? []) {
    if (job?.execution !== 'server') continue;
    if (job.status === 'queued') queued = Math.min(queued, job.queuedAt);
    if (job.status === 'running') recovery = Math.min(recovery, job.updatedAt + modelJobLease);
  }
  return Number.isFinite(recovery) ? recovery : queued;
}

export function createServerModels({ getRoom, saveRoom, keys, guide, schedule = () => {}, fetcher }) {
  const active = new Map();
  let instructions;

  // Presence polls only need readiness flags. Decrypt the credential again for a real request.
  const availabilityCache = new WeakMap();
  function availability(id, room) {
    const cached = availabilityCache.get(room);
    if (cached?.id === id && cached.saved === room.modelKeys) return cached.flags;
    const flags = Object.fromEntries(modelProviders.map((provider) => [provider, Boolean(keys.read(id, room, provider))]));
    availabilityCache.set(room, { id, saved: room.modelKeys, flags });
    return flags;
  }

  const missingKey = 'Начальнику отдела нужно сохранить API-ключ провайдера в настройках API-агентов.';
  function requireProvider(id, room, provider) {
    const key = keys.read(id, room, provider);
    if (!key) fail(503, missingKey);
    return key;
  }

  function checkDispatch(id, room, agent, memberId, now) {
    if (!isHostedAgent(agent) || agent.execution !== 'server') fail(409, 'Настрой серверное подключение этого агента.');
    if (!availability(id, room)[agent.provider]) fail(503, missingKey);
    if (room.tasks.some(({ apiJob }) => apiJob?.agentId === agent.id && ['queued', 'running'].includes(apiJob.status))) {
      fail(409, 'У этой модели уже есть задание в очереди или в работе.');
    }
    const recent = (room.modelDispatches ?? []).filter(({ at }) => at > now - dispatchWindow);
    if (recent.length >= dispatchPerRoom || recent.filter(({ member }) => member === memberId).length >= dispatchPerMember) {
      fail(429, 'Слишком много запросов к агенту за минуту. Попробуй чуть позже.');
    }
    // The caller records the accepted dispatch before persisting the room.
    return () => { room.modelDispatches = [...recent, { member: memberId, at: now }]; };
  }

  function persist(id, room) {
    room.revision++;
    saveRoom(id, room);
  }

  function finishJob(id, room, task, agent, original, result) {
    if (!room.agents.includes(agent)) return;
    task = room.tasks.find((candidate) => candidate.id === task.id);
    if (task?.apiJob?.id !== original.id || task.apiJob.status !== 'running') {
      if (agent.reported === 'working') {
        agent.reported = 'idle';
        persist(id, room);
      }
      return;
    }
    const now = Date.now();
    const accessRevoked = !mayUseTask(room, findRoomMember(room, original.requestedById), task);
    if (result.error || accessRevoked) {
      const message = accessRevoked ? 'У отправителя больше нет доступа к задаче.' : result.error;
      if (!failDirectJob(task, original.id, message, now)) return;
      agent.reported = 'error';
      agent.reportedAt = now;
    } else {
      const command = { action: 'reply', stage: 'execute', runId: original.id, revision: original.revision };
      if (!agentAction(room, agent, { ...command, ...result }, now)) return;
      const turn = turnFor(task, original);
      if (turn) {
        if (result.proposal) turn.proposal = result.proposal;
        if (result.report) turn.report = result.report;
        trimConversation(task);
      }
    }
    persist(id, room);
  }

  async function processRoomQueue(id, room, now) {
    let expired = false;
    for (const task of room.tasks) {
      const job = task.apiJob;
      if (job?.execution !== 'server' || job.status !== 'running' || job.updatedAt + modelJobLease > now) continue;
      if (failDirectJob(task, job.id, 'Выполнение прервалось. Отправь задачу агенту повторно.', now)) {
        const interrupted = room.agents.find(({ id }) => id === job.agentId);
        if (interrupted) interrupted.reported = 'error';
        expired = true;
      }
    }
    if (expired) persist(id, room);

    const task = room.tasks.filter(({ apiJob }) => apiJob?.execution === 'server' && apiJob.status === 'queued')
      .sort((a, b) => a.apiJob.queuedAt - b.apiJob.queuedAt)[0];
    if (!task) return;
    const job = task.apiJob;
    const agent = room.agents.find(({ id }) => id === job.agentId);
    if (!isHostedAgent(agent) || agent.mode !== 'active' || agent.execution !== 'server') {
      failDirectJob(task, job.id, 'Серверное подключение агента недоступно. Проверь ключ и состояние подключения.', now);
      persist(id, room);
      return;
    }
    if (!mayUseTask(room, findRoomMember(room, job.requestedById), task)) {
      failDirectJob(task, job.id, 'У отправителя больше нет доступа к задаче.', now);
      persist(id, room);
      return;
    }
    const command = { action: 'claim', stage: 'execute', runId: job.id, revision: job.revision };
    if (!agentAction(room, agent, command, now)) return;
    persist(id, room);
    // Keep a wakeup for a charged request that outlives this process.
    await schedule(id);
    let result;
    try {
      const turn = turnFor(task, job);
      instructions ??= Promise.resolve().then(guide).catch((error) => { instructions = undefined; throw error; });
      const guideContents = await instructions;
      const guideText = turn
        ? 'You are the agent in a SHIFT HQ task conversation.\n\n' + guideContents
        : guideContents + '\n\nFor this handoff, return a plain-text deliverable.';
      const current = room.tasks.find((candidate) => candidate.id === task.id);
      if (current?.apiJob?.id === job.id && current.apiJob.status === 'running') {
        const member = findRoomMember(room, job.requestedById);
        const board = projectAgentBoard(room, member, current, Date.now());
        const key = requireProvider(id, room, agent.provider);
        const input = { title: current.title, brief: current.brief, board };
        if (turn) Object.assign(input, agentDirectory(room, member), {
          message: turn.prompt, history: dialogueContext(current, job),
          requestClock: { at: new Date(job.queuedAt).toISOString(), timeZone: taskTimeZone },
        });
        result = await fetchModelReply({ agent, key, input, guide: guideText, schema: turn ? agentTurnSchema(room, member) : undefined, fetcher });
        if (turn && result.text) {
          const latest = room.tasks.find((candidate) => candidate.id === task.id);
          if (latest?.apiJob?.id === job.id && latest.apiJob.status === 'running') {
            result = { ...prepareAgentReply(room, latest, job, parseAgentTurn(result.text), Date.now()), usage: result.usage };
          }
        }
      }
    } catch (error) {
      result = { error: error.status ? error.message : 'Сервер не смог подготовить контекст задания.' };
    }
    finishJob(id, room, task, agent, job, result ?? { error: 'Передача агенту больше недоступна.' });
  }

  async function run(id, now = Date.now()) {
    const room = getRoom(id);
    if (!room || active.has(id) || modelWakeAt(room) > now) return;
    active.set(id, now + modelJobLease);
    try {
      await processRoomQueue(id, room, now);
    } finally {
      active.delete(id);
      await schedule(id);
    }
  }

  const wakeAt = (id, room) => active.get(id) ?? modelWakeAt(room);
  return { availability, requireProvider, checkDispatch, run, schedule, wakeAt, canStoreKeys: keys.available };
}

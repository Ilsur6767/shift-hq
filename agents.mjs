import { isHostedAgent, tokenHash, randomId } from './office-identity.mjs';
import { rememberTurn, trimConversation, turnFor } from './agent-conversation.mjs';

export const clean = (value, limit) => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').slice(0, limit) : '';
export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const roomApiLimit = 24;
const activeDirect = new Set(['queued', 'running']);

function agentName(room, proposed, exceptId) {
  const name = clean(proposed, 38);
  if (!name) fail(400, 'Введи имя API-агента.');
  if (room.agents.some((agent) => agent.id !== exceptId &&
      String(agent.name ?? '').toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru'))) {
    fail(409, 'В комнате уже есть агент с таким именем.');
  }
  return name;
}

export function registerApiAgent(room, member, name, modelConnection) {
  requireAgentManager(room, member);
  if (!isHostedAgent({ kind: 'api', ...modelConnection })) fail(400, 'Выбери провайдера модели.');
  if (room.agents.length >= roomApiLimit) fail(409, 'Достигнут лимит API-агентов комнаты.');
  const { provider, model } = modelConnection;
  const agent = {
    id: randomId(), ownerId: member.id, name: agentName(room, name),
    kind: 'api', standalone: true, mode: 'active', execution: 'server', provider, model, reported: 'idle',
  };
  room.agents.push(agent);
  return { id: agent.id };
}

function requireAgentManager(room, member) {
  if (room.managerId !== member.id) fail(403, 'API-агентов настраивает начальник отдела.');
}

export function managedApiAgent(room, member, id) {
  requireAgentManager(room, member);
  const agent = room.agents.find((item) => item.id === id && isHostedAgent(item));
  if (!agent) fail(404, 'API-агент не найден.');
  return agent;
}

export function configureApiAgent(room, member, { id, name, mode, rotate }) {
  const agent = managedApiAgent(room, member, id);
  if (rotate !== undefined) fail(400, 'Ссылка и ключ внешнего агента недоступны.');
  if (mode !== undefined && !['active', 'paused'].includes(mode)) fail(400, 'Неизвестный режим.');
  if (name !== undefined) agent.name = agentName(room, name, agent.id);
  if (mode !== undefined) agent.mode = mode;
}

export function publicAgents(room, now, modelAvailable = () => false) {
  return room.agents.filter(isHostedAgent).map((record) => {
    const { id, ownerId, name, kind, standalone, mode, provider, model, execution, usage } = record;
    const providerReady = modelAvailable(record, now);
    const reported = !providerReady ? 'offline' : mode === 'paused' ? 'paused' : record.reported;
    return { id, ownerId, name, kind, standalone, mode, provider, model, execution, reported, providerReady, usage };
  });
}

// Bind a dispatch to the brief it was made against, while allowing parallel timer updates.
function taskRevision(task) {
  return tokenHash(JSON.stringify([task.title, task.brief ?? '']));
}

export function invalidateDirectJob(task, now) {
  const job = task.apiJob;
  if (!job || !activeDirect.has(job.status)) return false;
  if ((task.status !== 'done' || job.followUp) && job.revision === taskRevision(task)) return false;
  job.status = task.status === 'done' ? 'cancelled' : 'stale';
  job.updatedAt = now;
  return true;
}

export function failDirectJob(task, jobId, message, now) {
  const job = task.apiJob;
  if (job?.id !== jobId || !activeDirect.has(job.status)) return false;
  Object.assign(job, { status: 'failed', error: message, updatedAt: now });
  task.updatedAt = now;
  return true;
}

export function dispatchDirect(room, { taskId, agentId, requestedById, chatPrompt, followUp = false }, now) {
  const task = room.tasks.find(({ id }) => id === taskId);
  if (!task) fail(404, 'Задача не найдена.');
  if (task.status === 'done' && !followUp) fail(409, 'Задача уже завершена.');
  const agent = room.agents.find((item) => item.id === agentId && isHostedAgent(item));
  if (!agent) fail(404, 'Подключи API-агента, чтобы передать ему задачу.');
  if (agent.mode !== 'active') fail(409, 'Сними агента с паузы перед передачей задачи.');
  if (activeDirect.has(task.apiJob?.status) && task.apiJob.revision === taskRevision(task)) {
    fail(409, 'Агент уже работает над этой задачей.');
  }
  const previous = task.apiJob;
  task.apiJob = {
    id: randomId(), agentId: agent.id, agentName: agent.name, requestedById,
    status: 'queued', revision: taskRevision(task), queuedAt: now, updatedAt: now,
    execution: 'server',
    ...(followUp ? { followUp: true } : {}),
  };
  if (chatPrompt !== undefined) rememberTurn(task, task.apiJob, chatPrompt, previous);
  task.updatedAt = now;
  return task;
}

export function cancelDirect(room, { taskId, jobId }, now) {
  const task = room.tasks.find(({ id }) => id === taskId);
  if (!task?.apiJob) fail(404, 'Передача агенту не найдена.');
  const job = task.apiJob;
  if (jobId !== undefined && jobId !== job.id) fail(409, 'Задачу уже передали повторно. Обнови доску.');
  if (job.status === 'cancelled') return task;
  if (!activeDirect.has(job.status)) fail(409, 'Эта передача уже завершена.');
  job.status = 'cancelled';
  job.updatedAt = now;
  task.updatedAt = now;
  return task;
}

export function removeTaskAgentWork(room, task) {
  room.runs = room.runs.filter(({ taskId }) => taskId !== task.id);
  const job = task.apiJob;
  if (job?.status !== 'running') return;
  const agent = room.agents.find(({ id }) => id === job.agentId);
  if (agent?.reported === 'working' && !room.tasks.some((item) =>
    item !== task && item.apiJob?.agentId === agent.id && item.apiJob.status === 'running')) {
    agent.reported = 'idle';
  }
}

function executeDirect(room, agent, data, now) {
  if (!isHostedAgent(agent)) fail(403, 'Задача доступна только серверному API-агенту.');
  const task = room.tasks.find(({ apiJob }) => apiJob && apiJob.id === data.runId && apiJob.agentId === agent.id);
  if (!task) fail(404, 'Передача этому агенту не найдена.');
  const job = task.apiJob;
  if (data.revision !== job.revision) fail(409, 'Версия задания не совпадает. Запроси очередь повторно.');

  const text = typeof data.text === 'string' ? data.text.replace(/\r\n?/gu, '\n').trim() : '';
  if (data.action === 'reply' && (!text || text.length > 1200)) fail(400, 'Ответ должен содержать от 1 до 1200 символов.');
  if (job.status === 'complete' && data.action === 'reply' &&
      task.apiResult?.jobId === job.id && task.apiResult.text === text) return false;

  if (!activeDirect.has(job.status) || agent.mode !== 'active' ||
      (task.status === 'done' && !job.followUp) || job.revision !== taskRevision(task)) {
    fail(409, 'Передача завершена, изменилась или агент на паузе.');
  }
  if (data.action === 'claim') {
    if (job.status === 'running') return false;
    job.status = 'running';
    agent.reported = 'working';
  } else {
    job.status = 'complete';
    task.apiResult = { jobId: job.id, agentId: agent.id, agentName: agent.name, text, completedAt: now, scopedTo: job.requestedById };
    const turn = turnFor(task, job);
    if (turn) {
      turn.reply = text;
      trimConversation(task);
    }
    if (agent.provider) {
      const { usage } = data;
      const input = usage?.input;
      const output = usage?.output;
      if ([input, output].every((count) => Number.isInteger(count) && count >= 0 && count <= 2_000_000)) {
        task.apiResult.usage = { input, output, model: agent.model, provider: agent.provider };
        const total = agent.usage ?? { requests: 0, input: 0, output: 0 };
        agent.usage = { requests: total.requests + 1, input: total.input + input, output: total.output + output };
      }
    }
    task.updatedAt = now;
    agent.reported = 'idle';
  }
  agent.reportedAt = now;
  job.updatedAt = now;
  return true;
}

export function agentAction(room, agent, data, now) {
  if (data.stage !== 'execute' || !['claim', 'reply'].includes(data.action)) fail(400, 'Неизвестное действие агента.');
  return executeDirect(room, agent, data, now);
}

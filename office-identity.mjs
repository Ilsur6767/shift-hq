import { createHash, randomBytes } from 'node:crypto';
import { newOffice } from './public/world.js';
import { newPositions } from './public/org.js';
import { migrateTelegramEvents, storeTelegramWake } from './telegram-events.mjs';

export const randomId = () => randomBytes(18).toString('base64url');
export const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
export const bearer = (request) => /^Bearer (\S{16,128})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';

export function findRoomMember(room, id) {
  if (typeof id !== 'string') return undefined;
  for (const member of room.members.values()) {
    if (member.id === id) return member;
  }
  return undefined;
}

export function newRoom() {
  return { ...newOffice(), members: new Map(), managerId: null, positions: newPositions(), agents: [], runs: [], revision: 0 };
}

export function restoreRoom(payload, now = Date.now()) {
  const room = JSON.parse(payload);
  room.members = new Map(room.members.map(([key, member]) => [key, { ...member, seen: 0, chair: null, cup: false }]));
  const managerId = room.managerId ?? room.members.values().next().value?.id ?? null;
  const identityChanged = managerId !== room.managerId || !room.positions;
  room.managerId = managerId;
  room.positions ??= newPositions();

  // Repair saved data before either runtime publishes the room or schedules it.
  const agentChanged = migrateAgentState(room, now);
  const telegramChanged = migrateTelegramEvents(room, now);
  const wakeChanged = storeTelegramWake(room);
  return { room, changed: identityChanged || agentChanged || telegramChanged || wakeChanged };
}

export const modelProviders = Object.freeze(['anthropic', 'openai']);
export const isHostedAgent = (record) => record?.kind === 'api' && modelProviders.includes(record.provider);
export const isAgentTaskChange = (step) => ['task_add', 'task_assign', 'task_set_limit', 'task_set_deadline'].includes(step?.kind);
export const isAgentOrganizationChange = (step) => ['position_add', 'position_update', 'position_remove', 'member_position'].includes(step?.kind);

export function migrateAgentState(room, now = Date.now()) {
  let changed = false;
  const agents = (room.agents ?? []).filter(isHostedAgent);
  if (!room.agents || agents.length !== room.agents.length) {
    room.agents = agents;
    changed = true;
  }
  const upgraded = new Set();
  for (const agent of agents) {
    for (const field of ['credential', 'connectInvite', 'modelTab', 'modelSeen']) {
      if (Object.hasOwn(agent, field)) {
        delete agent[field];
        changed = true;
      }
    }
    if (agent.execution !== 'server' || !agent.standalone) {
      Object.assign(agent, { execution: 'server', standalone: true, reported: 'idle' });
      upgraded.add(agent.id);
      changed = true;
    }
  }
  const eligible = new Set(agents.map(({ id }) => id));
  const members = new Set([...room.members.values()].map(({ id }) => id));
  for (const task of room.tasks) {
    const job = task.apiJob;
    if (['queued', 'running'].includes(job?.status) &&
        (!eligible.has(job.agentId) || upgraded.has(job.agentId) || job.execution !== 'server' || !members.has(job.requestedById))) {
      Object.assign(job, { status: 'failed', error: 'Подключение было отключено. Отправь задачу через API модели.', updatedAt: now });
      task.updatedAt = now;
      changed = true;
    }
    const result = task.apiResult;
    if (result && !result.scopedTo) {
      const turn = task.agentChat?.find(({ id }) => id === result.jobId);
      result.scopedTo = turn?.requesterId ?? (job?.id === result.jobId ? job?.requestedById : null) ?? 'archive';
      changed = true;
    }
    // Preserve completed work and conversations while invalidating old administrative previews.
    for (const { proposal } of task.agentChat ?? []) {
      const reviewedOrganization = /^[a-f0-9]{64}$/.test(proposal?.organizationRevision ?? '');
      if (proposal?.status === 'pending' &&
          (!Array.isArray(proposal.steps) || !proposal.steps.every((step) =>
            isAgentTaskChange(step) || (reviewedOrganization && isAgentOrganizationChange(step))))) {
        proposal.status = 'discarded';
        changed = true;
      }
    }
  }
  room.runs ??= [];
  for (const run of room.runs) {
    if (['draft', 'review'].includes(run.stage)) {
      Object.assign(run, { stage: 'cancelled', updated: now });
      changed = true;
    }
  }
  for (const field of ['agent', 'claudeProposal']) {
    if (Object.hasOwn(room, field)) {
      delete room[field];
      changed = true;
    }
  }
  if (changed) room.revision++;
  return changed;
}

export function serializeRoom(room) {
  return JSON.stringify({ ...room, members: [...room.members] });
}

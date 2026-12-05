import { clean, fail } from './agents.mjs';
import { findRoomMember, randomId } from './office-identity.mjs';
import { headPosition, isAbove, memberPosition } from './public/org.js';

export const orgActions = new Set(['position-create', 'position-update', 'position-delete', 'member-position', 'member-remove']);

export function removeRoomMember(room, memberId, now) {
  if (memberId === room.managerId) fail(409, 'Начальника отдела нельзя убрать из команды.');
  const entry = [...room.members].find(([, member]) => member.id === memberId);
  if (!entry) fail(404, 'Сотрудник не найден.');

  const removedAgents = new Set(room.agents.filter(({ ownerId }) => ownerId === memberId).map(({ id }) => id));
  room.members.delete(entry[0]);
  room.agents = room.agents.filter(({ id }) => !removedAgents.has(id));
  for (const task of room.tasks) {
    if (task.ownerId === memberId) {
      delete task.ownerId;
      delete task.owner;
      if (Number.isFinite(task.timer?.startedAt)) {
        task.timer.elapsedMs = (task.timer.elapsedMs ?? 0) + Math.max(0, now - task.timer.startedAt);
        task.timer.startedAt = null;
      }
      task.updatedAt = now;
    }
    if (removedAgents.has(task.apiJob?.agentId) && ['queued', 'running'].includes(task.apiJob.status)) {
      Object.assign(task.apiJob, { status: 'cancelled', error: 'Подключение сотрудника удалено.', updatedAt: now });
    }
  }
  for (const run of room.runs) {
    if (['draft', 'review'].includes(run.stage) && (removedAgents.has(run.first) || removedAgents.has(run.second))) {
      Object.assign(run, { stage: 'cancelled', updated: now });
    }
  }
}

export function changeOrganization(room, data, now) {
  if (data.action === 'member-remove') return removeRoomMember(room, data.id, now);
  const positionById = (id) => room.positions.find((position) => position.id === id);
  if (data.action === 'member-position') {
    const member = findRoomMember(room, data.id);
    if (!member) fail(404, 'Сотрудник не найден.');
    if (member.id === room.managerId || data.positionId === headPosition) fail(409, 'Верхняя должность закреплена за начальником отдела.');
    if (data.positionId !== null && !positionById(data.positionId)) fail(404, 'Должность не найдена.');
    member.positionId = data.positionId;
    return;
  }
  if (data.action === 'position-delete') {
    const position = positionById(data.id);
    if (!position || position.id === headPosition) fail(400, 'Выбери должность ниже начальника отдела.');
    for (const member of room.members.values()) {
      if (memberPosition(room, member) === position.id) member.positionId = null;
    }
    for (const child of room.positions) {
      if (child.parentId === position.id) child.parentId = position.parentId;
    }
    room.positions = room.positions.filter(({ id }) => id !== position.id);
    return;
  }
  const updating = data.action === 'position-update';
  const position = updating ? positionById(data.id) : null;
  if (updating && (!position || position.id === headPosition)) fail(400, 'Выбери должность ниже начальника отдела.');
  const title = data.title === undefined && position ? position.title : clean(data.title, 48);
  const parentId = data.parentId === undefined ? position?.parentId ?? headPosition : data.parentId;
  if (!title) fail(400, 'Введи название должности.');
  if (!positionById(parentId)) fail(404, 'Вышестоящая должность не найдена.');
  if (position && (position.id === parentId || isAbove(room.positions, position.id, parentId))) {
    fail(409, 'Стрелка должна вести вниз. Такая связь замкнёт цепочку.');
  }
  if (position) Object.assign(position, { title, parentId });
  else room.positions.push({ id: randomId(), title, parentId });
}

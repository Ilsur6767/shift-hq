import { applyTaskAction } from './public/tasks.js';
import { canGiveTask, taskScope } from './public/org.js';
import { findRoomMember, randomId } from './office-identity.mjs';
import { fail, invalidateDirectJob, removeTaskAgentWork } from './agents.mjs';
import { changeOrganization, orgActions } from './org-admin.mjs';

const supervisionActions = new Set(['task-edit', 'task-delete']);

export function supervises(room, member, recipient) {
  if (room.managerId === member.id) return true;
  return Boolean(recipient && canGiveTask(room.positions, taskScope(room, member), taskScope(room, recipient)));
}

export function mayUseTask(room, member, task) {
  return Boolean(member && (task.ownerId === member.id || supervises(room, member, findRoomMember(room, task.ownerId))));
}

export function requireTaskAccess(room, member, id, supervise = false) {
  const task = room.tasks.find((candidate) => candidate.id === id);
  if (!task) fail(404, 'Задача не найдена.');
  const allowed = supervise ? supervises(room, member, findRoomMember(room, task.ownerId)) : mayUseTask(room, member, task);
  if (!allowed) fail(403, 'Задача находится вне твоей зоны ответственности.');
  return task;
}

function requireAssignable(room, member, id) {
  if (id == null && room.managerId === member.id) return;
  if (id == null) fail(403, 'Выбери сотрудника ниже в своей ветке.');
  const recipient = findRoomMember(room, id);
  if (!recipient) fail(400, 'Исполнитель не входит в эту комнату.');
  if (!supervises(room, member, recipient)) fail(403, 'Поручение можно дать только сотруднику ниже в своей ветке.');
}

export function applyOfficeChange(room, member, data, now) {
  if ((orgActions.has(data.action) || data.action === 'task-claim') && room.managerId !== member.id) {
    fail(403, 'Это действие доступно начальнику отдела.');
  }
  if (orgActions.has(data.action)) {
    changeOrganization(room, data, now);
    return {};
  }
  if (data.action !== 'task-add') requireTaskAccess(room, member, data.id, supervisionActions.has(data.action));
  if (data.action === 'task-add' || data.action === 'task-assign') requireAssignable(room, member, data.ownerId);
  const task = applyTaskAction(room, member, data, { now, roster: [...room.members.values()], createId: randomId });
  if (data.action === 'task-delete') {
    removeTaskAgentWork(room, task);
    return {};
  }
  invalidateDirectJob(task, now);
  return { task };
}

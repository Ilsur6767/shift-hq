export const headPosition = 'head';
export const defaultPosition = 'employee';

export function newPositions() {
  return [
    { id: headPosition, title: 'Начальник отдела', parentId: null },
    { id: defaultPosition, title: 'Сотрудник', parentId: headPosition },
  ];
}

export function isAbove(positions, parentId, childId) {
  if (!parentId || !childId || parentId === childId) return false;
  const parents = new Map(positions.map(({ id, parentId: parent }) => [id, parent]));
  const visited = new Set([childId]);
  for (let cursor = parents.get(childId); cursor && !visited.has(cursor); cursor = parents.get(cursor)) {
    if (cursor === parentId) return true;
    visited.add(cursor);
  }
  return false;
}

export function canGiveTask(positions, actor, recipient) {
  return Boolean(actor && recipient && (actor.role === 'manager' ||
    (actor.id !== recipient.id && isAbove(positions, actor.positionId, recipient.positionId))));
}

export function memberPosition(room, member) {
  if (member.id === room.managerId) return headPosition;
  const id = member.positionId === undefined ? defaultPosition : member.positionId;
  return id !== headPosition && room.positions.some((position) => position.id === id) ? id : null;
}

export function taskScope(room, member) {
  return { id: member.id, role: member.id === room.managerId ? 'manager' : 'employee', positionId: memberPosition(room, member) };
}

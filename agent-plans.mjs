import { clean, fail } from './agents.mjs';
import { applyOfficeChange, mayUseTask, supervises } from './office-actions.mjs';
import { headPosition, memberPosition } from './public/org.js';
import { findRoomMember, isAgentOrganizationChange, tokenHash } from './office-identity.mjs';
import { formatTaskDeadline } from './public/tasks.js';

const reviewTime = 10 * 60_000;
const limit = 6;
const textField = { type: 'string' };
const optionalText = { type: ['string', 'null'] };
const timerLimit = { type: 'integer', description: 'Work timer limit in positive whole minutes.' };
const deadline = { type: ['integer', 'string'], description: 'Calendar deadline: positive whole minutes from requestClock.at, or an ISO 8601 date and time with a UTC offset.' };
const taskActions = {
  task_add: { title: textField, brief: textField, ownerId: optionalText,
    timerLimitMinutes: { ...timerLimit, type: ['integer', 'null'] }, deadline: { ...deadline, type: [...deadline.type, 'null'] } },
  task_assign: { taskId: textField, ownerId: optionalText },
  task_set_limit: { taskId: textField, timerLimitMinutes: timerLimit },
  task_set_deadline: { taskId: textField, deadline },
};
const actions = {
  ...taskActions,
  position_add: { title: textField, parent: optionalText },
  position_update: { positionId: textField, title: optionalText, parent: optionalText },
  position_remove: { positionId: textField },
  member_position: { memberId: textField, positionId: optionalText },
};

function objectSchema(properties) {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
}

const turnSchema = (allowed) => objectSchema({
  text: textField,
  report: { type: 'boolean' },
  changes: { type: 'array', items: { anyOf: Object.entries(allowed).map(([kind, fields]) =>
    objectSchema({ kind: { type: 'string', enum: [kind] }, ...fields })) } },
});
const staffTurnSchema = turnSchema(taskActions);
const managerTurnSchema = turnSchema(actions);

export const agentTurnSchema = (room, member) => room.managerId === member.id ? managerTurnSchema : staffTurnSchema;

function matchesField(value, type) {
  const actual = value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
  return Array.isArray(type) ? type.includes(actual) : type === actual;
}

export function parseAgentTurn(text) {
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { fail(502, 'Агент вернул ответ в неизвестном формате. Попробуй отправить сообщение ещё раз.'); }
  const { text: reply, report, changes } = parsed ?? {};
  const invalid = () => fail(502, 'Агент вернул неполный ответ. Уточни сообщение и попробуй снова.');
  if (typeof reply !== 'string' || typeof report !== 'boolean' || !Array.isArray(changes) || changes.length > limit) invalid();
  for (const step of changes) {
    if (!step || !Object.hasOwn(actions, step.kind)) invalid();
    const fields = actions[step.kind];
    if (Object.keys(step).length !== Object.keys(fields).length + 1 ||
        Object.entries(fields).some(([field, { type }]) => !matchesField(step[field], type))) invalid();
  }
  const message = reply.replace(/\r\n?/gu, '\n').trim().slice(0, 1200).replace(/[\ud800-\udbff]$/u, '');
  if (!message && !report && !changes.length) invalid();
  return { text: message || (report ? 'Подготовил отчёт по доступным задачам.' : 'Проверь предложенные изменения перед подтверждением.'), report, changes };
}

export function projectAgentBoard(room, member, task, now) {
  if (!mayUseTask(room, member, task)) fail(403, 'У отправителя больше нет доступа к задаче.');
  const tasks = [];
  const counts = { todo: 0, doing: 0, done: 0 };
  for (const item of room.tasks) {
    if (!mayUseTask(room, member, item)) continue;
    const job = item.apiJob;
    tasks.push({
      id: item.id, title: item.title, status: item.status,
      assignee: findRoomMember(room, item.ownerId)?.name ?? item.owner ?? null,
      timerLimitMinutes: item.timer?.limitMs ? item.timer.limitMs / 60_000 : null,
      deadlineAt: item.deadline ? new Date(item.deadline.at).toISOString() : null,
      agent: job ? { name: job.agentName, status: job.status } : null,
    });
    counts[item.status]++;
  }
  return {
    readOnly: true, checkedAt: new Date(now).toISOString(),
    scope: member.id === room.managerId ? 'room' : 'dispatcher_scope',
    assignedTaskId: task.id, counts, tasks,
  };
}

export function agentDirectory(room, member) {
  const managePositions = room.managerId === member.id;
  const roster = [];
  const assignableMemberIds = [];
  for (const person of room.members.values()) {
    const canAssign = supervises(room, member, person);
    if (canAssign) assignableMemberIds.push(person.id);
    if (person.id === member.id || canAssign) roster.push({ id: person.id, name: person.name, positionId: memberPosition(room, person) });
  }
  const visiblePositions = new Set(roster.map(({ positionId }) => positionId));
  const positions = managePositions
    ? room.positions.map(({ id, title, parentId }) => ({ id, title, parentId }))
    : room.positions.filter(({ id }) => visiblePositions.has(id)).map(({ id, title }) => ({ id, title }));
  return { positions, roster, requesterId: member.id, permissions: { assignableMemberIds, managePositions } };
}

const normalizedPosition = (value) => clean(value, 48).toLocaleLowerCase('ru');

function resolvePosition(room, reference) {
  const byId = room.positions.find(({ id }) => id === reference);
  if (byId) return byId;
  const matches = room.positions.filter(({ title }) => normalizedPosition(title) === normalizedPosition(reference));
  if (matches.length !== 1) fail(400, 'Не удалось однозначно определить должность. Уточни её название.');
  return matches[0];
}

function organizationRevision(room) {
  return tokenHash(JSON.stringify([room.positions, [...room.members.values()].map((person) =>
    [person.id, person.name, memberPosition(room, person)]), room.managerId]));
}

function applyOrganizationStep(room, step, apply) {
  if (step.kind === 'position_add') {
    const title = clean(step.title, 48);
    const parent = resolvePosition(room, step.parent ?? headPosition);
    apply({ action: 'position-create', title, parentId: parent.id });
    return { text: `Создать должность «${title}»`, effect: `Подчиняется — ${parent.title}`,
      completed: `Создана должность «${title}». Подчиняется — ${parent.title}.` };
  }
  if (step.kind === 'member_position') {
    const person = findRoomMember(room, step.memberId);
    if (!person) fail(404, 'Сотрудник из плана не найден.');
    const position = step.positionId === null ? null : resolvePosition(room, step.positionId);
    const from = room.positions.find(({ id }) => id === memberPosition(room, person))?.title ?? 'Без должности';
    const to = position?.title ?? 'Без должности';
    apply({ action: 'member-position', id: person.id, positionId: position?.id ?? null });
    return { text: `Изменить должность сотрудника «${person.name}»`, effect: `${from} → ${to}`,
      completed: `Должность сотрудника «${person.name}» — ${to}.` };
  }
  const position = resolvePosition(room, step.positionId);
  const parent = room.positions.find(({ id }) => id === position.parentId);
  const name = position.title;
  if (step.kind === 'position_update') {
    const nextParent = step.parent === null ? parent : resolvePosition(room, step.parent);
    const title = step.title === null ? name : clean(step.title, 48);
    apply({ action: 'position-update', id: position.id, title, parentId: nextParent?.id });
    const rename = title !== name ? `Название — ${name} → ${title}. ` : '';
    return { text: `Изменить должность «${name}»`, effect: `${rename}Подчиняется — ${nextParent?.title ?? 'Без руководителя'}`,
      completed: `Должность «${title}» обновлена. Подчиняется — ${nextParent?.title ?? 'Без руководителя'}.` };
  }

  const children = room.positions.filter(({ parentId }) => parentId === position.id);
  const members = [...room.members.values()].filter((person) => memberPosition(room, person) === position.id);
  apply({ action: 'position-delete', id: position.id });
  const effects = [];
  if (children.length) effects.push(`Подчинённые должности (${children.length}) перейдут к «${parent?.title}»`);
  if (members.length) effects.push(`Сотрудников без должности — ${members.length}`);
  return { text: `Удалить должность «${name}»`, effect: effects.join('. '), completed: `Удалена должность «${name}».` };
}

function deadlineFromRequest(value, requestedAt) {
  if (value == null) return null;
  if (Number.isSafeInteger(value) && value > 0) return requestedAt + value * 60_000;
  const iso = typeof value === 'string' && /^(\d{4})-(0[1-9]|1[0-2])-([0-2]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.exec(value);
  if (iso && Number(iso[3]) >= 1 && Number(iso[3]) <= new Date(Date.UTC(Number(iso[1]), Number(iso[2]), 0)).getUTCDate()) {
    return Date.parse(value);
  }
  fail(400, 'Укажи срок как дату и время либо длительность от момента запроса.');
}

export function prepareAgentChanges(room, member, steps, now, requestedAt = now) {
  // Stage edits on detached records. Persist or discard the batch as a whole.
  const changesOrganization = steps.some(isAgentOrganizationChange);
  if (changesOrganization && room.managerId !== member.id) fail(403, 'Должности может менять только начальник отдела.');
  const draft = { ...room, tasks: [...room.tasks] };
  if (changesOrganization) {
    draft.positions = room.positions.map((position) => ({ ...position }));
    draft.members = new Map([...room.members].map(([key, person]) => [key, { ...person }]));
  }
  const apply = (data) => applyOfficeChange(draft, member, data, now);
  const outcomes = steps.map((step) => {
    if (isAgentOrganizationChange(step)) return applyOrganizationStep(draft, step, apply);
    if (step.kind === 'task_add') {
      const { task } = apply({ action: 'task-add', title: step.title, brief: step.brief,
        ownerId: step.ownerId, timerLimitMinutes: step.timerLimitMinutes, deadlineAt: deadlineFromRequest(step.deadline, requestedAt) });
      const assignment = task.owner ? `Исполнитель — ${task.owner}` : 'Без исполнителя';
      const timer = task.timer ? `. Лимит таймера — ${step.timerLimitMinutes} мин` : '';
      const deadlineText = task.deadline ? `. Срок — ${formatTaskDeadline(task.deadline.at)} (Астрахань)` : '';
      return { text: `Создать задачу «${task.title}»`, detail: task.brief, effect: assignment + timer + deadlineText,
        completed: `Создана задача «${task.title}». ${assignment}${timer}${deadlineText}.` };
    }
    const index = draft.tasks.findIndex(({ id }) => id === step.taskId);
    const original = draft.tasks[index];
    if (!original) fail(404, 'Задача из плана не найдена.');
    draft.tasks[index] = { ...original, ...(original.apiJob && { apiJob: { ...original.apiJob } }) };
    switch (step.kind) {
      case 'task_assign': {
        const { task } = apply({ action: 'task-assign', id: step.taskId, ownerId: step.ownerId });
        const assignment = task.owner ? `Исполнитель — ${task.owner}.` : 'Задача без исполнителя.';
        const completed = original.ownerId === task.ownerId ? `Назначение задачи «${task.title}» уже актуально. ${assignment}`
          : task.owner ? `Назначена задача «${task.title}». ${assignment}` : `Исполнитель снят с задачи «${task.title}».`;
        return { text: `Назначить задачу «${task.title}»`, effect: `${original.owner ?? 'Без исполнителя'} → ${task.owner ?? 'Без исполнителя'}`, completed };
      }
      case 'task_set_limit': {
        const { task } = apply({ action: 'task-timer', id: step.taskId, operation: 'set-limit', minutes: step.timerLimitMinutes });
        const target = `${step.timerLimitMinutes} мин`;
        const previous = original.timer?.limitMs ? `${original.timer.limitMs / 60_000} мин` : 'Без лимита';
        const running = Number.isFinite(task.timer.startedAt) ? '. Отсчёт уже идёт' : '';
        return { text: `Установить лимит для задачи «${task.title}»`, effect: `${previous} → ${target}${running}`,
          completed: `Лимит таймера задачи «${task.title}» — ${target}.` };
      }
      case 'task_set_deadline': {
        const { task } = apply({ action: 'task-deadline', id: step.taskId, deadlineAt: deadlineFromRequest(step.deadline, requestedAt) });
        const target = formatTaskDeadline(task.deadline.at);
        const previous = original.deadline ? `${formatTaskDeadline(original.deadline.at)} → ` : '';
        return { text: `Установить срок для задачи «${task.title}»`, effect: `${previous}${target} (Астрахань)`,
          completed: `Срок задачи «${task.title}» — ${target} (Астрахань).` };
      }
      default:
        return fail(400, 'Это действие недоступно агенту.');
    }
  });
  return { preview: outcomes.map(({ completed, ...item }) => item), completed: outcomes.map(({ completed }) => completed),
    tasks: draft.tasks, ...(changesOrganization && { positions: draft.positions, members: draft.members }) };
}

export function proposeAgentChanges(room, member, job, steps, now) {
  if (!steps.length) return undefined;
  const requestedAt = job.queuedAt ?? now;
  const { preview } = prepareAgentChanges(room, member, steps, now, requestedAt);
  const organization = steps.some(isAgentOrganizationChange) ? { organizationRevision: organizationRevision(room) } : {};
  return { id: job.id, status: 'pending', expiresAt: now + reviewTime, requestedAt, steps, preview, ...organization };
}

export function resolveAgentProposal(room, task, member, id, action, now) {
  const turn = task.agentChat?.find(({ requesterId, proposal }) => requesterId === member.id && proposal?.id === id);
  if (!turn) fail(404, 'Предложение не найдено.');
  if (turn.proposal.status !== 'pending') {
    if (action === 'agent-confirm' && turn.proposal.status !== 'applied') fail(409, 'Предложение уже закрыто.');
    return {};
  }
  if (action === 'agent-confirm' && (!Array.isArray(turn.proposal.steps) || turn.proposal.expiresAt <= now)) {
    fail(409, 'Предпросмотр устарел. Попроси агента обновить план.');
  }
  if (action === 'agent-confirm' && turn.proposal.steps.some(isAgentOrganizationChange) &&
      turn.proposal.organizationRevision !== organizationRevision(room)) {
    fail(409, 'Предпросмотр должностей устарел. Попроси агента обновить план.');
  }
  const changes = action === 'agent-confirm' ? prepareAgentChanges(room, member, turn.proposal.steps, now, turn.proposal.requestedAt) : null;
  if (changes && JSON.stringify(changes.preview) !== JSON.stringify(turn.proposal.preview)) {
    fail(409, 'Доска или команда изменились. Попроси агента обновить план.');
  }
  const { tasks } = changes ?? room;
  const status = changes ? 'applied' : 'discarded';
  const completion = changes ? { completion: { at: now, lines: changes.completed } } : {};
  return {
    ...(changes?.positions && { positions: changes.positions, members: changes.members }),
    tasks: tasks.map((item) => item.id === task.id ? { ...item, agentChat: item.agentChat.map((entry) =>
      entry.id === turn.id ? { ...entry, proposal: { ...entry.proposal, status }, ...completion } : entry) } : item),
  };
}

const reportText = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim().replace(/[\\`*_{}\[\]<>|]/gu, '\\$&');

export function makeBoardReport(board) {
  const states = { todo: 'К выполнению', doing: 'В работе', done: 'Готово' };
  const lines = ['# Отчёт по задачам SHIFT HQ', '', `Срез — ${board.checkedAt}`,
    board.scope === 'room' ? 'Область — вся комната' : 'Область — задачи, доступные отправителю', ''];
  for (const [status, label] of Object.entries(states)) {
    lines.push(`## ${label} · ${board.counts[status]}`, '');
    const tasks = board.tasks.filter((task) => task.status === status);
    for (const { title, assignee } of tasks) lines.push(`- ${reportText(title)} — ${reportText(assignee ?? 'без исполнителя')}`);
    if (!tasks.length) lines.push('Нет задач.');
    lines.push('');
  }
  return { filename: `shift-hq-otchet-${board.checkedAt.slice(0, 10)}.md`, text: lines.join('\n') };
}

export function prepareAgentReply(room, task, job, reply, now) {
  const member = findRoomMember(room, job.requestedById);
  if (!mayUseTask(room, member, task)) fail(403, 'У отправителя больше нет доступа к задаче.');
  const report = reply.report ? makeBoardReport(projectAgentBoard(room, member, task, now)) : undefined;
  try {
    return { text: reply.text, report, proposal: proposeAgentChanges(room, member, job, reply.changes, now) };
  } catch (error) {
    if (!error.status) throw error;
    return { text: error.message, report };
  }
}

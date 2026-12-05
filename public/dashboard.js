import { avatarIndex, labels, spriteGrid, taskStates } from './world.js';
import { formatTaskDeadline, taskReachedDeadline } from './tasks.js?v=2';
import { headPosition } from './org.js';

const rendered = new WeakMap();

function timerState(task, now) {
  if (task.status === 'done') return '';
  if (taskReachedDeadline(task, now)) return task.deadline ? 'Срок истёк' : 'Лимит истёк';
  if (task.deadline) return `До ${formatTaskDeadline(task.deadline.at)}`;
  return Number.isFinite(task.timer?.startedAt) ? 'Таймер идёт' : '';
}

function node(tag, className = '', ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

function metric(id, title, value) {
  const valueElement = node('dd', '', value);
  valueElement.dataset.metric = id;
  return node('div', 'ledger-metric', node('dt', '', title), valueElement);
}

function taskBreakdown(tasks) {
  const totals = new Map(taskStates.map((key) => [key, tasks.filter(({ status }) => status === key).length]));
  const strip = node('div', 'ledger-task-strip');
  strip.setAttribute('aria-hidden', 'true');
  const legend = node('ul', 'ledger-task-legend');
  for (const [status, count] of totals) {
    if (count) {
      const segment = node('span', 'ledger-task-segment');
      segment.dataset.state = status;
      segment.style.flexGrow = String(count);
      strip.append(segment);
    }
    const item = node('li', '', labels[status], node('b', '', String(count)));
    item.dataset.state = status;
    legend.append(item);
  }
  return node('div', 'ledger-breakdown', strip, legend);
}

function taskLink(id, title) {
  const link = node('a', 'ledger-task-link', title);
  const url = new URL(location.href);
  url.searchParams.set('view', 'board');
  url.searchParams.set('task', id);
  url.searchParams.delete('dispatch');
  link.href = url.pathname + url.search + url.hash;
  link.dataset.ledgerTask = id;
  return link;
}

function positionControls(person, positions) {
  const select = node('select', '');
  select.dataset.memberPosition = person.id;
  select.setAttribute('aria-label', `Должность: ${person.name}`);
  const options = [{ id: '', title: 'Без должности' }, ...positions.filter(({ id }) => id !== headPosition)];
  for (const { id, title } of options) {
    const option = node('option', '', title);
    option.value = id;
    select.append(option);
  }
  select.value = person.positionId ?? '';
  const remove = node('button', 'text-button ledger-remove', 'Убрать из команды');
  remove.type = 'button';
  remove.dataset.memberRemove = person.id;
  remove.setAttribute('aria-label', `Убрать из команды: ${person.name}`);
  return node('div', 'ledger-employee-controls', select, remove);
}

function memberList(people, tasks, demo, timers, playerId, positions, editable) {
  const owners = new Map();
  for (const person of people) owners.set(person.id, { ...person, present: person.online !== false, tasks: [] });
  for (const task of tasks) {
    if (task.status === 'done' || !task.ownerId) continue;
    owners.get(task.ownerId)?.tasks.push(task);
  }

  const members = [...owners.values()];
  const rows = members.filter(({ tasks }) => tasks.length);
  rows.push(...members.filter(({ tasks }) => !tasks.length));
  if (!rows.length) return node('p', 'ledger-empty', 'Сейчас в комнате никого нет.');

  const items = rows.map((person) => {
    let detail;
    if (person.present) {
      detail = [demo ? 'На этаже' : 'Онлайн'];
      if (person.chair) detail.push('за столом');
      if (person.cup) detail.push('с кофе');
    } else {
      detail = person.id ? ['Вне этажа'] : [];
    }
    const active = person.tasks.length
      ? node('ul', 'ledger-person-tasks', ...person.tasks.map((task) => {
          const item = node('li', '',
            taskLink(task.id, task.title),
            node('small', 'ledger-task-state', [labels[task.status] ?? task.status, timers.get(task.id)].filter(Boolean).join(' · ')));
          item.dataset.state = task.status;
          return item;
        }))
      : node('p', 'ledger-empty', 'Открытых задач нет');
    const face = node('span', 'ledger-avatar');
    face.setAttribute('aria-hidden', 'true');
    if (person.id) face.style.setProperty('--portrait-y', `${-avatarIndex(person.avatar) * spriteGrid.height}px`);
    const role = positions.find(({ id }) => id === person.positionId)?.title ?? (demo ? '' : 'Без должности');
    const item = node('li', 'ledger-member',
      node('div', '',
        node('div', 'ledger-person', face,
          node('div', '', node('strong', '', person.name + (person.id === playerId ? ' · вы' : '')),
            node('small', '', [role, ...detail].filter(Boolean).join(' · ')))),
        editable && person.id !== playerId ? positionControls(person, positions) : ''),
      active);
    if (!person.present) item.dataset.absent = 'true';
    if (!person.tasks.length) item.dataset.empty = 'true';
    return item;
  });
  return node('ul', 'ledger-people', ...items);
}

export function renderDashboard(root, { tasks = [], people = [], positions = [], editable, demo = false, playerId, now = Date.now() }) {
  const timers = new Map(tasks.map((task) => [task.id, timerState(task, now)]));
  const running = [...timers.values()].filter((status) => status === 'Таймер идёт').length;
  const expired = [...timers.values()].filter((status) => status === 'Лимит истёк').length;
  // Coordinates and other animation updates must not replace the register every poll.
  const signature = JSON.stringify([
    demo, playerId, editable, positions,
    tasks.map(({ id, title, status, ownerId }) => [id, title, status, ownerId, timers.get(id)]),
    people.map(({ id, name, avatar, chair, cup, online, positionId }) => [id, name, avatar, chair, cup, online, positionId]),
  ]);
  if (rendered.get(root) === signature) return;
  rendered.set(root, signature);

  const completed = tasks.filter(({ status }) => status === 'done').length;

  const metrics = node('dl', 'ledger-metrics',
    metric('online', 'Сотрудников на этаже', String(people.filter(({ online }) => online).length)),
    metric('completed', 'Задач готово', `${completed} из ${tasks.length}`),
    metric('staff', 'Сотрудников в комнате', String(people.length)));

  const active = document.activeElement;
  const focused = root.contains(active) && active.dataset;
  root.replaceChildren(node('article', 'team-ledger',
    metrics, node('section', 'ledger-work',
        node('div', 'ledger-section-head', node('h3', '', 'Люди и задачи'),
          node('span', 'ledger-clock-summary', `Таймеров идёт: ${running} · Истекло: ${expired}`)),
        taskBreakdown(tasks),
        memberList(people, tasks, demo, timers, playerId, positions, editable))));
  if (focused?.ledgerTask) [...root.querySelectorAll('[data-ledger-task]')].find(({ dataset }) =>
    dataset.ledgerTask === focused.ledgerTask)?.focus({ preventScroll: true });
  if (focused?.memberPosition) [...root.querySelectorAll('[data-member-position]')].find(({ dataset }) =>
    dataset.memberPosition === focused.memberPosition)?.focus({ preventScroll: true });
}

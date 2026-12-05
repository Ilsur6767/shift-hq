import { createRenderer } from './art.js';
import { world, spriteGrid, zones, avatars, cast, avatarIndex, demoPeople, chairs, coffee, agentActors,
  position, clearWalkingSegment, walkingRoute } from './world.js';
import { renderDashboard } from './dashboard.js?v=2';
import { createReportSettings } from './report-settings.js';
import { createOrgEditor } from './org-editor.js';
import { newPositions } from './org.js';
import { renderBoard } from './board.js?v=4';
import { hostedAgentStatus, renderApiDesk } from './api-desk.js?v=3';
import { applyTaskAction, isTaskAction, taskReachedDeadline } from './tasks.js?v=2';
import { demoStorageKey, readTrainingOffice } from './demo.js';

const byId = (id) => document.getElementById(id);
const scene = byId('scene');
scene.width = world.width;
scene.height = world.height;
const draw = createRenderer(scene);
const content = byId('station-content');
const workbench = byId('office-console');
const dialog = byId('dialog');
dialog.addEventListener('close', () => {
  // A prior close event can arrive after a new dialog is already open.
  if (!dialog.open) byId('dialog-content').replaceChildren();
});
const player = { ...world.spawn, id: 'you', color: avatars[0], direction: 0, gait: 0, chair: null, cup: false };
const keys = new Set();
const walkCycle = [1, 2, 3, 2];
const movement = { w: [0, -1], a: [-1, 0], s: [0, 1], d: [1, 0], arrowup: [0, -1], arrowleft: [-1, 0], arrowdown: [0, 1], arrowright: [1, 0] };
const inputCode = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', KeyE: 'e' };
const keyName = (event) => inputCode[event.code] ?? event.key.toLowerCase();
const pins = [...document.querySelectorAll('[data-zone]')];
const mapWindow = byId('map-window');
const zoom = byId('zoom-map');
const viewButtons = [...document.querySelectorAll('[data-office-view]')];
const dashboard = byId('office-dashboard');
const dashboardLedger = byId('dashboard-ledger');
const dashboardPeople = byId('dashboard-people');
const dashboardOrg = byId('dashboard-org');
const dashboardReport = byId('dashboard-report');
const reportTab = dashboard.querySelector('[data-team-tab="report"]');
const updateTelegramReport = createReportSettings(dashboardReport, (roomId, payload) => {
  if (session?.id !== roomId) throw new Error('Комната сменилась. Открой настройки снова.');
  return post(`/api/rooms/${roomId}/telegram`, payload, session.token);
});
const trainingPositions = newPositions();
const updateOrganization = createOrgEditor(dashboardOrg, (action, data) => act(action, data, { boardAction: true }));
const board = byId('office-board');
const apiDesk = byId('office-agents');
const timerAlert = byId('timer-alert');
const deskTask = byId('desk-task');
const stationJump = byId('station-jump');
const guide = byId('office-guide');
const guideToggle = byId('guide-toggle');
const guideNext = byId('guide-next');
const guideKey = 'shift-office-guide';
const ownerRoomKey = 'shift-own-room';
const publicOffice = document.documentElement.hasAttribute('data-public-office');
const floorButtonsTip = 'Открой нужный раздел кнопкой «Доска задач», «Команда» или «Пульт агента» прямо на карте.';
const guideSteps = {
  floor: { step: 1, title: 'Первый обход', next: 'board', action: 'К задачам',
    tip: `На этаже можно ходить стрелками или WASD. ${floorButtonsTip}` },
  board: { step: 2, title: 'С чего начать', next: 'dashboard', action: 'К команде',
    tip: 'Выбери задачу. В карточке можно прочитать описание, взять задачу себе или отметить её готовой.' },
  dashboard: { step: 3, title: 'Кто чем занят', next: 'agents', action: 'К агентам',
    tip: 'Чтобы добавить коллегу, нажми «Пригласить сотрудника» вверху и отправь ему ссылку. После входа начальник отдела сможет назначить ему должность во вкладке «Сотрудники».' },
  agents: { step: 4, title: 'Задача для агента', action: 'Понятно',
    tip: 'Здесь подключают Claude или OpenAI. Отправка и ответы находятся в карточке задачи.' },
};
let active = 'team';
let journalTrigger;
let focusedPerson;
let focusedAgent;
let rosterSignature = '';
let workingOwners = new Set();
let drawnAgents = [];
let currentView = 'floor';
let route = [];
let onArrival = null;
let chairPending = false;
let connectionLost = false;
let session = null;
let shared = null;
let polling = false;
let busy = false;
let name = localValue('shift-name') || 'Гость';
let rootReport = '';
player.avatar = avatarIndex(Number(localValue('shift-avatar')));
const demo = readTrainingOffice();

function localValue(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch { /* The office remains usable without local storage. */ }
}

function tabValue(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) return sessionStorage.removeItem(key);
    sessionStorage.setItem(key, value);
  } catch { /* Rooms can still be joined if storage is unavailable. */ }
}

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function say(message, error = false) {
  const status = byId('status');
  status.dataset.error = error;
  status.textContent = message;
}

const furnitureButtons = new Map();
for (const item of [...chairs, { ...coffee, id: 'coffee', label: 'Взять кофе' }]) {
  const button = element('button', { type: 'button', class: 'furniture-marker', 'data-furniture': item.id,
    'aria-label': item.label, title: item.label }, item.id === 'coffee' ? 'Кофе' : 'Сесть');
  const marker = item.marker ?? { x: item.x, y: item.y + 16 };
  button.style.left = `${100 * marker.x / world.width}%`;
  button.style.top = `${100 * marker.y / world.height}%`;
  button.addEventListener('click', () => item.id === 'coffee' ? toggleCoffee() : interactChair(item));
  byId('map').append(button);
  furnitureButtons.set(item.id, button);
}

function updateFurniture() {
  for (const item of chairs) {
    const button = furnitureButtons.get(item.id);
    const mine = player.chair === item.id;
    const occupant = presence().find(({ chair }) => chair === item.id);
    button.dataset.state = mine ? 'mine' : occupant ? 'occupied' : 'free';
    button.textContent = mine ? 'Встать' : occupant ? 'Занято' : item.kind === 'computer' ? 'ПК' : 'Сесть';
    button.setAttribute('aria-label', mine ? `Встать: ${item.label}` : item.label);
    button.title = occupant ? `Занято: ${occupant.name}` : item.label;
  }
  const button = furnitureButtons.get('coffee');
  button.dataset.state = player.cup ? 'mine' : 'free';
  button.textContent = player.cup ? 'Поставить' : 'Кофе';
  button.setAttribute('aria-label', player.cup ? 'Поставить чашку' : 'Взять кофе');
}

function presence() {
  return shared?.people.filter(({ id }) => id !== player.id) ?? demoPeople;
}

function personRows() {
  const people = [{ ...player, name: `${name} (ты)` }, ...presence()];
  return people.map((person) => {
    const doing = (shared ?? demo).tasks.filter(({ ownerId, status }) => ownerId === person.id && status === 'doing');
    const info = element('div', {}, element('span', {}, person.name));
    const seat = person.chair ? (chairs.find(({ id }) => id === person.chair)?.kind === 'computer' ? 'За компьютером' : 'За столом') : '';
    if (seat || !doing.length) info.append(element('small', {}, seat || 'Нет активной задачи'));
    for (const task of doing) {
      info.append(element('button', { type: 'button', class: 'work-link', 'data-open-task': task.id },
        task.title, Number.isFinite(task.timer?.startedAt) ? ' · Таймер идёт' : ''));
    }
    return element('li', { class: 'row person', 'data-direct-focus': person.id === focusedPerson }, face(person.avatar), info);
  });
}

function face(avatar = 0) {
  const portrait = element('span', { class: 'face', 'aria-hidden': 'true' });
  const row = avatarIndex(avatar) * spriteGrid.height;
  portrait.style.setProperty('--portrait-y', `${-row}px`);
  portrait.style.setProperty('--portrait-large-y', `${-row * 2 - 16}px`);
  return portrait;
}

function chooseCast() {
  return element('div', { class: 'cast', 'aria-label': 'Выбор облика' }, ...cast.map((title, avatar) => element('button', {
    type: 'button', 'data-avatar': avatar, title, 'aria-label': title, 'aria-pressed': avatar === player.avatar,
  }, face(avatar))));
}

function form(action, label, value, limit, button, placeholder = '') {
  const field = element('input', { id: 'station-field', name: 'value', maxlength: limit, required: '', placeholder, value });
  return element('form', { class: 'form', 'data-action': action },
    element('label', { for: 'station-field' }, label),
    element('div', { class: 'form-line' }, field, element('button', { type: 'submit', class: 'button' }, button)));
}

function agentDesk(state) {
  const agents = state.agents ?? [];
  const statuses = agents.length
    ? element('ul', { class: 'rows' }, ...agents.map((agent) => element('li',
      { class: 'row', 'data-direct-focus': focusedAgent === agent.id }, agent.name, hostedAgentStatus(agent))))
    : element('p', { class: 'muted' }, 'Подключённых агентов пока нет.');
  return element('div', {}, statuses,
    element('div', { class: 'agent-actions' },
      element('button', { class: 'button', type: 'button', 'data-open-board': '' }, 'К доске задач'),
      element('button', { class: 'button', type: 'button', 'data-open-api-history': '' }, 'История агентов')));
}

function setReport(state) {
  const report = JSON.stringify({
    room: session.id, people: state.people.length, done: state.tasks.filter(({ status }) => status === 'done').length,
    tasks: state.tasks.length,
    timers: state.tasks.filter(({ timer }) => Number.isFinite(timer?.startedAt)).length,
  });
  if (rootReport !== report) tabValue('shift-last-report', rootReport = report);
}

// Keep the interactive panel mounted through position updates.
function renderPanel() {
  const state = shared ?? demo;
  const zone = zones.find(({ id }) => id === active);
  const hint = {
    team: session ? 'Кто на этаже и над чем сейчас работает.' : 'Сотрудники здесь — персонажи тренировочной смены.',
    agent: 'Настрой подключения в API-пульте. Задания передаются из карточек на доске.',
  };
  byId('station-label').textContent = { team: 'Присутствие', agent: 'Работа агентов' }[active];
  workbench.dataset.station = active;
  const team = active === 'team';
  stationJump.textContent = team ? 'Открыть сводку' : 'Открыть API-пульт';
  stationJump.setAttribute('aria-controls', team ? 'office-dashboard' : 'office-agents');
  byId('station-title').textContent = zone.label;
  byId('station-hint').textContent = hint[active];
  byId('progress').textContent = `${state.tasks.filter(({ status }) => status === 'done').length}/${state.tasks.length} готово`;
  for (const pin of pins) pin.setAttribute('aria-pressed', !workbench.hidden && pin.dataset.zone === active);

  if (team) {
    content.replaceChildren(element('h3', {}, 'На этаже'), element('ul', { id: 'roster', class: 'rows' }, ...personRows()),
      element('h3', {}, 'Выбрать облик'), chooseCast(), form('rename', 'Твоё имя', name, 24, 'Сохранить'));
    rosterSignature = '';
  } else {
    content.replaceChildren(agentDesk(state));
  }
}

function updatePresence() {
  byId('presence').textContent = session ? `Онлайн: ${presence().length + 1}` : `${demoPeople.length} NPC · 1 игрок`;
  updateWorkMarkers();
  const roster = byId('roster');
  if (roster) {
    const people = [{ ...player, name }, ...presence()].map(({ id, name, chair, avatar }) => [id, name, chair, avatar]);
    const tasks = (shared ?? demo).tasks.map(({ id, title, status, ownerId, timer }) => [id, title, status, ownerId, timer?.startedAt]);
    const signature = JSON.stringify([people, tasks, focusedPerson]);
    if (signature !== rosterSignature) {
      const focusedLink = roster.contains(document.activeElement) && document.activeElement?.dataset.openTask;
      roster.replaceChildren(...personRows());
      rosterSignature = signature;
      if (focusedLink) [...roster.querySelectorAll('[data-open-task]')].find((item) => item.dataset.openTask === focusedLink)?.focus({ preventScroll: true });
    }
  }
  updateFurniture();
  updateDashboard();
  updateBoard();
  updateApiDesk();
}

function updateWorkMarkers() {
  const tasks = (shared ?? demo).tasks;
  workingOwners = new Set(tasks.filter(({ status, ownerId, timer }) =>
    status === 'doing' && ownerId && Number.isFinite(timer?.startedAt)).map(({ ownerId }) => ownerId));
  const now = shared?.now ?? Date.now();
  const overdue = tasks.filter((task) => task.status !== 'done' &&
    (task.deadline || Number.isFinite(task.timer?.startedAt)) && taskReachedDeadline(task, now));
  timerAlert.hidden = overdue.length === 0;
  if (overdue.length) {
    timerAlert.textContent = overdue.length === 1 ? (overdue[0].deadline ? 'Срок истёк' : 'Истёк таймер') : `Просрочено задач: ${overdue.length}`;
    timerAlert.dataset.target = overdue[0].id;
  }
  const place = chairs.find(({ id }) => id === player.chair);
  deskTask.hidden = place?.kind !== 'computer';
  if (!deskTask.hidden) {
    const mine = tasks.filter(({ ownerId, status }) => ownerId === player.id && status !== 'done');
    const target = mine.find(({ timer }) => Number.isFinite(timer?.startedAt)) ?? mine.find(({ status }) => status === 'doing') ?? mine[0];
    deskTask.textContent = target ? 'К моей задаче' : 'Задачи за ПК';
    deskTask.dataset.target = target?.id ?? '';
  }
}

function currentRole() {
  return session ? shared?.team.find(({ id }) => id === player.id)?.role ?? 'employee' : 'manager';
}

function updateDashboard() {
  if (currentView !== 'dashboard') return;
  const state = shared ?? demo;
  const present = new Map((shared?.people ?? []).map((person) => [person.id, person]));
  const people = shared?.team.map((person) => ({ ...person, ...present.get(person.id) }))
    ?? [{ ...player, name, online: true }];
  const positions = shared?.positions ?? trainingPositions;
  const editable = Boolean(session && currentRole() === 'manager');
  reportTab.hidden = !editable;
  if (!editable && !dashboardReport.hidden) {
    dashboardReport.hidden = true;
    dashboardPeople.hidden = false;
    reportTab.setAttribute('aria-pressed', 'false');
    dashboard.querySelector('[data-team-tab="people"]').setAttribute('aria-pressed', 'true');
  }
  updateTelegramReport(editable ? session.id : null);
  renderDashboard(dashboardLedger, { tasks: state.tasks, people, positions, editable,
    demo: !session, playerId: player.id, now: shared?.now ?? Date.now() });
  updateOrganization({ positions, people, editable, demo: !session });
  byId('team-name').textContent = name;
  const self = people.find(({ id }) => id === player.id);
  byId('team-role').textContent = session ? positions.find(({ id }) => id === self?.positionId)?.title ?? 'Без должности' : 'Тренировочная смена';
  const nameInput = byId('dashboard-name').elements.name;
  if (document.activeElement !== nameInput && nameInput.value !== name) nameInput.value = name;
  const portrait = byId('team-avatar');
  if (portrait.dataset.avatar !== String(player.avatar)) {
    portrait.replaceChildren(face(player.avatar));
    portrait.dataset.avatar = player.avatar;
  }
  const castPicker = byId('dashboard-cast');
  if (!castPicker.firstChild) castPicker.append(chooseCast());
  for (const button of castPicker.querySelectorAll('[data-avatar]')) {
    button.setAttribute('aria-pressed', Number(button.dataset.avatar) === player.avatar);
  }
}

function updateApiDesk() {
  if (currentView !== 'agents') return;
  renderApiDesk(apiDesk, {
    roomId: session?.id, memberId: player.id, isManager: currentRole() === 'manager',
    agents: shared?.agents ?? [], tasks: (shared ?? demo).tasks, runs: shared?.runs ?? [], modelProviders: shared?.modelProviders,
    modelKeySaved: shared?.modelKeySaved, modelKeyStorage: shared?.modelKeyStorage,
  }, {
    act: (action, data) => act(action, data, { boardAction: true }),
    key: async (data) => {
      const target = session;
      if (!target) return false;
      const state = await post(`/api/rooms/${target.id}/model-keys`, data, target.token);
      if (session !== target) return false;
      applyShared(state);
      return true;
    },
    createRoom: () => createSharedRoom(false), openTask,
  });
}

function updateBoard(openLinkedTask = false) {
  if (currentView !== 'board') return;
  const people = shared?.team ?? [{ ...player, name, online: true }];
  const invited = new URLSearchParams(location.hash.slice(1)).get('room');
  renderBoard(board, { tasks: (shared ?? demo).tasks, people, playerId: player.id,
    agents: shared?.agents ?? [], runs: shared?.runs ?? [], positions: shared?.positions ?? trainingPositions, role: currentRole(),
    now: shared?.now ?? Date.now(), demo: !session, openLinkedTask,
    joining: /^[\w-]{24}$/.test(invited ?? '') && invited !== session?.id },
  (action, data) => act(action, data, { boardAction: true }));
}

// The tour follows the current view and never blocks the floor or a direct task link.
function showGuide() {
  guideToggle.setAttribute('aria-expanded', String(!guide.hidden));
  if (guide.hidden) return;
  const { step, title, action, tip } = guideSteps[currentView];
  const touchFloor = currentView === 'floor' && matchMedia('(pointer: coarse)').matches;
  byId('guide-step').textContent = `${step} из 4`;
  byId('guide-title').textContent = title;
  byId('guide-tip').textContent = touchFloor ? `Коснись пола, чтобы пройти туда. ${floorButtonsTip}` : tip;
  guideNext.textContent = action;
}

function finishGuide() {
  localValue(guideKey, 'seen');
  guide.hidden = true;
  showGuide();
  guideToggle.focus({ preventScroll: true });
}

guideToggle.addEventListener('click', () => {
  if (!guide.hidden) return finishGuide();
  guide.hidden = false;
  showGuide();
  byId('guide-title').focus();
});
byId('guide-skip').addEventListener('click', finishGuide);
guideNext.addEventListener('click', () => {
  const { next } = guideSteps[currentView];
  if (!next) return finishGuide();
  showView(next, true);
  byId('guide-title').focus();
});
stationJump.addEventListener('click', () => showView(active === 'team' ? 'dashboard' : 'agents', true));

function showView(view, fromControl = false, focusTask = false) {
  if (!Object.hasOwn(guideSteps, view)) view = 'floor';
  const openLinkedTask = view === 'board' && (focusTask || currentView !== 'board');
  if (fromControl && view !== currentView) {
    const url = new URL(location.href);
    if (view === 'floor') url.searchParams.delete('view');
    else url.searchParams.set('view', view);
    if (view !== 'board') url.searchParams.delete('task');
    if (view !== 'agents') url.searchParams.delete('dispatch');
    if (url.href !== location.href) history.pushState(null, '', url.pathname + url.search + url.hash);
  }
  currentView = view;
  if (view !== 'board') board.querySelector('.board-delete-dialog[open]')?.close();
  dashboard.hidden = view !== 'dashboard';
  board.hidden = view !== 'board';
  apiDesk.hidden = view !== 'agents';
  byId('office-floor').hidden = view !== 'floor';
  for (const button of viewButtons) button.setAttribute('aria-pressed', button.dataset.officeView === view);
  showGuide();
  if (view !== 'floor') {
    keys.clear();
    stopWalking();
  }
  updateDashboard();
  updateBoard(openLinkedTask);
  updateApiDesk();
  syncFloorAnimation();
  if (fromControl && view !== 'floor') {
    const surface = { board, agents: apiDesk, dashboard }[view];
    const title = (focusTask && surface.querySelector('[data-board-detail-title]')) || surface.querySelector('h1, h2');
    title?.setAttribute('tabindex', '-1');
    title?.focus({ preventScroll: true });
    if (surface.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }
}

function openTask(id) {
  const url = new URL(location.href);
  url.searchParams.set('view', 'board');
  url.searchParams.set('task', id);
  url.searchParams.delete('dispatch');
  history.pushState(null, '', url.pathname + url.search + url.hash);
  showView('board', true, true);
}
function openApiDesk(history = false) {
  showView('agents', true);
  apiDesk.querySelector(`[data-api-tab="${history ? 'history' : 'settings'}"]`)?.click();
}
timerAlert.addEventListener('click', () => openTask(timerAlert.dataset.target));
deskTask.addEventListener('click', () => {
  if (deskTask.dataset.target) openTask(deskTask.dataset.target);
  else showView('board', true);
});

dashboard.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-team-tab]');
  if (tab) {
    dashboardPeople.hidden = tab.dataset.teamTab !== 'people';
    dashboardOrg.hidden = tab.dataset.teamTab !== 'org';
    dashboardReport.hidden = tab.dataset.teamTab !== 'report';
    for (const control of dashboard.querySelectorAll('[data-team-tab]')) control.setAttribute('aria-pressed', String(control === tab));
    updateDashboard();
    return;
  }
  const removal = event.target.closest('[data-member-remove]');
  if (removal) {
    const member = shared?.team.find(({ id }) => id === removal.dataset.memberRemove);
    if (member) confirmEmployeeRemoval(member);
    return;
  }
  const avatar = event.target.closest('#dashboard-cast [data-avatar]');
  if (avatar) return void act('avatar', { avatar: Number(avatar.dataset.avatar) });
  const link = event.target.closest('[data-ledger-task]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openTask(link.dataset.ledgerTask);
});
dashboard.addEventListener('change', async (event) => {
  if (!event.target.matches('[data-member-position]')) return;
  const id = event.target.dataset.memberPosition;
  const status = byId('team-feedback');
  try {
    if (!await act('member-position', { id, positionId: event.target.value || null }, { boardAction: true })) throw new Error('Должность не изменена.');
    status.dataset.error = 'false';
    status.textContent = 'Должность сотрудника обновлена.';
  } catch (error) {
    const member = shared?.team.find((person) => person.id === id);
    if (event.target.isConnected) event.target.value = member?.positionId ?? '';
    status.dataset.error = 'true';
    status.textContent = error.message;
  }
});
board.addEventListener('click', (event) => {
  const link = event.target.closest('[data-board-agent-setup]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openApiDesk();
});

byId('dashboard-name').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = byId('team-feedback');
  const name = event.currentTarget.elements.name.value.trim().replace(/\s+/gu, ' ');
  try {
    if (!name) throw new Error('Введи имя.');
    if (!await act('rename', { name }, { boardAction: true })) throw new Error('Изменение не сохранено.');
    status.dataset.error = 'false';
    status.textContent = 'Имя твоего персонажа обновлено.';
  } catch (error) {
    status.dataset.error = 'true';
    status.textContent = error.message;
  }
});

function activate(zone, move = true, trigger) {
  if (zone.id === 'tasks') {
    showView('board', true);
    return;
  }
  const firstOpen = workbench.hidden;
  workbench.hidden = false;
  if (trigger) journalTrigger = trigger;
  if (move) void walkTo(zone.approach ?? { x: zone.x, y: zone.y + 13 });
  active = zone.id;
  renderPanel();
  if (firstOpen) byId('station-title').focus({ preventScroll: !matchMedia('(max-width: 760px)').matches });
}

function closeJournal() {
  workbench.hidden = true;
  for (const pin of pins) pin.setAttribute('aria-pressed', 'false');
  if (journalTrigger) journalTrigger.focus({ preventScroll: true });
}

function stopWalking() {
  route = [];
  onArrival = null;
}

async function setChair(seat) {
  if (chairPending) return false;
  chairPending = true;
  stopWalking();
  try {
    if (session) {
      const result = await sync('chair', { id: seat?.id ?? null });
      const participant = result?.people.find(({ id }) => id === player.id);
      if (!participant) return false;
      Object.assign(player, participant);
    } else if (seat) {
      Object.assign(player, { chair: seat.id, x: seat.x, y: seat.y, direction: seat.direction, gait: 0 });
    } else {
      const last = chairs.find(({ id }) => id === player.chair);
      if (last) Object.assign(player, last.approach);
      player.chair = null;
    }
    if (seat) keys.clear();
    say(seat ? `Ты сел ${seat.kind === 'computer' ? 'за компьютер' : 'за стол'}. Нажми E или начни движение, чтобы встать.` : 'Ты встал.');
    updatePresence();
    return true;
  } catch (error) {
    say(error.message, true);
    return false;
  } finally {
    chairPending = false;
  }
}

async function walkTo(point, arrive = null) {
  if (chairPending || (player.chair && !(await setChair(null)))) return;
  const next = walkingRoute(player, point);
  route = next;
  onArrival = next.length ? arrive : null;
}

function interactChair(seat) {
  if (player.chair === seat.id) return setChair(null);
  if (presence().some(({ chair }) => chair === seat.id)) return say('Кресло занято.', true);
  return walkTo(seat.approach, () => setChair(seat));
}

function toggleCoffee() {
  return walkTo(coffee.approach, () => {
    player.cup = !player.cup;
    say(player.cup ? 'Ты взял чашку кофе.' : 'Ты поставил чашку.');
    updateFurniture();
  });
}

async function post(path, payload, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(6000) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error ?? 'Сервер комнаты недоступен.'), {
      status: result ? response.status : 0, code: result?.code,
    });
  }
  return result;
}

function applyShared(state, force = false) {
  if (shared && (state.revision < shared.revision || state.now < shared.now)) return;
  if (state.presenceOnly) {
    if (!shared || state.revision !== shared.revision) return;
    const roster = new Map(shared.team.map((person) => [person.id, person]));
    const onFloor = new Set(state.people.map(({ id }) => id));
    const statuses = new Map(state.agents.map(({ id, reported, providerReady }) => [id, { reported, providerReady }]));
    const people = state.people.map((person) => ({ ...roster.get(person.id), ...person }));
    const team = shared.team.map((person) => ({ ...person, online: onFloor.has(person.id) }));
    const agents = shared.agents.map((agent) => ({ ...agent, ...statuses.get(agent.id) }));
    state = { ...shared, ...state, people, team, agents };
  }
  const previous = shared?.agents.map(({ reported }) => reported).join(',');
  const revision = shared?.revision;
  shared = state;
  if (session && state.team.some(({ id, role }) => id === player.id && role === 'manager')) {
    const key = `shift-manager-${session.id}`;
    if (localValue(key) !== session.token) localValue(key, session.token);
  }
  const changed = revision !== state.revision;
  if (force) {
    renderPanel();
  } else {
    if (!workbench.hidden && active === 'agent' && (changed || previous !== state.agents.map(({ reported }) => reported).join(','))) {
      const desk = agentDesk(state);
      if (!content.firstElementChild?.isEqualNode(desk)) content.replaceChildren(desk);
    }
    if (changed) byId('progress').textContent = `${state.tasks.filter(({ status }) => status === 'done').length}/${state.tasks.length} готово`;
  }
  updatePresence();
  setReport(state);
}

async function sync(action, payload = {}) {
  const target = session;
  const result = await post(`/api/rooms/${target.id}/sync`, { action, ...payload }, target.token);
  if (session === target) applyShared(result);
  return session === target ? result : null;
}

function roomProfile() {
  const preferred = localValue('shift-avatar');
  return { name, avatar: preferred === null ? undefined : Number(preferred) };
}

async function join(id, { newRoom = false, resumeOnly = false, login } = {}) {
  const memberKey = `shift-member-${id}`;
  const managerKey = `shift-manager-${id}`;
  const token = resumeOnly ? localValue(managerKey) : tabValue(memberKey) ?? localValue(managerKey);
  const result = login ?? await post(`/api/rooms/${id}/join`, { ...roomProfile(), resumeOnly }, token);
  if (newRoom) {
    const url = new URL(location.href);
    url.searchParams.delete('dispatch');
    url.hash = `room=${id}`;
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  if (session?.id !== id) shared = null;
  session = { id, token: result.token, lease: result.lease };
  tabValue(memberKey, result.token);
  // The room's manager can reopen the invitation in the same browser profile.
  if (result.state.team.some(({ id, role }) => id === result.player.id && role === 'manager')) {
    localValue(managerKey, result.token);
    if (newRoom) localValue(ownerRoomKey, id);
  }
  Object.assign(player, world.spawn, result.player);
  byId('office-link').href = `/office#room=${id}`;
  name = result.player.name;
  stopWalking();
  byId('office-mode').textContent = 'Общая смена';
  byId('invite').textContent = 'Пригласить';
  applyShared(result.state, true);
  say('Ты в комнате. Ссылка открывает этот же этаж.');
}

function disconnect() {
  if (!session?.lease) return;
  const { id, token, lease } = session;
  void fetch(`/api/rooms/${id}/sync`, {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'leave', lease }),
  }).catch(() => undefined);
}

function leave() {
  disconnect();
  session = null;
  shared = null;
  Object.assign(player, world.spawn, { id: 'you', color: avatars[0], chair: null, cup: false });
  stopWalking();
  rootReport = '';
  tabValue('shift-last-report', null);
  history.replaceState(null, '', location.pathname + location.search);
  byId('office-link').href = '/office';
  byId('office-mode').textContent = 'Тренировочная смена';
  byId('invite').textContent = 'Создать комнату';
  renderPanel();
  updatePresence();
  say('Тренировочная смена.');
}

async function poll() {
  if (!session || polling || busy || chairPending) return;
  polling = true;
  try {
    await sync('presence', { ...position(player.x, player.y), direction: player.direction,
      gait: player.gait, cup: player.cup, revision: shared?.revision });
    if (connectionLost) say('Связь с комнатой восстановлена.');
    connectionLost = false;
  } catch (error) {
    connectionLost = true;
    if ([401, 404].includes(error.status)) leave();
    say(error.message, true);
  } finally {
    polling = false;
  }
}

const feedback = {
  'position-create': 'Должность добавлена.',
  'position-update': 'Должность обновлена.',
  'position-delete': 'Должность удалена.',
  'member-position': 'Должность сотрудника обновлена.',
  'member-remove': 'Сотрудник убран из команды.',
  'task-add': 'Задача добавлена на доску.',
  'task-edit': 'Описание задачи сохранено.',
  'task-delete': 'Задача удалена.',
  'task-status': 'Статус задачи обновлён.',
  rename: 'Имя сохранено.',
  'agent-add-model': 'Облачная модель подключена.',
  'agent-config-model': 'Модель агента обновлена.',
  'agent-config-api': 'API-подключение обновлено.',
  'agent-send-task': 'Задача поставлена в очередь агента.',
  'agent-chat': 'Сообщение поставлено в очередь агента.',
  'agent-confirm': 'Изменения применены.',
  'agent-discard': 'Предложение отклонено.',
  'agent-cancel-task': 'Передача агенту отменена.',
  'task-claim': 'Участник задачи обновлён.',
  'task-assign': 'Исполнитель обновлён.',
  'task-timer': 'Таймер сохранён.',
  avatar: 'Облик выбран.',
};

async function act(action, data, { boardAction = false } = {}) {
  if (busy) return false;
  busy = true;
  const buttons = content.querySelectorAll('button:enabled, select:enabled');
  for (const button of buttons) button.disabled = true;
  try {
    let task;
    if (session) {
      const result = await sync(action, data);
      if (!result) return false;
      task = result.task;
    } else {
      if (isTaskAction(action)) {
        const actor = { ...player, name };
        task = applyTaskAction(demo, actor, { action, ...data }, {
          now: Date.now(), roster: [actor],
          createId: () => [...crypto.getRandomValues(new Uint32Array(2))].map((value) => value.toString(36)).join('-'),
        });
      } else if (action.startsWith('agent-')) {
        throw new Error('Подключения и задания агентов требуют общей комнаты.');
      }
      localValue(demoStorageKey, JSON.stringify(demo));
    }
    if (action === 'rename') {
      name = data.name;
      localValue('shift-name', name);
    }
    if (action === 'avatar') {
      player.avatar = data.avatar;
      localValue('shift-avatar', String(player.avatar));
    }
    if ((!session && !isTaskAction(action)) || action === 'rename' || action === 'avatar') renderPanel();
    updateWorkMarkers();
    updateDashboard();
    updateBoard();
    updateApiDesk();
    say(feedback[action] ?? '');
    return boardAction && task && ['task-add', 'agent-write-task'].includes(action) ? { task } : true;
  } catch (error) {
    say(error.message, true);
    if (boardAction) throw error;
    return false;
  } finally {
    for (const button of buttons) button.disabled = false;
    busy = false;
  }
}

content.addEventListener('submit', (event) => {
  event.preventDefault();
  const action = event.target.dataset.action;
  const fields = new FormData(event.target);
  const value = fields.get('value').trim().replace(/\s+/gu, ' ');
  if (!value) return say('Поле не может быть пустым.', true);
  if (action === 'rename') return act(action, { name: value });
});
content.addEventListener('click', (event) => {
  const action = event.target.closest('button');
  if (!action) return;
  if ('openApi' in action.dataset) return openApiDesk();
  if ('openApiHistory' in action.dataset) return openApiDesk(true);
  if ('openBoard' in action.dataset) return showView('board', true);
  const { avatar, openTask: taskId } = action.dataset;
  if (taskId) return openTask(taskId);
  if (avatar !== undefined) return act('avatar', { avatar: Number(avatar) });
});

function openDialog(title, ...body) {
  byId('dialog-title').textContent = title;
  byId('dialog-content').replaceChildren(...body);
  keys.clear();
  stopWalking();
  dialog.showModal();
}

function confirmEmployeeRemoval(member) {
  const confirm = element('button', { class: 'button', type: 'button' }, 'Убрать сотрудника');
  const status = element('p', { class: 'api-feedback', role: 'status' });
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    try {
      if (!await act('member-remove', { id: member.id }, { boardAction: true })) throw new Error('Сотрудник не удалён.');
      dialog.close();
    } catch (error) {
      status.dataset.error = 'true';
      status.textContent = error.message;
      confirm.disabled = false;
    }
  });
  openDialog(`Убрать ${member.name} из команды?`, element('p', {}, 'Задачи останутся на доске без этого исполнителя.'), confirm, status);
}

function showInvite() {
  const invitation = new URL('/office', location.origin);
  invitation.hash = `room=${session.id}`;
  const link = element('input', { class: 'share-link', readonly: '', value: invitation.href, 'aria-label': 'Ссылка на комнату' });
  const copy = element('button', { class: 'button', type: 'button' }, 'Скопировать ссылку');
  const exit = element('button', { class: 'button', type: 'button' }, 'Выйти из комнаты');
  copy.addEventListener('click', async () => {
    link.select();
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = 'Скопировано';
    } catch { copy.textContent = 'Ссылка выделена'; }
  });
  exit.addEventListener('click', async () => {
    if (player.chair) await setChair(null);
    dialog.close();
    leave();
  });
  openDialog('Пригласить в офис', element('p', {}, 'Нажми «Скопировать ссылку» и отправь её коллеге. Он войдёт в эту комнату как сотрудник.'), link,
    element('div', { class: 'form-line' }, copy, exit));
}

async function createSharedRoom(share) {
  if (session) {
    if (share) showInvite();
    return true;
  }
  const button = byId('invite');
  if (button.disabled) return false;
  button.disabled = true;
  byId('team-invite').disabled = true;
  try {
    const room = await post('/api/rooms', roomProfile());
    await join(room.id, { newRoom: true, login: room.token ? room : undefined });
    if (share) showInvite();
    return true;
  } catch (error) {
    say(error.message, true);
    return false;
  } finally {
    button.disabled = false;
    byId('team-invite').disabled = false;
  }
}
byId('invite').addEventListener('click', () => createSharedRoom(true));
byId('team-invite').addEventListener('click', () => createSharedRoom(true));

// Keyboard and touch share the same world coordinates.
const nearest = (items) => items.map((item) => {
  const point = item.approach ?? { x: item.x, y: item.y + 13 };
  return { item, distance: Math.hypot(point.x - player.x, point.y - player.y) };
}).filter(({ distance }) => distance < 20).sort((a, b) => a.distance - b.distance)[0]?.item;
for (const pin of pins) {
  const zone = zones.find(({ id }) => id === pin.dataset.zone);
  const marker = zone.pin ?? { x: zone.x, y: zone.y - 24 };
  pin.style.left = `${100 * marker.x / world.width}%`;
  pin.style.top = `${100 * marker.y / world.height}%`;
  pin.addEventListener('click', () => activate(zone, true, pin));
}
byId('close-console').addEventListener('click', closeJournal);
for (const button of viewButtons) button.addEventListener('click', () => showView(button.dataset.officeView, true));
window.addEventListener('popstate', () => showView(new URL(location.href).searchParams.get('view')));

function centerMap() {
  if (zoom.getAttribute('aria-pressed') !== 'true') return;
  const width = scene.clientWidth;
  const height = scene.clientHeight;
  const x = player.x * width / world.width;
  const y = player.y * height / world.height;
  const edge = 40;
  if (x < mapWindow.scrollLeft + edge || x > mapWindow.scrollLeft + mapWindow.clientWidth - edge) {
    mapWindow.scrollLeft = x - mapWindow.clientWidth / 2;
  }
  if (y < mapWindow.scrollTop + edge || y > mapWindow.scrollTop + mapWindow.clientHeight - edge) {
    mapWindow.scrollTop = y - mapWindow.clientHeight / 2;
  }
}

zoom.addEventListener('click', () => {
  const enlarged = zoom.getAttribute('aria-pressed') !== 'true';
  zoom.setAttribute('aria-pressed', enlarged);
  zoom.textContent = enlarged ? 'Весь этаж' : 'Приблизить';
  mapWindow.dataset.zoom = String(enlarged);
  if (enlarged) {
    mapWindow.style.setProperty('--zoom-width', `${Math.max(world.width, Math.ceil(mapWindow.clientWidth * 1.4))}px`);
    mapWindow.scrollLeft = player.x * scene.clientWidth / world.width - mapWindow.clientWidth / 2;
    mapWindow.scrollTop = player.y * scene.clientHeight / world.height - mapWindow.clientHeight / 2;
  } else {
    mapWindow.style.removeProperty('--zoom-width');
    mapWindow.scrollTo(0, 0);
  }
});
scene.addEventListener('click', (event) => {
  const bounds = scene.getBoundingClientRect();
  const target = position((event.clientX - bounds.left) * world.width / bounds.width, (event.clientY - bounds.top) * world.height / bounds.height);
  const seat = chairs.find(({ x, y }) => Math.abs(x - target.x) <= 10 && Math.abs(y - 6 - target.y) <= 11);
  if (seat) return void interactChair(seat);
  if (Math.abs(coffee.x - target.x) <= 13 && Math.abs(coffee.y - target.y) <= 9) return void toggleCoffee();
  const hit = [...presence(), ...drawnAgents].filter(({ x, y }) =>
    Math.abs(x - target.x) <= 9 && target.y >= y - 25 && target.y <= y + 2).sort((a, b) => b.y - a.y)[0];
  if (hit?.kind === 'robot') {
    focusedAgent = hit.id;
    activate(zones.find(({ id }) => id === 'agent'), false);
    say(`${hit.name} · ${hostedAgentStatus(hit)}`);
    return;
  }
  if (hit) {
    focusedPerson = hit.id;
    activate(zones.find(({ id }) => id === 'team'), false);
    say(`${hit.name}${workingOwners.has(hit.id) ? ' · идёт таймер задачи' : ' · на этаже'}`);
    return;
  }
  void walkTo(target);
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !dialog.open && currentView === 'floor' && !workbench.hidden) {
    closeJournal();
    return;
  }
  if (currentView !== 'floor' || dialog.open || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input, select, textarea')) return;
  const key = keyName(event);
  if (Object.hasOwn(movement, key)) {
    event.preventDefault();
    keys.add(key);
    stopWalking();
    if (player.chair && !chairPending) void setChair(null);
  } else if (key === 'e' && !event.repeat) {
    if (player.chair) return void setChair(null);
    const item = nearest([...chairs, coffee, ...zones]);
    if (item === coffee) void toggleCoffee();
    else if (item && chairs.includes(item)) void interactChair(item);
    else if (item) activate(item);
  }
});
window.addEventListener('keyup', (event) => keys.delete(keyName(event)));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('pagehide', disconnect);

let lastFrame = 0;
let floorFrame = 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function syncFloorAnimation() {
  cancelAnimationFrame(floorFrame);
  floorFrame = 0;
  lastFrame = 0;
  if (currentView === 'floor' && !document.hidden) floorFrame = requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange', syncFloorAnimation);

function loop(time) {
  let dx = 0;
  let dy = 0;
  const distancePerFrame = (lastFrame ? Math.min(time - lastFrame, 50) : 0) * (route.length ? .12 : .096);
  lastFrame = time;
  const destination = route[0];
  if (destination) {
    dx = destination.x - player.x;
    dy = destination.y - player.y;
  } else if (!player.chair && !chairPending) {
    for (const key of keys) {
      dx += movement[key][0];
      dy += movement[key][1];
    }
  }
  const distance = Math.hypot(dx, dy);
  let moved = false;
  if (distance > 0) {
    player.direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : (dy < 0 ? 3 : 0);
    const ratio = destination ? Math.min(distancePerFrame / distance, 1) : distancePerFrame / distance;
    const { minX, maxX, minY, maxY } = world.bounds;
    const x = Math.min(maxX, Math.max(minX, player.x + dx * ratio));
    const y = Math.min(maxY, Math.max(minY, player.y + dy * ratio));
    const before = { x: player.x, y: player.y };
    if (clearWalkingSegment(player, { x, y })) {
      Object.assign(player, { x, y });
    } else if (!destination) {
      if (clearWalkingSegment(player, { x, y: player.y })) player.x = x;
      if (clearWalkingSegment(player, { x: player.x, y })) player.y = y;
    }
    moved = player.x !== before.x || player.y !== before.y;
  }
  if (destination && Math.hypot(player.x - destination.x, player.y - destination.y) < .1) {
    route.shift();
    if (route.length === 0) {
      const arrive = onArrival;
      onArrival = null;
      if (arrive) void arrive();
    }
  }
  player.gait = !reducedMotion.matches && moved ? walkCycle[Math.floor(time / 135) % walkCycle.length] : 0;
  if (currentView === 'floor') {
    const agents = shared?.agents ?? [];
    const clock = reducedMotion.matches ? 0 : performance.timeOrigin + time;
    drawnAgents = agentActors(agents, clock).map((actor) => ({ ...actor, kind: 'robot' }));
    draw({ player: { ...player, ...position(player.x, player.y) }, people: presence(), active: workbench.hidden ? null : active,
      agents, agentSprites: drawnAgents, workingOwners, time: clock,
      seatedFrame: reducedMotion.matches ? 0 : Math.floor(time / 200) % 6 });
    if (moved) centerMap();
  }
  floorFrame = requestAnimationFrame(loop);
}

renderPanel();
const initialRoute = new URL(location.href);
const previousDispatch = initialRoute.searchParams.get('dispatch');
if (initialRoute.searchParams.get('view') === 'agents' && previousDispatch) {
  initialRoute.searchParams.set('view', 'board');
  initialRoute.searchParams.set('task', previousDispatch);
  initialRoute.searchParams.delete('dispatch');
  history.replaceState(history.state, '', initialRoute.href);
}
const initialView = initialRoute.searchParams.get('view');
guide.hidden = Boolean(localValue(guideKey) || initialRoute.searchParams.has('info') ||
  (initialView && initialView !== 'floor'));
showView(initialView);
updatePresence();
say('Выбери раздел на карте или в меню сверху.');
setInterval(poll, 750);
setInterval(() => {
  if (!session) {
    updateDashboard();
    updateWorkMarkers();
  }
}, 1000);
let inviteRequest;
function readInvitation() {
  const id = new URLSearchParams(location.hash.slice(1)).get('room');
  if (!id || !/^[\w-]{24}$/.test(id) || id === session?.id || inviteRequest) return;
  const button = byId('invite');
  button.disabled = true;
  inviteRequest = join(id).catch((error) => say(error.message, true)).finally(() => {
    inviteRequest = null;
    button.disabled = false;
    const latest = new URLSearchParams(location.hash.slice(1)).get('room');
    if (latest !== id) readInvitation();
  });
}
window.addEventListener('hashchange', readInvitation);
readInvitation();

async function enterPublicOffice() {
  const params = new URL(location.href).searchParams;
  if (!publicOffice || location.hash || params.has('info') || params.get('mode') === 'training') return;

  const id = localValue(ownerRoomKey);
  if (/^[\w-]{24}$/.test(id ?? '') && localValue('shift-manager-' + id)) {
    const button = byId('invite');
    button.disabled = true;
    try {
      await join(id, { newRoom: true, resumeOnly: true });
      return;
    } catch (error) {
      if (![401, 404].includes(error.status)) {
        say(error.message, true);
        return;
      }
    } finally {
      button.disabled = false;
    }
  }
  if (!location.hash) await createSharedRoom(false);
}

// Preserve links to the old project information panels.
const initialInfo = new URL(location.href).searchParams.get('info');
if (initialInfo === 'workflow' || initialInfo === 'stack') location.replace(`/docs#${initialInfo}`);
else void enterPublicOffice();

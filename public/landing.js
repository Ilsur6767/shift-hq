import { createRenderer, artReady } from './art.js';
import { createArrival } from './arrival.js';
import { createArrivalSound } from './arrival-sound.js';
import { drawWindowLife } from './window-life.js';
import { world, demoPeople, labels, avatarIndex } from './world.js';
import { demoStorageKey, readTrainingOffice } from './demo.js';

const lenses = {
  team: 'На этаже видно, кто пришёл. Нажми «Сводка команды», чтобы посмотреть нагрузку.',
  tasks: 'Доска в переговорной общая. Задачи можно брать, назначать и отмечать выполненными.',
  agent: 'Агенты ходят по комнате, а результаты их работы сохраняются в задачах.',
};
const stage = document.getElementById('street');
const facade = document.getElementById('facade');
const plan = document.getElementById('preview');
const door = document.getElementById('entry-door');
const note = document.getElementById('lens-note');
const detail = document.getElementById('preview-detail');
const layerButtons = [...document.querySelectorAll('[data-lens]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const doorArea = { x: 468, y: 266, width: 58, height: 52 };
const windowLayer = document.getElementById('window-life');
const windowCtx = windowLayer.getContext('2d');
windowCtx.scale(windowLayer.width / world.width, windowLayer.height / world.height);
windowCtx.imageSmoothingEnabled = false;
let windowLoop = 0;
let windowTick = -Infinity;
let facadeVisible = false;

function animateWindows(time) {
  if (!enter.running && time - windowTick >= 95) {
    windowCtx.clearRect(0, 0, world.width, world.height);
    drawWindowLife(windowCtx, time, facade);
    windowTick = time;
  }
  windowLoop = requestAnimationFrame(animateWindows);
}

function controlWindowMotion() {
  cancelAnimationFrame(windowLoop);
  windowCtx.clearRect(0, 0, world.width, world.height);
  if (!facadeVisible || document.hidden) return;
  drawWindowLife(windowCtx, 0, facade);
  if (!reduced.matches) windowLoop = requestAnimationFrame(animateWindows);
}

new IntersectionObserver(([entry]) => {
  facadeVisible = entry.isIntersecting;
  controlWindowMotion();
}).observe(facade);
facade.addEventListener('load', controlWindowMotion);
document.addEventListener('visibilitychange', controlWindowMotion);
reduced.addEventListener('change', controlWindowMotion);
const sound = createArrivalSound(document.getElementById('arrival-sound'));
const arrivalStatus = document.getElementById('arrival-status');
let officeWarmedAt = -Infinity;
let exitFrame;

function warmOffice() {
  const now = performance.now();
  if (now - officeWarmedAt < 25_000) return;
  officeWarmedAt = now;
  // These are static modules only. Never join a room or advance its state before navigation.
  const files = ['/app.js', '/style.css', '/board.css', '/dashboard.css', '/board.js', '/dashboard.js', '/api-desk.js', '/api-desk.css',
    '/tasks.js', '/report-settings.js'];
  for (const file of files) void fetch(file, { priority: 'low' }).catch(() => undefined);
}

const enter = createArrival({
  stage, canvas: document.getElementById('arrival-layer'), facade,
  status: arrivalStatus, skipButton: document.getElementById('skip-arrival'),
  carUrl: '/pixels/shift-car.png', openCarUrl: '/pixels/shift-car-open.png', carScale: .5,
  door: doorArea, park: { x: 368, y: 374 },
  drawWindowOverlay: (ctx, time) => drawWindowLife(ctx, time, facade),
  onPhase: (phase) => {
    sound.phase(phase);
    if (phase === 'park') arrivalStatus.textContent = 'Такси остановилось.';
    if (phase === 'stepOut') arrivalStatus.textContent = 'Пассажир идёт к офису.';
    if (phase === 'glass') arrivalStatus.textContent = 'Двери открываются…';
    if (phase === 'inside') {
      exitFrame = document.createElement('canvas');
      let avatar = 0;
      try { avatar = avatarIndex(Number(localStorage.getItem('shift-avatar'))); } catch { /* Optional preference. */ }
      const drawExit = createRenderer(exitFrame);
      drawExit({ people: floor.people, agents: floor.agents,
        player: selectedRoom ? undefined : { ...world.spawn, avatar, direction: 3 } });
    }
  },
  getExitFrame: () => exitFrame,
  navigate: (href) => {
    sound.stop();
    location.assign(href);
  },
});
artReady.then(controlWindowMotion);
door.style.left = `${100 * (doorArea.x + doorArea.width / 2) / world.width}%`;
door.style.top = `${100 * (doorArea.y + doorArea.height * .64) / world.height}%`;
door.addEventListener('click', (event) => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !facade.naturalWidth) return;
  if (enter(door.href)) {
    if (enter.running) {
      warmOffice();
      sound.start();
    }
    event.preventDefault();
  }
});

const draw = createRenderer(plan);
const trainingFloor = () => ({ ...readTrainingOffice(), people: demoPeople, agents: [] });
let floor = trainingFloor();
let lens = 'team';
let visible = false;
let animation;
let lastFrame = 0;
let selectedRoom;
let detailSignature = '';

function render(time = 0) {
  const workingOwners = new Set(floor.tasks.filter(({ ownerId, timer }) => ownerId && Number.isFinite(timer?.startedAt)).map(({ ownerId }) => ownerId));
  draw({ people: floor.people, active: lens, focusRoom: true, agents: floor.agents, workingOwners, time });
}

function animate(time) {
  if (time - lastFrame > 85) {
    render(performance.timeOrigin + time);
    lastFrame = time;
  }
  animation = requestAnimationFrame(animate);
}

function controlMotion() {
  cancelAnimationFrame(animation);
  render();
  if (visible && !reduced.matches && !document.hidden) animation = requestAnimationFrame(animate);
}

function updateDetail() {
  const headings = { team: 'На этаже', tasks: 'Открытые задачи', agent: 'Агенты' };
  const items = lens === 'team'
    ? floor.people.slice(0, 4).map((person) => ({
      id: person.id, title: person.name, text: floor.tasks.find(({ ownerId, status }) => ownerId === person.id && status === 'doing')?.title
        ?? (person.chair ? 'За рабочим местом' : 'На этаже'),
    }))
    : lens === 'tasks'
      ? floor.tasks.filter(({ status }) => status !== 'done').slice(0, 4).map((task) => ({
        id: task.id, title: task.title, text: Number.isFinite(task.timer?.startedAt) ? 'Таймер идёт' : labels[task.status], open: true,
      }))
      : floor.agents.slice(0, 3).filter(({ name }) => name).map((agent) => ({
          id: agent.id, title: agent.name, text: [
            labels[agent.reported] ?? 'Статус неизвестен',
            ...(agent.replies ? [`Ответов в задачах: ${agent.replies}`] : []),
          ].join(' · '),
        }));

  const signature = JSON.stringify([lens, selectedRoom, items]);
  if (signature === detailSignature) return;
  detailSignature = signature;
  const focused = detail.contains(document.activeElement) && document.activeElement?.dataset.previewTask;
  const title = document.createElement('h3');
  title.textContent = headings[lens];
  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = { team: 'На этаже пока никого нет.', tasks: 'Открытых задач нет.', agent: 'Агенты пока не подключены.' }[lens];
    detail.replaceChildren(title, empty);
    return;
  }
  const list = document.createElement('ul');
  for (const item of items) {
    const row = document.createElement('li');
    const label = document.createElement(item.open ? 'a' : 'strong');
    label.textContent = item.title;
    if (item.open) {
      const url = new URL('/office', location.origin);
      url.searchParams.set('view', 'board');
      url.searchParams.set('task', item.id);
      if (selectedRoom) url.hash = `room=${selectedRoom}`;
      label.href = url.href;
      label.dataset.previewTask = item.id;
    }
    const description = document.createElement('small');
    description.textContent = item.text;
    row.append(label, description);
    list.append(row);
  }
  detail.replaceChildren(title, list);
  if (focused) [...detail.querySelectorAll('[data-preview-task]')].find((item) => item.dataset.previewTask === focused)?.focus({ preventScroll: true });
}

for (const button of layerButtons) {
  button.addEventListener('click', () => {
    lens = button.dataset.lens;
    for (const candidate of layerButtons) candidate.setAttribute('aria-pressed', candidate === button);
    note.textContent = lenses[lens];
    render();
    updateDetail();
  });
}

new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  controlMotion();
}).observe(plan);
reduced.addEventListener('change', controlMotion);
document.addEventListener('visibilitychange', controlMotion);
artReady.then(() => render());
render();

function showSummary({ people, done, tasks, timers }, label) {
  document.getElementById('report-source').textContent = label;
  document.getElementById('report-people').textContent = people;
  document.getElementById('report-tasks').textContent = `${done} из ${tasks}`;
  document.getElementById('report-timers').textContent = timers ?? '—';
}

function countFloor() {
  return {
    people: floor.people.length, done: floor.tasks.filter(({ status }) => status === 'done').length,
    tasks: floor.tasks.length,
    timers: floor.tasks.filter(({ timer }) => Number.isFinite(timer?.startedAt)).length,
  };
}

function readRoom() {
  try {
    const report = JSON.parse(sessionStorage.getItem('shift-last-report'));
    const room = report?.room;
    if (!room || !/^[\w-]{24}$/.test(room)) return;
    selectedRoom = room;
    showSummary(report, 'Последний снимок твоей комнаты');
    for (const link of document.querySelectorAll('[data-enter]')) {
      const url = new URL(link.href);
      url.hash = `room=${room}`;
      link.href = url.href;
    }
    const token = sessionStorage.getItem(`shift-member-${room}`);
    if (token) return { room, token, report };
  } catch { /* The training shift remains available without browser storage. */ }
}

let observing = false;
async function watchRoom(connection) {
  if (observing || document.hidden) return;
  observing = true;
  try {
    const response = await fetch(`/api/rooms/${connection.room}/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${connection.token}` },
      body: JSON.stringify({ action: 'observe', view: 'street' }), signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('Room snapshot unavailable');
    floor = await response.json();
    const counts = countFloor();
    connection.report = counts;
    showSummary(counts, 'Текущая сводка твоей комнаты');
    render();
    updateDetail();
  } catch {
    showSummary(connection.report, 'Последний снимок твоей комнаты');
  } finally {
    observing = false;
  }
}

if (location.hash.startsWith('#room=')) location.replace(`/office${location.hash}`);
showSummary(countFloor(), 'Тренировочная смена на этом устройстве');
const connection = readRoom();
updateDetail();
if (connection) {
  void watchRoom(connection);
  setInterval(() => watchRoom(connection), 6000);
} else {
  function refreshTraining() {
    floor = trainingFloor();
    showSummary(countFloor(), 'Тренировочная смена на этом устройстве');
    render();
    updateDetail();
  }
  window.addEventListener('storage', (event) => { if (event.key === demoStorageKey) refreshTraining(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) refreshTraining(); });
}

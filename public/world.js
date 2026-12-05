// Foot coordinates on the office's 640 × 384 pixel grid.
export const world = {
  width: 640, height: 384,
  spawn: { x: 320, y: 321 },
  bounds: { minX: 27, maxX: 613, minY: 86, maxY: 353 },
};
export const spriteGrid = { width: 32, height: 32, frames: 4 };

// Floor plan. The same wall segments draw the masonry and govern movement.
export const roomAreas = [
  { id: 'meeting', label: 'Переговорная', x: 24, y: 82, w: 172, h: 113, accent: '#a77562' },
  { id: 'work', label: 'Рабочая', x: 207, y: 82, w: 227, h: 113, accent: '#627d6e' },
  { id: 'lab', label: 'Узел агентов', x: 445, y: 82, w: 171, h: 113, accent: '#626b82' },
  { id: 'kitchen', label: 'Кухня', x: 24, y: 256, w: 172, h: 100, accent: '#bc9b6e' },
  { id: 'entry', label: 'Вход', x: 207, y: 256, w: 227, h: 100, accent: '#8f9272' },
  { id: 'lounge', label: 'Тихая', x: 445, y: 256, w: 171, h: 100, accent: '#746c80' },
];
export const passages = [
  { room: 'meeting', x: 85, y: 195, w: 43, h: 10 },
  { room: 'work', x: 299, y: 195, w: 43, h: 10 },
  { room: 'lab', x: 520, y: 195, w: 41, h: 10 },
  { room: 'kitchen', x: 85, y: 246, w: 43, h: 10 },
  { room: 'lounge', x: 520, y: 246, w: 41, h: 10 },
];
const rect = (x, y, w, h) => ({ x, y, w, h });
export const walls = [
  rect(196, 81, 11, 124), rect(434, 81, 11, 124),
  rect(23, 195, 62, 10), rect(128, 195, 68, 10),
  rect(207, 195, 92, 10), rect(342, 195, 92, 10),
  rect(445, 195, 75, 10), rect(561, 195, 56, 10),
  rect(23, 246, 62, 10), rect(128, 246, 79, 10),
  rect(434, 246, 86, 10), rect(561, 246, 56, 10),
  rect(196, 256, 11, 101), rect(434, 256, 11, 101),
];

export const zones = [
  { id: 'tasks', x: 110, y: 111, approach: { x: 110, y: 113 }, pin: { x: 109, y: 94 }, label: 'Доска задач', color: '#f1bf84', room: 'meeting' },
  { id: 'team', x: 320, y: 115, approach: { x: 320, y: 141 }, pin: { x: 320, y: 94 }, label: 'Команда', color: '#a4d5b6', room: 'work' },
  { id: 'agent', x: 541, y: 114, approach: { x: 541, y: 140 }, pin: { x: 541, y: 94 }, label: 'Пульт агента', color: '#cec1ed', room: 'lab' },
];
export const chairs = [
  { id: 'meeting-left', label: 'Кресло слева', kind: 'meeting', x: 64, y: 155, direction: 2, approach: { x: 61, y: 173 }, marker: { x: 61, y: 175 } },
  { id: 'meeting-right', label: 'Кресло справа', kind: 'meeting', x: 148, y: 155, direction: 1, approach: { x: 151, y: 173 }, marker: { x: 151, y: 175 } },
  { id: 'computer-west', label: 'Кресло у компьютера слева', kind: 'computer', x: 275, y: 155, direction: 3, approach: { x: 275, y: 172 }, marker: { x: 275, y: 173 } },
  { id: 'computer-east', label: 'Кресло у компьютера справа', kind: 'computer', x: 362, y: 142, direction: 0, approach: { x: 390, y: 131 }, marker: { x: 370, y: 177 } },
];
export const coffee = { x: 67, y: 291, marker: { x: 75, y: 325 }, approach: { x: 79, y: 322 } };

// Each fixture has a floor footprint independent from the vertical pixels above it.
export const fixtures = [
  { id: 'meeting-table', kind: 'table', x: 78, y: 126, w: 56, h: 26, footprint: rect(78, 136, 56, 20) },
  { id: 'workstation-west', kind: 'computer', x: 256, y: 115, w: 38, h: 27, direction: 3, seat: 'computer-west', footprint: rect(256, 126, 38, 16) },
  { id: 'workstation-east', kind: 'computer', x: 346, y: 133, w: 38, h: 27, direction: 0, seat: 'computer-east', footprint: rect(346, 144, 38, 16) },
  { id: 'lab-console', kind: 'console', x: 512, y: 96, w: 56, h: 28, footprint: rect(512, 109, 56, 17) },
  { id: 'lab-west', kind: 'racks', x: 455, y: 98, w: 27, h: 34, footprint: rect(455, 119, 27, 15) },
  { id: 'lab-east', kind: 'racks', x: 580, y: 98, w: 27, h: 34, footprint: rect(580, 119, 27, 15) },
  { id: 'kitchen-counter', kind: 'counter', x: 41, y: 275, w: 126, h: 33, footprint: rect(41, 287, 126, 21) },
  { id: 'entry-desk', kind: 'reception', x: 236, y: 275, w: 39, h: 22, footprint: rect(236, 286, 39, 13) },
  { id: 'lounge-sofa', kind: 'sofa', x: 466, y: 277, w: 63, h: 27, footprint: rect(466, 287, 63, 17) },
  { id: 'lounge-table', kind: 'low-table', x: 544, y: 308, w: 38, h: 16, footprint: rect(544, 312, 38, 14) },
];

export const avatars = ['#76e0b0', '#ffb379', '#b9a5ff', '#7cc5f0', '#f98e9e'];
export const cast = ['Адам', 'Алекс', 'Амелия', 'Боб'];
export const avatarIndex = (index) => Number.isInteger(index) && index >= 0 ? index % cast.length : 0;
export const demoPeople = [
  [0, 40, 170, 2], [1, 274, 174, 0], [2, 166, 331, 1], [3, 588, 338, 3],
].map(([avatar, x, y, direction]) => ({
  id: `demo-${avatar}`, name: cast[avatar], avatar, x, y, direction, color: avatars[avatar % avatars.length],
}));
export const taskStates = ['todo', 'doing', 'done'];
export const labels = {
  todo: 'К выполнению', doing: 'В работе', done: 'Готово',
  idle: 'Ожидает', working: 'Работает', paused: 'На паузе', error: 'Ошибка', offline: 'Вне сети',
};

export function newOffice() {
  return {
    tasks: [
      { id: 'brief', title: 'Собрать бриф команды', status: 'done' },
      { id: 'review', title: 'Проверить сборку', status: 'doing' },
      { id: 'digest', title: 'Подготовить сводку смены', status: 'todo' },
    ],
  };
}

export function newTrainingOffice(now = Date.now()) {
  const office = newOffice();
  const review = office.tasks.find(({ id }) => id === 'review');
  review.brief = 'Пройти игровой вход, открыть доску и проверить общую комнату на телефоне.';
  review.timer = { startedAt: now - 18 * 60_000, limitMs: 15 * 60_000, elapsedMs: 0 };
  const digest = office.tasks.find(({ id }) => id === 'digest');
  digest.brief = 'Посмотреть, кто работает, какие задачи ждут исполнителя и где истёк лимит.';
  return office;
}

export function position(x, y) {
  const { minX, maxX, minY, maxY } = world.bounds;
  const raw = { x: within(x, minX, maxX), y: within(y, minY, maxY) };
  const rounded = { x: Math.round(raw.x), y: Math.round(raw.y) };
  if (!blocksWalking(rounded.x, rounded.y) || blocksWalking(raw.x, raw.y)) return rounded;
  const candidates = [
    { x: Math.floor(raw.x), y: Math.floor(raw.y) }, { x: Math.floor(raw.x), y: Math.ceil(raw.y) },
    { x: Math.ceil(raw.x), y: Math.floor(raw.y) }, { x: Math.ceil(raw.x), y: Math.ceil(raw.y) },
  ];
  return candidates.filter((point) => !blocksWalking(point.x, point.y)).sort((a, b) => distance(a, raw) - distance(b, raw))[0] ?? rounded;
}

const clearance = 3;
const solids = [...walls, ...fixtures.map(({ footprint }) => footprint)].map(({ x, y, w, h }) => ({
  left: x - clearance, right: x + w + clearance, top: y - clearance, bottom: y + h + clearance,
}));
const contains = ({ left, right, top, bottom }, x, y) => x >= left && x <= right && y >= top && y <= bottom;

export function blocksWalking(x, y) {
  const { minX, maxX, minY, maxY } = world.bounds;
  return x < minX || x > maxX || y < minY || y > maxY || solids.some((solid) => contains(solid, x, y));
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const within = (value, min, max) => Math.max(min, Math.min(max, value));

export function nearestWalkable(point, preferred = point) {
  const target = position(point.x, point.y);
  if (!blocksWalking(target.x, target.y)) return target;
  for (let radius = 1; radius <= 150; radius++) {
    const candidates = [];
    for (let delta = -radius; delta <= radius; delta++) {
      candidates.push({ x: target.x + delta, y: target.y - radius }, { x: target.x + delta, y: target.y + radius });
      if (Math.abs(delta) < radius) {
        candidates.push({ x: target.x - radius, y: target.y + delta }, { x: target.x + radius, y: target.y + delta });
      }
    }
    const first = candidates.filter(({ x, y }) => !blocksWalking(x, y))
      .sort((a, b) => (distance(a, target) - distance(b, target)) || (distance(a, preferred) - distance(b, preferred)))[0];
    if (first) return first;
  }
  return { ...world.spawn };
}

// Segment/rectangle clipping tests a complete step, including thin walls between pixels.
function intersects(a, b, bounds) {
  let enter = 0;
  let exit = 1;
  for (const [coordinate, min, max] of [['x', bounds.left, bounds.right], ['y', bounds.top, bounds.bottom]]) {
    const delta = b[coordinate] - a[coordinate];
    if (!delta) {
      if (a[coordinate] < min || a[coordinate] > max) return false;
      continue;
    }
    const lo = (min - a[coordinate]) / delta;
    const hi = (max - a[coordinate]) / delta;
    enter = Math.max(enter, Math.min(lo, hi));
    exit = Math.min(exit, Math.max(lo, hi));
    if (enter > exit) return false;
  }
  return true;
}

export function clearWalkingSegment(a, b) {
  return !blocksWalking(a.x, a.y) && !blocksWalking(b.x, b.y) && !solids.some((solid) => intersects(a, b, solid));
}

const cornerMargin = 4;
const cornerKey = ({ x, y }) => `${x},${y}`;
const { minX, maxX, minY, maxY } = world.bounds;
const clampCorner = (x, y) => ({ x: within(x, minX, maxX), y: within(y, minY, maxY) });
const graphNodes = [...new Map(solids.flatMap(({ left, right, top, bottom }) => [
  clampCorner(left - cornerMargin, top - cornerMargin), clampCorner(right + cornerMargin, top - cornerMargin),
  clampCorner(left - cornerMargin, bottom + cornerMargin), clampCorner(right + cornerMargin, bottom + cornerMargin),
]).filter(({ x, y }) => !blocksWalking(x, y)).map((node) => [cornerKey(node), node])).values()];
const graphLinks = graphNodes.map((a, index) => graphNodes.flatMap((b, other) =>
  index !== other && clearWalkingSegment(a, b) ? [{ index: other, cost: distance(a, b) }] : []));

export function walkingRoute(from, to) {
  const start = blocksWalking(from.x, from.y) ? nearestWalkable(from, to) : from;
  const end = nearestWalkable(to, start);
  const prefix = start === from ? [] : [start];
  if (clearWalkingSegment(start, end)) return [...prefix, end];

  // The graph is shared by clicking and robot patrols, so both obey the same doors.
  const costs = graphNodes.map((node) => clearWalkingSegment(start, node) ? distance(start, node) : Infinity);
  const seen = new Set();
  const previous = graphNodes.map(() => -1);
  const ending = graphNodes.map((node) => clearWalkingSegment(node, end) ? distance(node, end) : Infinity);
  let bestIndex = -1;
  let bestCost = Infinity;
  while (seen.size < graphNodes.length) {
    let node = -1;
    for (let index = 0; index < costs.length; index++) {
      if (!seen.has(index) && (node === -1 || costs[index] < costs[node])) node = index;
    }
    if (node === -1 || costs[node] >= bestCost) break;
    seen.add(node);
    if (costs[node] + ending[node] < bestCost) {
      bestCost = costs[node] + ending[node];
      bestIndex = node;
    }
    for (const link of graphLinks[node]) {
      const nextCost = costs[node] + link.cost;
      if (nextCost >= costs[link.index]) continue;
      costs[link.index] = nextCost;
      previous[link.index] = node;
    }
  }
  if (bestIndex === -1) return [];
  const path = [end];
  for (let node = bestIndex; node !== -1; node = previous[node]) path.unshift(graphNodes[node]);
  return [...prefix, ...path];
}

export const agentDocks = [
  { x: 472, y: 163 }, { x: 505, y: 171 }, { x: 541, y: 158 },
  { x: 573, y: 170 }, { x: 604, y: 158 }, { x: 586, y: 182 },
];
const patrolDestinations = [
  [{ x: 541, y: 223 }, { x: 325, y: 229 }, { x: 322, y: 163 }],
  [{ x: 542, y: 230 }, { x: 565, y: 292 }, { x: 596, y: 291 }],
  [{ x: 541, y: 226 }, { x: 108, y: 224 }, { x: 105, y: 178 }],
  [{ x: 542, y: 218 }, { x: 106, y: 234 }, { x: 101, y: 323 }],
  [{ x: 542, y: 225 }, { x: 386, y: 227 }, { x: 365, y: 299 }],
  [{ x: 535, y: 224 }, { x: 483, y: 225 }, { x: 452, y: 228 }],
];
const patrols = agentDocks.map((dock, index) => {
  const destinations = patrolDestinations[index];
  const round = [dock, ...destinations, dock];
  const points = [dock, ...round.slice(1).flatMap((point, leg) => walkingRoute(round[leg], point))];
  let duration = 0;
  const segments = points.slice(1).map((to, step) => {
    const from = points[step];
    const travel = distance(from, to) * (31 + index * 2);
    const arrival = [...destinations, dock].some((point) => point.x === to.x && point.y === to.y);
    const pause = arrival ? 800 : 0;
    const segment = { from, to, start: duration, travel, until: duration += travel + pause };
    return segment;
  });
  return { dock, segments, duration };
});

export function agentActors(agents, time = 0) {
  const seen = new Set();
  const unique = agents.filter((agent) => {
    if (agent.id == null) return true;
    if (seen.has(agent.id)) return false;
    seen.add(agent.id);
    return true;
  });
  return unique.slice(0, patrols.length).map((agent, index) => {
    const { dock, segments, duration } = patrols[index];
    const resting = agent.reported === 'paused' || agent.reported === 'offline' || agent.reported === 'error';
    const skin = index % 4;
    if (!time || resting || !duration) return { ...agent, ...dock, direction: 0, gait: 0, skin };
    const elapsed = (time + index * 8100) % duration;
    const step = segments.find((segment) => elapsed < segment.until) ?? segments[0];
    const progress = step.travel ? Math.min(1, (elapsed - step.start) / step.travel) : 1;
    const dx = step.to.x - step.from.x;
    const dy = step.to.y - step.from.y;
    const direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : (dy < 0 ? 3 : 0);
    return { ...agent, skin, direction, gait: progress < 1 ? Math.floor(time / 155) % 2 + 1 : 0,
      x: Math.round(step.from.x + dx * progress), y: Math.round(step.from.y + dy * progress) };
  });
}

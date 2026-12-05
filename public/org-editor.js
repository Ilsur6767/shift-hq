import { headPosition, isAbove } from './org.js';

const svgNS = 'http://www.w3.org/2000/svg';

function node(tag, attrs = {}, ...items) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...items);
  return element;
}

function titleInput(value = '') {
  const input = node('input', { name: 'title', maxlength: '48', required: '', placeholder: 'Например, Техлид' });
  input.value = value;
  return input;
}

function parentSelect(positions, selected, editing) {
  const select = node('select', { name: 'parentId', required: '' });
  for (const { id, title } of positions) {
    if (editing && (id === editing || isAbove(positions, editing, id))) continue;
    select.append(node('option', { value: id }, title));
  }
  select.value = selected;
  return select;
}

function field(label, input) {
  return node('label', { class: 'org-field' }, label, input);
}

function actionButton(text, attrs = {}) {
  return node('button', { type: 'button', class: 'button', ...attrs }, text);
}

function arrow(color, dash) {
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', color);
  path.setAttribute('stroke-width', '2');
  path.setAttribute('marker-end', 'url(#org-arrowhead)');
  if (dash) path.setAttribute('stroke-dasharray', dash);
  return path;
}

export function createOrgEditor(root, act) {
  const stage = node('div', { class: 'org-stage' });
  const scroll = node('div', { class: 'org-scroll', tabindex: '0', 'aria-label': 'Схема подчинения' }, stage);
  const svg = document.createElementNS(svgNS, 'svg');
  svg.classList.add('org-arrows');
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS(svgNS, 'defs');
  const marker = document.createElementNS(svgNS, 'marker');
  marker.id = 'org-arrowhead';
  marker.setAttribute('viewBox', '0 0 10 10');
  marker.setAttribute('refX', '9');
  marker.setAttribute('refY', '5');
  marker.setAttribute('markerWidth', '5');
  marker.setAttribute('markerHeight', '5');
  marker.setAttribute('orient', 'auto');
  const tip = document.createElementNS(svgNS, 'path');
  tip.setAttribute('d', 'M0 0L10 5 0 10Z');
  tip.setAttribute('fill', '#2f756b');
  marker.append(tip);
  defs.append(marker);
  const preview = arrow('#965525', '5 4');
  svg.append(defs, preview);

  const tree = node('div', { class: 'org-tree' });
  stage.append(svg, tree);
  const createTitle = titleInput();
  const createParent = node('span');
  const create = node('form', { class: 'org-form' }, field('Новая должность', createTitle),
    createParent, actionButton('Добавить должность', { type: 'submit', class: 'button invite' }));
  const messages = node('p', { class: 'org-message', role: 'status' });
  const scrollHint = node('p', { class: 'org-scroll-hint muted', hidden: '' }, 'Схему можно прокрутить вбок.');
  const edit = node('div', { class: 'org-edit' });
  const heading = node('h2', {}, 'Схема подчинения');
  const directions = node('p', { class: 'muted org-directions' });
  root.append(heading, directions, create, messages, scroll, scrollHint, edit);

  let positions = [];
  let people = [];
  let editable = false;
  let selected = headPosition;
  let source = '';
  let drag;
  let signature;
  let frame;
  let pending = false;
  let centered = false;
  let cards = new Map();

  function notice(text, error = false) {
    messages.dataset.error = String(error);
    messages.textContent = text;
  }

  function point(card, side) {
    const base = stage.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 - base.left, y: rect[side] - base.top };
  }

  function draw() {
    frame = undefined;
    if (!stage.clientWidth) return;
    svg.setAttribute('viewBox', `0 0 ${stage.clientWidth} ${stage.clientHeight}`);
    const paths = [];
    for (const position of positions) {
      if (!position.parentId || !cards.has(position.parentId)) continue;
      const start = point(cards.get(position.parentId), 'bottom');
      const end = point(cards.get(position.id), 'top');
      const middle = (start.y + end.y) / 2;
      const path = arrow('#2f756b');
      path.setAttribute('data-org-edge', position.id);
      path.setAttribute('d', `M${start.x} ${start.y}V${middle}H${end.x}V${end.y}`);
      paths.push(path);
    }
    svg.replaceChildren(defs, ...paths, preview);
    scrollHint.hidden = scroll.scrollWidth <= scroll.clientWidth;
    if (!centered && cards.has(headPosition)) {
      scroll.scrollLeft = point(cards.get(headPosition), 'top').x - scroll.clientWidth / 2;
      centered = true;
    }
  }

  function scheduleDraw() {
    frame ??= requestAnimationFrame(draw);
  }
  new ResizeObserver(scheduleDraw).observe(stage);

  function showEditor() {
    const current = positions.find(({ id }) => id === selected);
    if (!editable || !current || current.id === headPosition) {
      edit.replaceChildren();
      return;
    }
    const form = node('form', { class: 'org-form' },
      field('Название должности', titleInput(current.title)),
      field('Подчиняется', parentSelect(positions, current.parentId, current.id)),
      actionButton('Сохранить', { type: 'submit' }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      void save('position-update', { id: current.id, ...data }, 'Должность обновлена.');
    });
    const remove = node('details', { class: 'org-remove' },
      node('summary', {}, 'Удалить должность'),
      node('p', {}, 'Сотрудники останутся без должности. Нижние блоки перейдут на уровень выше.'));
    const confirm = actionButton('Подтвердить удаление');
    confirm.addEventListener('click', () => void save('position-delete', { id: current.id }, 'Должность удалена.'));
    remove.append(confirm);
    edit.replaceChildren(form, remove);
  }

  function select(id) {
    if (selected === id) return;
    selected = id;
    for (const [key, card] of cards) card.querySelector('.org-node-name').setAttribute('aria-pressed', String(key === id));
    if (createParent.firstElementChild) createParent.replaceChildren(field('Подчиняется', parentSelect(positions, id)));
    showEditor();
  }

  function redraw() {
    const children = new Map(positions.map(({ id }) => [id, []]));
    for (const position of positions) children.get(position.parentId)?.push(position);
    const counts = new Map();
    for (const { positionId } of people) counts.set(positionId, (counts.get(positionId) ?? 0) + 1);
    cards = new Map();
    function branch(position) {
      const { id, title } = position;
      const card = node('div', { class: 'org-node', 'data-position-id': id },
        actionButton(title, { class: 'org-node-name', 'aria-pressed': id === selected, 'data-select-position': id }),
        node('small', {}, String(counts.get(id) ?? 0), ' чел.'));
      if (editable) card.append(actionButton('↓', { class: 'org-handle', 'data-arrow-from': id,
        'aria-label': `Провести стрелку от должности «${title}»`, title: 'Проведи стрелку к подчинённому блоку' }));
      cards.set(id, card);
      const childNodes = children.get(id);
      return node('li', { class: 'org-branch' }, card,
        childNodes.length ? node('ul', { class: 'org-children' }, ...childNodes.map(branch)) : '');
    }
    const top = positions.find(({ id }) => id === headPosition);
    tree.replaceChildren(top ? node('ul', { class: 'org-children' }, branch(top)) : '');
    scheduleDraw();
  }

  async function save(action, data, message) {
    if (!editable || pending) return false;
    pending = true;
    root.setAttribute('aria-busy', 'true');
    try {
      if (!await act(action, data)) throw new Error('Изменение не сохранено.');
      notice(message);
      return true;
    } catch (error) {
      notice(error.message, true);
      return false;
    } finally {
      pending = false;
      root.removeAttribute('aria-busy');
    }
  }

  function chooseSource(id) {
    source = id;
    for (const [key, card] of cards) card.dataset.arrowSource = String(key === id);
    if (id) notice('Выбери блок, который будет подчиняться этой должности.');
  }

  function connect(parentId, id) {
    chooseSource('');
    if (id === headPosition || id === parentId || isAbove(positions, id, parentId)) {
      notice('Стрелка должна вести к подчинённой должности без замкнутой цепочки.', true);
      return;
    }
    select(id);
    void save('position-update', { id, parentId }, 'Стрелка сохранена.');
  }

  create.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(create));
    if (await save('position-create', data, 'Должность добавлена.')) createTitle.value = '';
  });
  stage.addEventListener('click', (event) => {
    const handle = event.target.closest('[data-arrow-from]');
    if (handle) {
      if (event.detail === 0 && editable) chooseSource(handle.dataset.arrowFrom);
      return;
    }
    const id = event.target.closest('[data-position-id]')?.dataset.positionId;
    if (!id) return;
    if (source && editable) connect(source, id);
    else select(id);
  });
  stage.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-arrow-from]');
    if (!editable || !handle || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    drag = { id: handle.dataset.arrowFrom, pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
  stage.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointer !== event.pointerId || !cards.has(drag.id)) return;
    const start = point(cards.get(drag.id), 'bottom');
    const base = stage.getBoundingClientRect();
    preview.setAttribute('d', `M${start.x} ${start.y}L${event.clientX - base.left} ${event.clientY - base.top}`);
  });
  stage.addEventListener('pointerup', (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { id, x, y } = drag;
    drag = null;
    preview.removeAttribute('d');
    if (Math.hypot(event.clientX - x, event.clientY - y) < 6) return chooseSource(id);
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-position-id]');
    if (target && stage.contains(target)) connect(id, target.dataset.positionId);
  });
  stage.addEventListener('pointercancel', () => {
    drag = null;
    preview.removeAttribute('d');
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && source) {
      chooseSource('');
      notice('');
    }
  });

  return ({ positions: nextPositions, people: nextPeople, editable: canEdit, demo }) => {
    const next = JSON.stringify([nextPositions, nextPeople.map(({ id, positionId }) => [id, positionId]), canEdit, demo]);
    scheduleDraw();
    if (next === signature) return;
    signature = next;
    positions = nextPositions;
    people = nextPeople;
    editable = canEdit;
    if (!positions.some(({ id }) => id === selected)) selected = headPosition;
    create.hidden = !editable;
    directions.textContent = editable
      ? 'Проведи стрелку от руководителя к подчинённому блоку. Руководитель может поручать задачи всей своей ветке.'
      : demo ? 'Создай комнату, чтобы настроить должности.' : 'Стрелки показывают цепочку подчинения.';
    createParent.replaceChildren(field('Подчиняется', parentSelect(positions, selected)));
    redraw();
    chooseSource('');
    showEditor();
  };
}

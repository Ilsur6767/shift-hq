import { labels, taskStates } from './world.js';
import { apiJobLabels, usageLabel } from './api-desk.js?v=3';
import { canGiveTask } from './org.js';
import { formatTaskDeadline } from './tasks.js?v=2';

const boards = new WeakMap();
const queueOrder = ['doing', 'todo', 'done'];
const historyKinds = {
  create: 'Создание',
  edit: 'Правка',
  status: 'Статус',
  assign: 'Назначение',
  'timer-limit': 'Лимит таймера',
  deadline: 'Срок задачи',
  'timer-start': 'Запуск таймера',
  'timer-pause': 'Пауза таймера',
  'timer-reset': 'Сброс таймера',
  agent: 'Работа агента',
  'agent-apply': 'Применено предложение',
};
const filters = [['all', 'Все исполнители'], ['mine', 'Мои задачи'], ['branch', 'Моя ветка'], ['unassigned', 'Без исполнителя']];
const activeJobs = new Set(['queued', 'running']);
const agentPrefix = 'agent:';
const queueMarks = {
  done: ['✓', 'Задача готова'],
  expired: ['×', 'Лимит таймера истёк'],
  agent: ['', 'Есть результат агента'],
};
const timeFormatter = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });
const narrowBoard = matchMedia('(max-width: 760px)');
let nextField = 0;

function node(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function button(text, action, kind = '') {
  return node('button', { type: 'button', class: `board-button ${kind}`.trim(), 'data-board-action': action }, text);
}

function requestButton(text, action, kind) {
  const control = button(text, action, kind);
  control.setAttribute('data-board-request', '');
  return control;
}

function field(name, control) {
  const id = `shift-board-field-${++nextField}`;
  control.id = id;
  return node('div', { class: 'board-field' }, node('label', { for: id }, name), control);
}

function selector(name, options, value) {
  const select = node('select', { 'data-board-control': name, 'data-board-request': '' });
  for (const [id, label] of options) select.append(node('option', { value: id }, label));
  select.value = value;
  return select;
}

function agentExecutors(choices) {
  return choices.map(([id, name]) => [`${agentPrefix}${id}`, name]);
}

function executorOptions(select, people, agents, value) {
  const options = (entries) => entries.map(([id, label]) => node('option', { value: id }, label));
  if (!agents.length) select.replaceChildren(...options(people));
  else {
    const placeholder = people.filter(([id]) => !id);
    const members = people.filter(([id]) => id);
    select.replaceChildren(...options(placeholder),
      ...(members.length ? [node('optgroup', { label: 'Сотрудники' }, ...options(members))] : []),
      node('optgroup', { label: 'API-агенты' }, ...options(agents)));
  }
  if ([...select.options].some((option) => option.value === value)) select.value = value;
}

function selectedAgent(value) {
  return value.startsWith(agentPrefix) ? value.slice(agentPrefix.length) : '';
}

function feedbackAnchor(name) {
  return node('div', { class: 'board-feedback-slot', 'data-board-feedback-anchor': name });
}

function placeFeedback(board) {
  const target = board.detail.querySelector(`[data-board-feedback-anchor="${board.noticePlace}"]`) ?? board.feedbackHeader;
  if (board.feedback.parentElement !== target) target.append(board.feedback);
}

function notice(board, message, error = false, place = 'detail') {
  board.noticePlace = place;
  board.timerNotice = null;
  placeFeedback(board);
  clearTimeout(board.noticeExpiry);
  board.feedback.dataset.error = String(error);
  board.feedback.textContent = message;
  if (message && !error) {
    board.noticeExpiry = window.setTimeout(() => { board.feedback.textContent = ''; }, 6500);
  }
}

function updateText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function now(board) {
  return board.serverTime + performance.now() - board.sampledAt;
}

function positive(value) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function readableTime(ms) {
  const total = Math.floor(ms / 1000);
  const seconds = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60);
  const days = Math.floor(minutes / 1440);
  if (days) {
    const hours = String(Math.floor(minutes / 60) % 24).padStart(2, '0');
    return `${days} д ${hours}:${String(minutes % 60).padStart(2, '0')}:${seconds}`;
  }
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${seconds}`
    : `${String(minutes).padStart(2, '0')}:${seconds}`;
}

function timerReading(task, date) {
  const started = positive(task.timer?.startedAt);
  const elapsed = positive(task.timer?.elapsedMs) + (started ? Math.max(0, date - started) : 0);
  const limit = positive(task.timer?.limitMs);
  return { elapsed, limit, running: Boolean(started), reached: limit > 0 && elapsed >= limit };
}

function updateQueueMarks(marks, task, reached = false) {
  const done = task.status === 'done';
  const expired = done ? (task.completedAfterLimit ?? reached) : reached;
  marks.done.hidden = !done;
  marks.expired.hidden = !expired;
  marks.agent.hidden = done || expired || !task.apiResult;
}

// Tick existing text and progress nodes. Work state can arrive over the network without shifting focus.
function updateClocks(board) {
  const date = now(board);
  let running = false;
  for (const clock of board.clocks) {
    if (clock.kind === 'deadline' || (clock.group === 'queue' && clock.task.deadline)) {
      const { task } = clock;
      const done = task.status === 'done';
      const reached = (done ? (task.completedAt ?? date) : date) >= task.deadline.at;
      const expired = done ? (task.completedAfterLimit ?? reached) : reached;
      const remaining = Math.ceil(Math.max(0, task.deadline.at - date) / 1000) * 1000;
      running ||= !done && !reached;
      let caption = expired ? 'Срок истёк' : 'До срока';
      if (done) caption = expired ? 'Выполнено после срока' : 'Выполнено в срок';
      const display = done ? '' : readableTime(remaining);
      updateText(clock.display, display);
      if (clock.marks) {
        clock.display.dataset.state = expired ? 'reached' : 'on';
        updateText(clock.spoken, display ? `${caption}: ${display}` : caption);
        updateQueueMarks(clock.marks, task, reached);
      } else {
        clock.display.hidden = done;
        clock.line.dataset.state = expired ? 'reached' : 'on';
        updateText(clock.timerState, caption);
      }
      continue;
    }
    const timer = timerReading(clock.task, date);
    running ||= timer.running;
    const time = timer.limit ? Math.ceil(Math.max(0, timer.limit - timer.elapsed) / 1000) * 1000 : timer.elapsed;
    if (!clock.target) {
      updateText(clock.display, readableTime(time));
      const state = timer.reached ? 'reached' : timer.running ? 'on' : 'off';
      if (clock.display.dataset.state !== state) clock.display.dataset.state = state;
      const caption = timer.reached ? 'Лимит исчерпан' : timer.limit ? 'До лимита' : 'Отработано';
      updateText(clock.spoken, `${caption}: ${readableTime(time)}`);
      updateQueueMarks(clock.marks, clock.task, timer.reached);
      continue;
    }
    updateText(clock.display, readableTime(time));
    let status = 'Готов к запуску';
    if (timer.reached) status = timer.running ? 'Лимит достигнут · учёт идёт' : 'Лимит достигнут';
    else if (timer.running) status = 'Таймер идёт';
    else if (clock.task.status === 'done') status = 'Задача закрыта';
    else if (timer.elapsed) status = 'На паузе';
    updateText(clock.timerState, status);
    clock.line.dataset.state = timer.reached ? 'reached' : timer.running ? 'on' : 'off';
    updateText(clock.caption, timer.limit ? `Отработано ${readableTime(timer.elapsed)}` : 'Без лимита');
    clock.target.hidden = !timer.limit;
    if (timer.limit) {
      clock.target.max = timer.limit;
      clock.target.value = Math.min(timer.limit, timer.elapsed);
    }
  }
  if (running && !board.nextTick && board.root.isConnected && !board.root.closest('[hidden]')) {
    board.nextTick = window.setTimeout(() => {
      board.nextTick = 0;
      if (board.root.isConnected && !board.root.closest('[hidden]')) updateClocks(board);
    }, 350);
  }
}

function clearClockGroup(board, group) {
  board.clocks = board.clocks.filter((clock) => clock.group !== group);
}

function ownerName(board, task) {
  return board.people.find(({ id }) => id === task.ownerId)?.name
    ?? task.owner ?? 'Без исполнителя';
}

function agentExecutor(task) {
  const job = task?.apiJob;
  return job && (activeJobs.has(job.status) || (job.status === 'complete' && !task.ownerId)) ? job : null;
}

function executorName(board, task) {
  const agent = agentExecutor(task);
  return agent ? `${agent.agentName} · агент` : ownerName(board, task);
}

function comingTasks(board) {
  const query = board.search.value.trim().toLocaleLowerCase('ru');
  return board.tasks.filter((task) =>
    (!board.stage || task.status === board.stage) &&
    (board.filter !== 'mine' || task.ownerId === board.playerId) &&
    (board.filter !== 'branch' || task.ownerId === board.playerId || board.targetIds.has(task.ownerId)) &&
    (board.filter !== 'unassigned' || (!task.ownerId && !agentExecutor(task))) &&
    (!query || [task.title, task.brief, ownerName(board, task), executorName(board, task)]
      .some((value) => value?.toLocaleLowerCase('ru').includes(query))));
}

function defaultQueueFilter(board) {
  if (board.manager) return 'all';
  return board.targets.length ? 'branch' : 'mine';
}

function resetQueueFilters(board, filter = 'all') {
  board.filter = filter;
  board.stage = '';
  board.search.value = '';
}

function filterQueue(board) {
  if (!comingTasks(board).some(({ id }) => id === board.selected)) rememberTask(board, null);
  render(board);
}

function renderQueue(board, tasks) {
  const queueKey = JSON.stringify([board.filter, board.stage, Boolean(board.search.value.trim()), board.selected,
    tasks.map((task) => [task.id, task.title, task.status, task.ownerId, executorName(board, task),
      ownerOffline(board, task), task.timer, task.deadline, task.completedAt, task.completedAfterLimit, Boolean(task.apiResult)])]);
  if (queueKey === board.queueKey) return;
  board.queueKey = queueKey;
  const focusedTask = document.activeElement?.dataset.boardTask;
  clearClockGroup(board, 'queue');
  const sections = queueOrder.map((status) => {
    const group = tasks.filter((task) => task.status === status);
    if (!group.length) return null;
    return node('section', { class: 'board-queue-group', 'data-board-state': status },
      node('h3', {}, node('span', { class: 'board-state-mark', 'aria-hidden': 'true' }), labels[status], node('span', {}, String(group.length))),
      node('ul', {}, ...group.map((task) => {
        const timer = node('span', { class: 'board-row-clock', 'aria-hidden': 'true' });
        const spoken = node('span', { class: 'board-visually-hidden' });
        const marks = Object.fromEntries(Object.entries(queueMarks).map(([state, [glyph, label]]) => [state,
          node('span', { class: 'board-row-mark', 'data-state': state, role: 'img', title: label, 'aria-label': label, hidden: '' }, glyph)]));
        if (task.deadline || task.timer) {
          timer.title = task.deadline ? 'До срока' : task.timer.limitMs ? 'До лимита' : 'Отработано';
          board.clocks.push({ group: 'queue', display: timer, spoken, marks, task });
        } else updateQueueMarks(marks, task);
        const choice = node('button', {
          type: 'button', 'data-board-task': task.id, class: 'board-row', 'aria-pressed': task.id === board.selected,
        },
        node('span', { class: 'board-row-text' },
          node('strong', {}, task.title),
          node('span', { class: 'board-row-owner' }, executorName(board, task), ownerOffline(board, task) ? ' · не в сети' : '')),
        node('span', { class: 'board-row-meta' },
          timer, spoken, ...Object.values(marks),
          node('span', { class: 'board-row-cue', 'aria-hidden': 'true' }, '›')));
        return node('li', {}, choice);
      })));
  }).filter(Boolean);
  const empty = node('p', { class: 'board-empty' },
    board.search.value.trim() ? 'По этому запросу ничего не нашлось.'
      : board.stage ? 'В этом статусе нет подходящих задач.'
      : board.filter === 'mine' ? (board.manager ? 'Пока нет задач на тебе.' : 'Твои задачи появятся здесь, когда начальник их назначит.')
      : board.filter === 'unassigned' ? 'У всех задач есть исполнители.' : 'На доске ещё нет задач.');
  board.queue.replaceChildren(...(sections.length ? sections : [empty]));
  if (focusedTask) findTaskControl(board, focusedTask)?.focus({ preventScroll: true });
}

function ownerOffline(board, task) {
  if (!task.ownerId || task.ownerId === board.playerId || agentExecutor(task)) return false;
  const person = board.people.find(({ id }) => id === task.ownerId);
  return !person || person.online === false;
}

function assignmentOptions(board, task) {
  const people = board.targets;
  const choices = board.manager ? [['', 'Без исполнителя']] : [];
  for (const { id, name, online } of people) {
    const label = id === board.playerId ? `${name} (я)` : online === false ? `${name} · не в сети` : name;
    choices.push([id, label]);
  }
  if (task?.ownerId && !people.some(({ id }) => id === task.ownerId)) {
    const owner = board.people.find(({ id }) => id === task.ownerId);
    const suffix = task.ownerId === board.playerId ? ' (я)' : ownerOffline(board, task) ? ' · не в сети' : '';
    choices.push([task.ownerId, `${owner?.name ?? task.owner ?? 'Исполнитель'}${suffix}`]);
  }
  return choices;
}

function canReassignTask(board, task) {
  return Boolean(task && (board.manager || board.targetIds.has(task.ownerId) ||
    (task.ownerId === board.playerId && board.targets.length > 0)));
}

function taskDeadline(board, task) {
  if (!task.deadline) return '';
  const { at } = task.deadline;
  const display = node('output', { class: 'board-clock', 'aria-label': 'До срока', 'aria-live': 'off' });
  const timerState = node('span', { class: 'board-timer-state' });
  const label = node('time', { datetime: new Date(at).toISOString() }, `${formatTaskDeadline(at)} · Астрахань`);
  const line = node('div', { class: 'board-time-line' }, display,
    node('div', { class: 'board-time-description' }, timerState, label));
  board.clocks.push({ group: 'detail', kind: 'deadline', task, display, timerState, line });
  return node('section', { class: 'board-timer', 'data-board-deadline': '' }, node('h3', {}, 'Срок задачи'), line);
}

function taskTimer(board, task, canWork) {
  if (!task.timer && (task.status === 'done' || !canWork)) return '';
  const { elapsed, limit, running } = timerReading(task, now(board));
  const timeHeading = node('h3', {}, 'Таймер задачи');
  const timerState = node('span', { class: 'board-timer-state' });
  const display = node('output', { class: 'board-clock', 'data-board-clock': '', 'aria-label': limit ? 'До лимита' : 'Отработано', 'aria-live': 'off' });
  const caption = node('span', { class: 'board-timer-caption' });
  const target = node('progress', { class: 'board-timer-progress', 'aria-label': 'Прогресс до лимита' });
  const line = node('div', { class: 'board-time-line' }, display,
    node('div', { class: 'board-time-description' }, timerState, caption));
  board.clocks.push({ group: 'detail', display, timerState, caption, line, target, task });

  const timerActions = node('div', { class: 'board-timer-actions' });
  if (canWork && !running) {
    const input = node('input', {
      type: 'number', min: '1', step: '1',
      placeholder: 'Без лимита', value: limit ? String(Math.round(limit / 60000)) : '',
      'data-board-control': 'minutes', inputmode: 'numeric', 'data-board-request': '',
    });
    if (task.status !== 'done') timerActions.append(field('Лимит, мин', input),
      requestButton(elapsed ? 'Продолжить' : 'Запустить', 'start', 'board-button-primary'));
  } else if (canWork) {
    timerActions.append(requestButton('Пауза', 'pause', 'board-button-primary'));
  }
  if (canWork && (elapsed || running)) timerActions.append(button('Сбросить', 'request-reset', 'board-button-quiet'));
  const reset = node('div', { class: 'board-reset', hidden: '' },
    node('span', {}, 'Обнулить время этой задачи?'),
    requestButton('Обнулить', 'confirm-reset'), button('Отмена', 'cancel-reset', 'board-button-quiet'));

  return node('section', { class: 'board-timer' }, timeHeading, line, target, timerActions, reset, feedbackAnchor('timer'));
}

function taskHistory(task, expanded) {
  if (!Array.isArray(task.history) || !task.history.length) return '';
  const entries = [...task.history].reverse().map(({ type, at, actor, detail }) => {
    const verb = historyKinds[type] ?? 'Изменение';
    const date = positive(at);
    return node('li', {},
      node('span', { class: 'board-history-event' }, verb, actor ? ` · ${actor}` : ''),
      date ? node('time', { datetime: new Date(date).toISOString() }, timeFormatter.format(date)) : '',
      detail ? node('span', { class: 'board-history-note' }, detail) : '');
  });
  const section = node('section', { class: 'board-history', 'data-board-history': '' },
    node('h3', {}, 'История задачи'), node('ol', {}, ...entries.slice(0, 4)));
  if (entries.length > 4) {
    const more = node('details', { class: 'board-history-more' },
      node('summary', { 'data-board-focus': 'history' }, `Ещё записей: ${entries.length - 4}`), node('ol', {}, ...entries.slice(4)));
    more.open = Boolean(expanded);
    section.append(more);
  }
  return section;
}

function editTaskForm(board, task) {
  if (board.editing !== task.id) return '';
  const { title, brief } = board.editDraft;
  return node('form', { class: 'board-task-edit', 'data-board-edit': '' },
    field('Название задачи', node('input', {
      name: 'title', maxlength: '86', required: '', value: title, 'data-board-control': 'edit-title', 'data-board-request': '',
    })),
    field('Что нужно сделать', node('textarea', {
      name: 'brief', rows: '3', maxlength: '1000', placeholder: 'Опиши действие и ожидаемый результат',
      'data-board-control': 'edit-brief', 'data-board-request': '',
    }, brief)),
    node('div', { class: 'board-composer-actions' },
      node('button', { type: 'submit', class: 'board-button board-button-primary', 'data-board-action': 'save-edit', 'data-board-request': '' }, 'Сохранить задачу'),
      button('Отмена', 'cancel-edit', 'board-button-quiet')));
}

function agentChoices(board) {
  const busy = new Set(board.tasks.filter(({ apiJob }) => activeJobs.has(apiJob?.status)).map(({ apiJob }) => apiJob.agentId));
  return board.agents.filter(({ kind, mode, provider, providerReady, id }) =>
    kind === 'api' && mode === 'active' && provider && providerReady && !busy.has(id))
    .map(({ id, name }) => [id, name]);
}

function agentSetupLink() {
  const url = new URL(location.href);
  url.searchParams.set('view', 'agents');
  url.searchParams.delete('task');
  return node('a', { class: 'api-link-button', href: url.pathname + url.search + url.hash, 'data-board-agent-setup': '' }, 'Настроить подключение');
}

function agentConversation(task, canWork) {
  const turns = task.agentChat ?? [];
  if (!turns.length) return '';
  return node('ol', { class: 'board-chat', 'aria-label': 'Диалог по задаче' }, ...turns.map((turn) => {
    const user = node('div', { class: 'board-chat-user' }, node('strong', {}, 'Ты'), node('p', {}, turn.prompt));
    const agent = turn.reply ? node('div', { class: 'board-chat-agent', 'data-board-chat-reply': '' },
      node('strong', {}, turn.agentName), node('p', {}, turn.reply)) : null;
    if (agent && turn.report) {
      const link = button('Скачать отчёт (.md)', 'agent-download', 'board-button-quiet board-chat-file');
      link.dataset.agentTurn = turn.id;
      agent.append(link);
    }
    if (agent && turn.proposal && turn.proposal.status !== 'applied') {
      const { id, status, preview } = turn.proposal;
      const heading = status === 'pending' ? 'Проверь перед подтверждением' : 'Предложение отклонено';
      const changes = node('div', { class: 'board-chat-proposal', 'data-proposal-status': status },
        node('h4', {}, heading), node('ol', {}, ...preview.map(({ text, effect, detail }) => node('li', {},
          node('strong', {}, text), effect ? node('small', {}, effect) : '', detail ? node('p', {}, detail) : ''))));
      if (canWork && status === 'pending') {
        const confirm = requestButton('Подтвердить изменения', 'agent-confirm', 'board-button-primary');
        const discard = requestButton('Отклонить', 'agent-discard', 'board-button-quiet');
        confirm.dataset.agentTurn = discard.dataset.agentTurn = id;
        changes.append(node('div', { class: 'board-agent-controls' }, confirm, discard));
      }
      agent.append(changes);
    }
    const completed = turn.completion?.lines ?? (turn.proposal?.status === 'applied'
      ? turn.proposal.preview.map(({ text, effect }) => [text, effect].filter(Boolean).join('. ')) : null);
    const completion = completed ? node('div', {
      class: 'board-chat-agent board-chat-completion', 'data-proposal-status': 'applied', 'data-board-chat-completion': '', role: 'status',
    }, node('strong', {}, turn.agentName), node('p', {}, 'Готово. Изменения применены.'),
    node('ul', {}, ...completed.map((line) => node('li', {}, line)))) : '';
    return node('li', { class: 'board-chat-turn', 'data-chat-turn': turn.id }, user, agent ?? '', completion);
  }));
}

function agentChatForm(board, task, choices) {
  const agentId = task.agentChat?.at(-1)?.agentId ?? task.apiJob?.agentId;
  const prompt = node('textarea', { name: 'message', rows: '2', maxlength: '1200', required: '',
    placeholder: 'Уточни запрос или попроси отчёт', 'data-board-control': 'chat-message', 'data-board-request': '' });
  prompt.value = board.chatDrafts.get(task.id) ?? '';
  const select = selector('chat-agent', [['', 'Выбери агента'], ...choices], choices.some(([id]) => id === agentId) ? agentId : '');
  select.required = true;
  return node('form', { class: 'board-chat-form', 'data-board-chat-form': '' },
    field('Сообщение агенту', prompt), node('div', { class: 'board-agent-controls' }, field('Агент', select),
      node('button', { type: 'submit', class: 'board-button board-button-primary', 'data-board-request': '' }, 'Отправить сообщение')));
}

function downloadAgentReport(task, id) {
  const report = task.agentChat?.find((turn) => turn.id === id)?.report;
  if (!report) return;
  const url = URL.createObjectURL(new Blob([report.text], { type: 'text/markdown;charset=utf-8' }));
  const link = node('a', { href: url, download: report.filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function sendChatMessage(board, form) {
  const taskId = board.selected;
  const agentId = form.querySelector('[data-board-control="chat-agent"]').value;
  const message = form.elements.message.value.trim();
  if (!taskId || !agentId || !message) return notice(board, 'Выбери агента и напиши сообщение.', true, 'transfer');
  const draft = form.elements.message.value;
  const saved = await mutate(board, 'agent-chat', { taskId, agentId, message }, 'Сообщение отправлено.');
  if (!saved || board.chatDrafts.get(taskId) !== draft) return;
  board.chatDrafts.delete(taskId);
  if (board.selected === taskId) {
    const prompt = board.detail.querySelector('[data-board-control="chat-message"]');
    if (prompt) prompt.value = '';
  }
}

function apiWork(board, task, canWork, canManage, choices, runs, expanded) {
  const maySend = canWork && task.status !== 'done';
  const hasDialogue = Boolean(task.agentChat?.length || task.apiJob || task.apiResult);
  if (!maySend && !hasDialogue && !runs.length) return '';
  const section = node('details', { class: 'board-api-result', 'data-board-dispatch': '' },
    node('summary', { 'data-board-focus': 'dispatch' }, hasDialogue ? 'Диалог с агентом' : maySend ? 'Передать агенту' : 'Работа агента'),
    feedbackAnchor('transfer'));
  section.open = expanded ?? Boolean(task.apiJob || runs.length);
  const job = task.apiJob;
  const directActive = activeJobs.has(job?.status);
  if (task.apiJob) {
    section.append(node('p', { class: 'api-status', 'data-status': job.status },
      `${job.agentName} · ${apiJobLabels[job.status] ?? job.status}`));
    if (job.error) section.append(node('p', { class: 'api-job-error' }, job.error));
    if (canWork && directActive) section.append(requestButton('Отменить передачу', 'cancel-agent-task'));
  }
  if (task.apiResult) {
    const result = task.apiResult;
    const caption = result.jobId === task.apiJob?.id ? 'Ответ API-агента' : 'Предыдущий ответ';
    if (result.usage) section.append(node('p', { class: 'muted' }, `${result.usage.model} · ${usageLabel(result.usage)}`));
    if (result.text && !task.agentChat?.some(({ id }) => id === result.jobId)) {
      section.append(node('details', { 'data-board-api-answer': '' },
        node('summary', {}, caption), node('pre', {}, result.text)));
    }
  }
  section.append(agentConversation(task, canWork));
  const stages = { draft: 'Готовит черновик', review: 'Черновик на проверке', complete: 'Проверка завершена', cancelled: 'Передача отменена' };
  for (const run of runs) {
    section.append(node('details', { class: 'board-agent-thread' }, node('summary', {}, stages[run.stage]),
      ...run.messages.map(({ from, text }) => node('div', {}, node('strong', {}, board.agents.find(({ id }) => id === from)?.name ?? 'Агент'),
        node('pre', {}, text)))));
  }
  if (!canWork || directActive) return section;
  if (board.demo) {
    section.append(node('p', {}, 'Для передачи задач агентам нужна общая комната.'), agentSetupLink());
    return section;
  }
  const placeholder = [['', 'Выбери агента']];
  if (hasDialogue && choices.length) {
    section.append(agentChatForm(board, task, choices));
  } else if (maySend && !task.brief?.trim()) {
    section.append(node('p', {}, canManage ? 'Добавь описание задачи перед отправкой.' : 'Попроси руководителя добавить описание задачи.'));
    if (canManage) section.append(button('Добавить описание', 'edit-description', 'board-button-quiet'));
  } else if (maySend && choices.length) {
    section.append(node('div', { class: 'board-agent-controls', 'data-board-agent-send': '' },
      field('Агент', selector('dispatch-agent', [...placeholder, ...choices], '')),
      requestButton('Отправить задачу', 'send-agent-task', 'board-button-primary')));
  } else {
    const message = board.manager ? 'Сейчас нет доступного API-агента.' : 'Сейчас нет доступного API-агента. Подключение настраивает начальник отдела.';
    section.append(node('p', {}, message));
    if (board.manager) section.append(agentSetupLink());
  }
  return section;
}

function renderDetail(board, task) {
  // A room update may arrive between pressing a card button and releasing it.
  if (board.pressedDetail && board.pressedDetail.taskId === task?.id) return;
  const canManage = Boolean(task) && (board.manager || board.targetIds.has(task.ownerId));
  const canWork = Boolean(task) && !board.joining && (canManage || task.ownerId === board.playerId);
  const canReassign = canReassignTask(board, task);
  const choices = task ? agentChoices(board) : [];
  const runs = task ? board.runs.filter(({ taskId }) => taskId === task.id) : [];
  const currentJob = task?.apiJob;
  const delegated = Boolean(agentExecutor(task));
  const agentValue = delegated ? `${agentPrefix}${currentJob.agentId}` : '';
  const canSend = canWork && !board.demo && task.status !== 'done' && !activeJobs.has(currentJob?.status)
    && !runs.some(({ stage }) => stage === 'draft' || stage === 'review');
  const agentOptions = canSend ? agentExecutors(choices) : [];
  if (delegated && !agentOptions.some(([id]) => id === agentValue)) agentOptions.unshift([agentValue, currentJob.agentName]);
  const assignment = canReassign ? assignmentOptions(board, task) : task ? [[task.ownerId ?? '', ownerName(board, task)]] : [];
  const ownerValue = agentValue || task?.ownerId || '';
  const editing = canManage && task.id === board.editing;
  const signature = JSON.stringify([task ?? null, canManage, canReassign, board.manager, canWork, assignment.map(([id]) => id), editing,
    choices, runs, board.demo]);
  if (board.detailKey === signature) {
    // Keep the assignment control mounted when colleagues come online or rename themselves.
    const owner = board.detail.querySelector('[data-board-control="owner"]');
    if (owner) {
      assignment.forEach(([, label], index) => updateText(owner.options[index], label));
      const responsible = board.detail.querySelector('[data-board-responsible]');
      if (responsible) updateText(responsible, `Ответственный: ${ownerName(board, task)}`);
    }
    return;
  }
  board.detailKey = signature;
  const previous = board.detail.dataset.taskId;
  const focused = document.activeElement;
  const restoring = task?.id === previous && board.detail.contains(focused);
  const focusControl = restoring ? focused.dataset.boardControl : undefined;
  const focusAction = restoring ? focused.dataset.boardAction : undefined;
  const focusAnchor = restoring ? focused.dataset.boardFocus : undefined;
  const value = focusControl === 'minutes' ? focused.value : undefined;
  const resetVisible = restoring && board.detail.querySelector('.board-reset')?.hidden === false;
  const menuOpen = previous === task?.id && board.detail.querySelector('.board-actions-menu')?.open;
  const historyExpanded = previous === task?.id && board.detail.querySelector('.board-history-more')?.open;
  const apiExpanded = previous === task?.id && board.detail.querySelector('[data-board-api-answer]')?.open;
  const jobId = task?.apiJob?.id ?? '';
  const dispatchOpen = previous === task?.id && board.detail.dataset.jobId === jobId
    ? board.detail.querySelector('[data-board-dispatch]')?.open : undefined;
  const dispatchValues = previous === task?.id ? ['dispatch-agent', 'chat-agent'].map((key) =>
    [key, board.detail.querySelector(`[data-board-control="${key}"]`)?.value]) : [];
  clearClockGroup(board, 'detail');
  board.detail.dataset.taskId = task?.id ?? '';
  board.detail.dataset.jobId = jobId;
  if (!task) {
    board.detail.replaceChildren(button('К списку задач', 'back', 'board-button-quiet board-back'),
      node('p', { class: 'board-empty' }, 'Открой задачу из списка, чтобы посмотреть её карточку.'));
    return;
  }

  const heading = node('h2', { tabindex: '-1', 'data-board-detail-title': '' }, task.title);
  const removal = button('Удалить задачу', 'request-delete', 'board-button-danger');
  removal.setAttribute('aria-haspopup', 'dialog');
  const menu = node('details', { class: 'board-actions-menu' },
    node('summary', { 'data-board-focus': 'actions' }, 'Действия'),
    node('div', { class: 'board-actions-options' },
      button('Скопировать ссылку на задачу', 'task-link', 'board-button-quiet'), canManage ? removal : ''));
  menu.open = Boolean(menuOpen);
  const controls = node('div', { class: 'board-detail-tools' }, canManage ? button('Редактировать', 'edit', 'board-button-quiet') : '', menu);
  const top = node('header', { class: 'board-detail-heading' }, button('К списку задач', 'back', 'board-button-quiet board-back'),
    node('div', { class: 'board-detail-bar' }, heading, editing ? '' : controls));
  const brief = node('section', { class: 'board-description' }, node('h3', {}, 'Что нужно сделать'),
    task.brief?.trim() ? node('p', { class: 'board-brief' }, task.brief)
      : canManage ? button('Добавить описание', 'edit-description', 'board-button-quiet')
        : node('p', { class: 'board-brief' }, 'Описание ещё не добавлено.'));
  const owner = selector('owner', [], '');
  executorOptions(owner, assignment, agentOptions, ownerValue);
  owner.dataset.assignedValue = ownerValue;
  const executor = canReassign || canSend && agentOptions.length
    ? field('Исполнитель', owner)
    : node('div', { class: 'board-field' }, 'Исполнитель', node('strong', {}, delegated ? currentJob.agentName : ownerName(board, task)));
  if (delegated && task.ownerId) executor.append(node('small', { 'data-board-responsible': '' }, `Ответственный: ${ownerName(board, task)}`));
  const metadata = node('div', { class: 'board-metadata', 'data-board-state': task.status },
    canWork ? field('Статус', selector('status', taskStates.map((key) => [key, labels[key]]), task.status))
      : node('div', { class: 'board-field' }, 'Статус', node('strong', {}, labels[task.status])),
    executor);
  const actions = node('div', { class: 'board-work-actions' });
  if (board.manager && board.playerId && !task.ownerId && task.status !== 'done') {
    actions.append(requestButton('Взять себе', 'claim-task', task.status === 'todo' ? 'board-button-primary' : ''));
  }
  if (canWork && task.status === 'doing') actions.append(requestButton('Отметить готовой', 'complete-task', 'board-button-primary'));
  if (canWork && task.status === 'done') actions.append(requestButton('Вернуть в работу', 'reopen-task'));
  if (canWork && task.status === 'todo' && task.ownerId) actions.append(requestButton('Начать работу', 'reopen-task', 'board-button-primary'));
  board.detail.replaceChildren(top, ...(editing ? [editTaskForm(board, task), feedbackAnchor('detail')]
    : [brief, metadata, actions, feedbackAnchor('detail'),
      taskDeadline(board, task), apiWork(board, task, canWork, canManage, choices, runs, dispatchOpen), taskTimer(board, task, canWork),
      taskHistory(task, historyExpanded)]));
  if (apiExpanded) board.detail.querySelector('[data-board-api-answer]')?.setAttribute('open', '');
  for (const [key, selected] of dispatchValues) {
    const control = board.detail.querySelector(`[data-board-control="${key}"]`);
    if (selected && control && [...control.options].some(({ value }) => value === selected)) control.value = selected;
  }

  if (resetVisible) board.detail.querySelector('.board-reset').hidden = false;
  if (focusControl) {
    const restored = board.detail.querySelector(`[data-board-control="${focusControl}"]`);
    if (restored && value !== undefined) restored.value = value;
    restored?.focus({ preventScroll: true });
  } else if (focusAction) {
    const restored = board.detail.querySelector(`[data-board-action="${focusAction}"]`);
    const opposite = focusAction === 'pause' ? 'start' : focusAction === 'start' ? 'pause' : null;
    (restored ?? (opposite ? board.detail.querySelector(`[data-board-action="${opposite}"]`) : null) ?? heading)
      .focus({ preventScroll: true });
  } else if (focusAnchor) board.detail.querySelector(`[data-board-focus="${focusAnchor}"]`)?.focus({ preventScroll: true });
}

function findTaskControl(board, id) {
  return [...board.queue.querySelectorAll('[data-board-task]')].find((item) => item.dataset.boardTask === id);
}

function taskUrl(id) {
  const url = new URL(location.href);
  url.searchParams.set('view', 'board');
  if (id) url.searchParams.set('task', id);
  else url.searchParams.delete('task');
  return url;
}

function rememberTask(board, id) {
  const url = taskUrl(id);
  board.linkApplied = id ?? null;
  if (url.href !== location.href) history.replaceState(history.state, '', url.href);
}

function reflectPending(board) {
  for (const field of board.root.querySelectorAll('[data-board-request]')) field.disabled = Boolean(board.pending);
  board.root.dataset.boardPending = String(Boolean(board.pending));
}

function restoreMutationFocus(board, original) {
  if (document.activeElement !== document.body || !board.root.contains(original)) return;
  original.focus({ preventScroll: true });
}

function render(board, openLinkedTask = false) {
  if (board.timerNotice) {
    const updated = board.tasks.find(({ id }) => id === board.timerNotice.id);
    if (JSON.stringify(updated?.timer ?? null) !== board.timerNotice.snapshot) notice(board, '');
  }
  const requested = new URLSearchParams(location.search).get('task');
  const requestedTask = requested && board.tasks.find(({ id }) => id === requested);
  if (requested === null) board.linkApplied = null;
  else if (!requestedTask && !board.joining) {
    rememberTask(board, null);
    board.root.dataset.boardMobile = 'list';
    if (board.pending !== 'task-delete') notice(board, 'Задача по этой ссылке больше недоступна.', true, 'header');
  } else if ((openLinkedTask || requested !== board.linkApplied) && requestedTask) {
    board.selected = requested;
    const inMyQueue = requestedTask.ownerId === board.playerId || board.targetIds.has(requestedTask.ownerId);
    resetQueueFilters(board, inMyQueue ? defaultQueueFilter(board) : 'all');
    board.linkApplied = requested;
    if (narrowBoard.matches) board.root.dataset.boardMobile = 'detail';
  }
  const tasks = comingTasks(board);
  if (!tasks.some((task) => task.id === board.selected)) {
    board.selected = queueOrder.map((status) => tasks.find((task) => task.status === status)).find(Boolean)?.id ?? null;
  }
  const total = board.tasks.length;
  const done = board.tasks.filter(({ status }) => status === 'done').length;
  const live = board.tasks.filter((task) => positive(task.timer?.startedAt)).length;
  board.counts.textContent = `${done} из ${total} готово`;
  board.countBar.max = Math.max(1, total);
  board.countBar.value = done;
  board.live.textContent = live ? `Таймеры: ${live}` : '';
  board.live.hidden = !live;
  const canCreate = board.manager || board.targets.length > 0;
  board.addButton.hidden = !canCreate;
  if (!canCreate && !board.composer.hidden) compose(board, false);
  const owners = board.manager ? assignmentOptions(board) : [['', 'Выбери исполнителя'], ...assignmentOptions(board)];
  const agents = board.manager && !board.demo ? agentExecutors(agentChoices(board)) : [];
  const previous = board.composerOwner.value;
  if (board.manager && selectedAgent(previous) && !agents.some(([id]) => id === previous)) {
    // Keep an explicit selection on the form if an agent goes busy before submit.
    agents.push([previous, board.composerOwner.selectedOptions[0].textContent]);
  }
  const ownerSignature = JSON.stringify([owners, agents]);
  if (board.composerOwner.dataset.options !== ownerSignature) {
    executorOptions(board.composerOwner, owners, agents, previous);
    board.composerOwner.dataset.options = ownerSignature;
  }
  updateComposerAction(board);
  updateText(board.intro, board.manager ? 'Выбери задачу из списка или создай новую.'
    : canCreate ? 'Создавай задачи и распределяй их среди подчинённых своей ветки.' : 'Открой назначенную задачу, чтобы начать работу.');
  for (const control of board.filters.querySelectorAll('button')) {
    control.setAttribute('aria-pressed', String(control.dataset.boardFilter === board.filter));
    if (control.dataset.boardFilter === 'mine') control.hidden = !board.playerId;
    if (control.dataset.boardFilter === 'branch') control.hidden = board.manager || !board.targets.length;
  }
  for (const control of board.stages) {
    const stage = control.dataset.boardStage;
    control.setAttribute('aria-pressed', String(stage === board.stage));
    updateText(control.querySelector('strong'), String(stage ? board.tasks.filter(({ status }) => status === stage).length : total));
  }
  renderQueue(board, tasks);
  renderDetail(board, board.tasks.find(({ id }) => id === board.selected));
  placeFeedback(board);
  reflectPending(board);
  updateClocks(board);
}

async function mutate(board, action, payload, success) {
  if (board.pending) return false;
  const reportFailure = 'Не удалось сохранить изменение. Попробуй ещё раз.';
  const originalFocus = document.activeElement;
  const focusControl = board.detail.contains(originalFocus) ? originalFocus.dataset.boardControl : undefined;
  const focusAction = board.detail.contains(originalFocus) ? originalFocus.dataset.boardAction : undefined;
  const selectedAtRequest = board.selected;
  const place = action === 'agent-write-task' || action === 'task-add' || action === 'task-delete' ? 'header'
    : action.startsWith('agent-') ? 'transfer' : action === 'task-timer' ? 'timer' : 'detail';
  board.pending = action;
  reflectPending(board);
  try {
    const result = await board.action(action, payload);
    if (result === false) throw new Error(reportFailure);
    notice(board, success, false, place);
    if (action === 'task-timer') {
      const current = board.tasks.find(({ id }) => id === payload.id);
      board.timerNotice = { id: payload.id, snapshot: JSON.stringify(current?.timer ?? null) };
    }
    return result ?? true;
  } catch (error) {
    notice(board, error?.message || reportFailure, true, place);
    board.detailKey = '';
    return false;
  } finally {
    board.pending = '';
    render(board);
    if (document.activeElement === document.body && selectedAtRequest === board.selected && (focusControl || focusAction)) {
      const opposite = focusAction === 'pause' ? 'start' : focusAction === 'start' ? 'pause' : null;
      const target = focusControl ? board.detail.querySelector(`[data-board-control="${focusControl}"]`)
        : board.detail.querySelector(`[data-board-action="${focusAction}"]`)
          ?? (opposite ? board.detail.querySelector(`[data-board-action="${opposite}"]`) : null);
      const owner = focusAction === 'claim-task' ? board.detail.querySelector('[data-board-control="owner"]') : null;
      (target ?? owner ?? board.detail.querySelector('[data-board-detail-title]'))?.focus({ preventScroll: true });
    } else {
      restoreMutationFocus(board, originalFocus);
    }
  }
}

function compose(board, open) {
  board.composer.hidden = !open;
  board.addButton.setAttribute('aria-expanded', String(open));
  if (open) board.composer.elements.title.focus();
  else board.addButton.focus({ preventScroll: true });
}

function showTaskOnNarrowBoard(board) {
  if (!narrowBoard.matches) return;
  board.root.dataset.boardMobile = 'detail';
  board.detail.querySelector('[data-board-detail-title]')?.focus();
}

function backToQueue(board) {
  board.root.dataset.boardMobile = 'list';
  rememberTask(board, null);
  (findTaskControl(board, board.selected) ?? board.filters.querySelector('button'))?.focus();
}

function titleFrom(form) {
  const values = new FormData(form);
  return {
    title: String(values.get('title')).replace(/\s+/gu, ' ').trim(),
    brief: String(values.get('brief')).trim(),
  };
}

function updateComposerAction(board) {
  const sending = Boolean(selectedAgent(board.composerOwner.value));
  board.composerOwner.required = !board.manager;
  board.composer.elements.brief.required = sending;
  board.composer.querySelector('[type="submit"]').textContent = sending ? 'Создать и передать агенту' : 'Добавить на доску';
}

async function createTask(board) {
  if (board.pending) return;
  const { title, brief } = titleFrom(board.composer);
  if (!title) {
    notice(board, 'Введи название задачи.', true, 'header');
    return;
  }
  const former = new Set(board.tasks.map(({ id }) => id));
  const agentId = selectedAgent(board.composerOwner.value);
  const added = agentId
    ? await mutate(board, 'agent-write-task', { title, brief, agentId }, '')
    : await mutate(board, 'task-add', { title, brief, ownerId: board.composerOwner.value || null }, 'Задача добавлена.');
  if (added) {
    const created = added.task ?? board.tasks.find(({ id, title: label }) => !former.has(id) && label === title);
    if (created) {
      board.selected = created.id;
      resetQueueFilters(board, defaultQueueFilter(board));
      rememberTask(board, created.id);
    }
    board.composer.reset();
    compose(board, false);
    render(board);
    showTaskOnNarrowBoard(board);
  }
}

function beginEdit(board, task, fieldName = 'title') {
  if (board.editing !== task.id) {
    board.editing = task.id;
    board.editDraft = { title: task.title, brief: task.brief ?? '' };
    render(board);
  }
  board.detail.querySelector(`[data-board-control="edit-${fieldName}"]`)?.focus();
}

function endEdit(board) {
  board.editing = null;
  board.editDraft = null;
  render(board);
  board.detail.querySelector('[data-board-action="edit"]')?.focus({ preventScroll: true });
}

function confirmTaskRemoval(board, task) {
  if (board.pending || board.deleteDialog.open) return;
  board.deleteTarget = task.id;
  board.deleteName.textContent = task.title;
  board.deleteError.textContent = '';
  board.deleteDialog.showModal();
}

async function removeTask(board) {
  const id = board.deleteTarget;
  if (!id || board.pending) return;
  board.deleteError.textContent = '';
  if (!await mutate(board, 'task-delete', { id }, 'Задача удалена.')) {
    board.deleteError.textContent = board.feedback.textContent;
    board.deleteConfirm.focus();
    return;
  }
  board.deleteDialog.close();
  board.root.dataset.boardMobile = 'list';
  if (!board.root.closest('[hidden]')) (findTaskControl(board, board.selected) ?? board.addButton).focus();
}

async function saveTask(board, form) {
  if (board.pending || !board.editing) return;
  const values = titleFrom(form);
  if (!values.title) {
    notice(board, 'Введи название задачи.', true, 'detail');
    return;
  }
  if (await mutate(board, 'task-edit', { id: board.editing, ...values }, 'Задача обновлена.')) endEdit(board);
}

function timerAction(board, task, operation) {
  const input = board.detail.querySelector('[data-board-control="minutes"]');
  const payload = { id: task.id, operation };
  if (operation === 'start' && input) {
    if (!input.reportValidity()) return;
    if (input.value) payload.minutes = input.valueAsNumber;
  }
  const feedback = { start: 'Таймер запущен.', pause: 'Таймер на паузе.', reset: 'Время обнулено.' };
  void mutate(board, 'task-timer', payload, feedback[operation]);
}

async function copyTaskLink(board, task) {
  const url = taskUrl(task.id);
  try {
    await navigator.clipboard.writeText(url.href);
    notice(board, 'Ссылка на задачу скопирована.');
  } catch {
    rememberTask(board, task.id);
    notice(board, 'Ссылка появилась в адресной строке браузера.');
  }
}

function activate(board, event) {
  const target = event.target.closest('button');
  if (!target || !board.root.contains(target)) return;
  const { boardTask, boardFilter, boardAction, boardStage } = target.dataset;
  if (boardTask) {
    board.selected = boardTask;
    notice(board, '');
    rememberTask(board, boardTask);
    render(board);
    showTaskOnNarrowBoard(board);
    return;
  }
  if (boardFilter) {
    board.filter = boardFilter;
    filterQueue(board);
    return;
  }
  if (boardStage !== undefined) {
    board.stage = boardStage;
    if (narrowBoard.matches && board.root.dataset.boardMobile === 'detail') {
      board.root.dataset.boardMobile = 'list';
      rememberTask(board, null);
    }
    filterQueue(board);
    return;
  }
  if (boardAction === 'compose') return compose(board, board.composer.hidden);
  if (boardAction === 'cancel-compose') return compose(board, false);
  if (boardAction === 'back') return backToQueue(board);
  if (boardAction === 'cancel-delete') return board.deleteDialog.close();
  if (boardAction === 'confirm-delete') return void removeTask(board);

  const task = board.tasks.find(({ id }) => id === board.selected);
  if (!task) return;
  if (boardAction === 'edit') return beginEdit(board, task);
  if (boardAction === 'edit-description') return beginEdit(board, task, 'brief');
  if (boardAction === 'cancel-edit') return endEdit(board);
  if (boardAction === 'request-delete') return confirmTaskRemoval(board, task);
  if (boardAction === 'task-link') return void copyTaskLink(board, task);
  if (boardAction === 'agent-download') return downloadAgentReport(task, target.dataset.agentTurn);
  if (boardAction === 'agent-confirm' || boardAction === 'agent-discard') {
    const success = boardAction === 'agent-confirm' ? 'Изменения применены.' : 'Предложение отклонено.';
    return void mutate(board, boardAction, { taskId: task.id, proposalId: target.dataset.agentTurn }, success);
  }
  if (boardAction === 'send-agent-task') {
    const agentId = board.detail.querySelector('[data-board-control="dispatch-agent"]').value;
    if (!agentId) return notice(board, 'Выбери агента.', true, 'transfer');
    return void mutate(board, 'agent-send-task', { taskId: task.id, agentId }, 'Задача передана агенту.');
  }
  if (boardAction === 'cancel-agent-task') {
    return void mutate(board, 'agent-cancel-task', { taskId: task.id, jobId: task.apiJob.id }, 'Передача отменена.');
  }
  if (boardAction === 'complete-task' || boardAction === 'reopen-task') {
    const status = boardAction === 'complete-task' ? 'done' : 'doing';
    void mutate(board, 'task-status', { id: task.id, status }, 'Статус изменён.');
    return;
  }
  if (boardAction === 'claim-task') {
    if (!task.ownerId && task.status !== 'done') void mutate(board, 'task-claim', { id: task.id }, 'Задача назначена тебе.');
    return;
  }
  if (boardAction === 'start' || boardAction === 'pause') return timerAction(board, task, boardAction);
  if (boardAction === 'request-reset' || boardAction === 'cancel-reset') {
    const reset = board.detail.querySelector('.board-reset');
    reset.hidden = boardAction === 'cancel-reset';
    (reset.hidden ? board.detail.querySelector('[data-board-action="request-reset"]')
      : board.detail.querySelector('[data-board-action="confirm-reset"]')).focus({ preventScroll: true });
    return;
  }
  if (boardAction === 'confirm-reset') return timerAction(board, task, 'reset');

}

function setup(root, action) {
  const addButton = button('Новая задача', 'compose', 'board-button-primary');
  addButton.setAttribute('aria-controls', `${root.id || 'shift-board'}-composer`);
  addButton.setAttribute('aria-expanded', 'false');
  const composerOwner = selector('new-owner', [], '');
  const composer = node('form', { class: 'board-composer', id: addButton.getAttribute('aria-controls'), 'data-board-composer': '', hidden: '' },
    field('Название', node('input', { name: 'title', maxlength: '86', required: '', autocomplete: 'off', 'data-board-request': '' })),
    field('Что нужно сделать', node('textarea', { name: 'brief', rows: '2', maxlength: '1000',
      placeholder: 'Опиши действие и ожидаемый результат', 'data-board-request': '' })),
    field('Исполнитель новой задачи', composerOwner),
    node('div', { class: 'board-composer-actions' },
      node('button', { type: 'submit', class: 'board-button board-button-primary', 'data-board-request': '' }, 'Добавить на доску'),
      button('Отмена', 'cancel-compose', 'board-button-quiet')));
  const counts = node('span', { class: 'board-count', 'data-board-count': '' });
  const intro = node('p', { class: 'board-intro' });
  const countBar = node('progress', { class: 'board-count-bar', 'aria-label': 'Доля готовых задач' });
  const live = node('span', { class: 'board-live', hidden: '' });
  const stages = ['', 'todo', 'doing', 'done'].map((stage) =>
    node('button', { type: 'button', 'data-board-stage': stage, 'data-board-state': stage, 'aria-pressed': 'false' },
      node('span', {}, labels[stage] ?? 'Все статусы'), node('strong', {}, '0')));
  const search = node('input', { type: 'search', class: 'board-search', placeholder: 'Название, описание или имя',
    'aria-label': 'Найти задачу', autocomplete: 'off' });
  const boardFilters = node('nav', { class: 'board-filters', 'aria-label': 'Фильтр задач' },
    ...filters.map(([id, title]) => node('button', { type: 'button', 'data-board-filter': id, 'aria-pressed': 'false' }, title)));
  const queue = node('div', { class: 'board-queue' });
  const detail = node('article', { class: 'board-detail', 'data-board-detail': '', 'aria-label': 'Выбранная задача' });
  const feedback = node('p', { class: 'board-feedback', role: 'status', 'data-board-feedback': '' });
  const feedbackHeader = feedbackAnchor('header');
  feedbackHeader.append(feedback);
  const deleteName = node('strong', { class: 'board-delete-name', id: 'board-delete-name' });
  const deleteError = node('p', { class: 'board-delete-error', role: 'status' });
  const deleteConfirm = requestButton('Удалить', 'confirm-delete', 'board-button-danger');
  const deleteCancel = requestButton('Отмена', 'cancel-delete');
  deleteCancel.autofocus = true;
  const deleteDialog = node('dialog', { class: 'board-delete-dialog', 'aria-labelledby': 'board-delete-heading',
    'aria-describedby': 'board-delete-name board-delete-description' },
  node('h2', { id: 'board-delete-heading' }, 'Удалить задачу?'),
  deleteName,
  node('p', { id: 'board-delete-description' }, 'Вместе с задачей удалятся её история и ответы агентов.'),
  deleteError, node('div', { class: 'board-delete-controls' }, deleteCancel, deleteConfirm));
  root.classList.add('shift-board');
  root.dataset.boardMobile = 'list';
  root.replaceChildren(node('header', { class: 'board-head' },
    node('div', { class: 'board-head-title' },
      node('h1', {}, 'Доска задач'),
      intro, node('div', { class: 'board-counts' }, counts, countBar, live))), feedbackHeader,
  node('div', { class: 'board-workspace' }, node('section', { class: 'board-list', 'aria-label': 'Список задач' },
    node('div', { class: 'board-list-head' }, addButton), composer,
    node('div', { class: 'board-search-wrap' }, search),
    node('details', { class: 'board-queue-filters' }, node('summary', {}, 'Фильтры'),
      boardFilters, node('nav', { class: 'board-stages', 'aria-label': 'Статус задач' }, ...stages)),
    queue), detail), deleteDialog);
  const board = {
    root, action, addButton, composer, composerOwner, intro, counts, countBar, live, filters: boardFilters, stages, search, queue, detail, feedback, feedbackHeader,
    deleteDialog, deleteName, deleteError, deleteConfirm, filter: 'all', stage: '', selected: null, tasks: [], people: [], clocks: [],
    chatDrafts: new Map(), pending: '', nextTick: 0,
  };
  deleteDialog.addEventListener('cancel', (event) => {
    if (board.pending === 'task-delete') event.preventDefault();
  });
  deleteDialog.addEventListener('close', () => {
    if (!deleteDialog.open) board.deleteTarget = null;
  });
  root.addEventListener('pointerdown', (event) => {
    const control = event.target.closest('button[data-board-request]');
    if (control && detail.contains(control) && board.selected) {
      board.pressedDetail = { pointerId: event.pointerId, taskId: board.selected };
    }
  });
  const releaseDetail = (event) => {
    const pressed = board.pressedDetail;
    if (!pressed || pressed.pointerId !== event.pointerId) return;
    setTimeout(() => {
      if (board.pressedDetail !== pressed) return;
      board.pressedDetail = null;
      render(board);
    }, 0);
  };
  document.addEventListener('pointerup', releaseDetail);
  document.addEventListener('pointercancel', releaseDetail);
  root.addEventListener('click', (event) => activate(board, event));
  root.addEventListener('submit', (event) => {
    if (event.target === composer) {
      event.preventDefault();
      void createTask(board);
    } else if (event.target.matches('[data-board-edit]')) {
      event.preventDefault();
      void saveTask(board, event.target);
    } else if (event.target.matches('[data-board-chat-form]')) {
      event.preventDefault();
      void sendChatMessage(board, event.target);
    }
  });
  root.addEventListener('input', (event) => {
    if (event.target === search) return filterQueue(board);
    if (event.target.matches('[data-board-control="chat-message"]') && board.selected) {
      board.chatDrafts.set(board.selected, event.target.value);
      return;
    }
    if (!board.editDraft || !event.target.matches('[data-board-control^="edit-"]')) return;
    board.editDraft[event.target.name] = event.target.value;
  });
  root.addEventListener('change', (event) => {
    const { boardControl } = event.target.dataset;
    if (boardControl === 'new-owner') return updateComposerAction(board);
    const id = board.selected;
    if (!id) return;
    if (boardControl === 'status') void mutate(board, 'task-status', { id, status: event.target.value }, 'Статус изменён.');
    if (boardControl !== 'owner') return;
    const agentId = selectedAgent(event.target.value);
    if (!agentId) {
      if (canReassignTask(board, board.tasks.find((task) => task.id === id))) {
        void mutate(board, 'task-assign', { id, ownerId: event.target.value || null }, 'Исполнитель обновлён.');
      } else event.target.value = event.target.dataset.assignedValue;
      return;
    }
    const task = board.tasks.find((item) => item.id === id);
    if (!task?.brief?.trim()) {
      event.target.value = event.target.dataset.assignedValue;
      notice(board, 'Сначала добавь описание задачи.', true, 'detail');
      return;
    }
    void mutate(board, 'agent-send-task', { taskId: id, agentId }, 'Задача передана агенту.');
  });
  root.addEventListener('keydown', (event) => {
    if (deleteDialog.open) return;
    if (event.key === 'Escape' && (event.target.closest('select') || document.activeElement?.matches('select'))) return;
    const menu = event.target.closest('.board-actions-menu[open]');
    if (event.key === 'Escape' && menu) {
      menu.open = false;
      menu.querySelector('summary').focus();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape' && !composer.hidden && composer.contains(event.target)) {
      event.stopPropagation();
      compose(board, false);
    } else if (event.key === 'Escape' && event.target.closest('[data-board-edit]')) {
      event.stopPropagation();
      endEdit(board);
    } else if (event.key === 'Escape' && narrowBoard.matches && root.dataset.boardMobile === 'detail') {
      event.stopPropagation();
      backToQueue(board);
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !event.target.matches('[data-board-task]')) return;
    const choices = [...queue.querySelectorAll('[data-board-task]')];
    const current = choices.indexOf(event.target);
    const next = choices[current + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    board.selected = next.dataset.boardTask;
    notice(board, '');
    rememberTask(board, board.selected);
    render(board);
    findTaskControl(board, board.selected)?.focus();
  });
  return board;
}

export function renderBoard(root, model, action) {
  const board = boards.get(root) ?? setup(root, action);
  const changedMember = board.playerId !== model.playerId || board.role !== model.role;
  const hadSubordinates = Boolean(board.targets?.length);
  if (board.playerId !== model.playerId) board.chatDrafts.clear();
  boards.set(root, board);
  board.tasks = model.tasks ?? [];
  board.people = model.people ?? [];
  board.agents = model.agents ?? [];
  board.runs = model.runs ?? [];
  board.playerId = model.playerId;
  board.demo = model.demo;
  board.joining = model.joining;
  board.role = model.role;
  board.manager = !board.joining && model.role !== 'employee';
  const actor = board.people.find(({ id }) => id === board.playerId);
  board.targets = board.people.filter((person) => !board.joining && (board.manager || canGiveTask(model.positions ?? [], actor, person)));
  board.targetIds = new Set(board.targets.map(({ id }) => id));
  if (changedMember || (!hadSubordinates && board.targets.length && board.filter === 'mine') ||
      (!board.targets.length && board.filter === 'branch')) board.filter = defaultQueueFilter(board);
  board.action = action;
  board.serverTime = Number.isFinite(model.now) ? model.now : Date.now();
  board.sampledAt = performance.now();
  render(board, model.openLinkedTask);
}

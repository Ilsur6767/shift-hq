// The desk keeps form values while room presence and agent heartbeats update.
const desks = new WeakMap();
export const apiJobLabels = {
  queued: 'В очереди', running: 'Агент взял задачу', complete: 'Ответ получен',
  cancelled: 'Передача отменена', stale: 'Описание изменилось', failed: 'Ошибка запроса',
};
const agentLabels = { idle: 'Принимает задачи', working: 'Выполняет задачу', paused: 'На паузе', error: 'Ошибка подключения' };
const runLabels = { draft: 'Готовится черновик', review: 'Черновик на проверке', complete: 'Проверка завершена', cancelled: 'Передача отменена' };
const providerLabels = { anthropic: 'Claude (Anthropic)', openai: 'OpenAI' };
const modelExamples = { openai: 'gpt-5.4-mini', anthropic: 'claude-haiku-5-5' };
const number = new Intl.NumberFormat('ru');
const historyTime = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });

export function hostedAgentStatus({ mode, provider, providerReady, reported }) {
  if (mode === 'paused') return agentLabels.paused;
  if (providerReady) return agentLabels[reported] ?? 'Статус неизвестен';
  const service = { anthropic: 'Claude', openai: 'OpenAI' }[provider] ?? 'модели';
  return `Требуется API-ключ ${service}`;
}

export function usageLabel({ input, output }) {
  return `${number.format(input)} ток. на входе · ${number.format(output)} на выходе`;
}

function node(tag, attrs = {}, ...items) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.append(...items);
  return element;
}

function button(text, action, attrs = {}) {
  return node('button', { type: 'button', class: 'button', 'data-api-action': action, ...attrs }, text);
}

function section(name, ...items) {
  return node('section', { class: 'api-section' }, node('h2', {}, name), ...items);
}

function labeled(name, field) {
  field.setAttribute('aria-label', name);
  return node('label', { class: 'api-field' }, node('span', {}, name), field);
}

function connectionRows(agents, isManager) {
  if (!agents.length) return node('p', { class: 'muted' }, 'Здесь появятся подключённые модели.');
  return node('ul', { class: 'api-list' }, ...agents.map((agent) => {
    const source = `${providerLabels[agent.provider]} · ${agent.model} · Сервер`;
    const actions = isManager ? [
      button(agent.mode === 'active' ? 'Приостановить' : 'Включить', 'mode',
        { 'data-agent-id': agent.id, 'data-mode': agent.mode === 'active' ? 'paused' : 'active' }),
      button('Изменить модель', 'model-edit', { 'data-agent-id': agent.id }),
    ] : [];
    return node('li', { class: 'api-list-row', 'data-api-agent': agent.id },
      node('div', {}, node('strong', {}, agent.name), node('small', {}, source),
        node('span', { class: 'api-connection-state', 'data-state': agent.mode === 'paused' ? 'paused' : agent.reported },
          hostedAgentStatus(agent))),
      ...(actions.length ? [node('div', { class: 'api-connection-actions' }, ...actions)] : []));
  }));
}

function historyEntries(tasks, runs, agents) {
  const entries = [];
  const titles = new Map(tasks.map(({ id, title }) => [id, title]));
  const names = new Map(agents.map(({ id, name }) => [id, name]));
  for (const { id, apiJob, apiResult } of tasks) {
    if (apiJob) {
      entries.push({ key: apiJob.id, id, label: apiJobLabels[apiJob.status], agent: apiJob.agentName, at: apiJob.updatedAt,
        state: apiJob.status, result: apiResult?.jobId === apiJob.id ? apiResult : null, error: apiJob.error });
    }
    if (apiResult && apiResult.jobId !== apiJob?.id) {
      entries.push({ key: apiResult.jobId, id, label: 'Предыдущий ответ', agent: apiResult.agentName,
        at: apiResult.completedAt, state: 'complete', result: apiResult });
    }
  }
  for (const run of runs) {
    if (!titles.has(run.taskId)) continue;
    const text = run.messages.map((message) => message.text).join('\n\n');
    entries.push({ key: run.id, id: run.taskId, label: runLabels[run.stage], state: run.stage, at: run.updated,
      agent: [names.get(run.first), names.get(run.second)].filter(Boolean).join(' → ') || 'Пара агентов',
      result: text ? { text } : null });
  }
  return entries.filter(({ at }) => Number.isFinite(at)).sort((a, b) => b.at - a.at)
    .map((entry) => ({ ...entry, title: titles.get(entry.id) }));
}

function renderHistory(view, tasks, runs, agents) {
  const entries = historyEntries(tasks, runs, agents);
  const key = JSON.stringify(entries);
  if (view.historyKey === key) return;
  view.historyKey = key;
  const open = new Set([...view.history.querySelectorAll('details[open]')].map((item) => item.dataset.agentEntry));
  const rows = entries.map((entry) => {
    const url = new URL(location.href);
    url.searchParams.set('view', 'board');
    url.searchParams.set('task', entry.id);
    const row = node('li', { class: 'api-history-entry' },
      node('div', { class: 'api-list-row' },
        node('div', {}, node('a', { class: 'api-link-button', href: url.pathname + url.search + url.hash,
          'data-agent-task': entry.id }, entry.title), node('small', {}, entry.agent)),
        node('span', { class: 'api-status', 'data-status': entry.state }, entry.label),
        node('time', { datetime: new Date(entry.at).toISOString() }, historyTime.format(entry.at))));
    if (entry.error) row.append(node('p', { class: 'api-job-error' }, entry.error));
    if (entry.result?.text) {
      const details = node('details', { 'data-agent-entry': entry.key }, node('summary', {}, 'Прочитать ответ'),
        entry.result.usage ? node('small', {}, usageLabel(entry.result.usage)) : '', node('pre', {}, entry.result.text));
      details.open = open.has(entry.key);
      row.append(details);
    }
    return row;
  });
  view.history.replaceChildren(rows.length ? node('ol', { class: 'api-list' }, ...rows)
    : node('p', { class: 'muted' }, 'Здесь появятся задания и ответы агентов.'));
}

function setup(root, hooks) {
  const status = node('p', { class: 'api-feedback', role: 'status' });
  const providerName = node('input', { name: 'name', required: '', maxlength: '38', placeholder: 'Например, Редактор брифов', autocomplete: 'off' });
  const provider = node('select', { name: 'provider' }, ...Object.entries(providerLabels)
    .map(([value, title]) => node('option', { value }, title)));
  const providerField = labeled('Провайдер', provider);
  const keyInput = node('input', { name: 'providerKey', type: 'password', required: '', maxlength: '512',
    autocomplete: 'off', spellcheck: 'false' });
  const keySave = node('button', { type: 'submit', class: 'button invite' }, 'Сохранить ключ');
  const keyRemove = button('Удалить ключ', 'key-remove', { class: 'button api-key-remove' });
  const keyState = node('p', { class: 'muted api-key-state', 'aria-live': 'polite' });
  const keyStatus = node('p', { class: 'api-feedback', role: 'status' });
  const keyForm = node('form', { class: 'api-form api-key-form', autocomplete: 'off', 'data-api-form': 'model-key' },
    labeled('API-ключ провайдера', keyInput), node('div', { class: 'api-model-actions' }, keySave, keyRemove));
  const keyPane = node('div', { class: 'api-provider-key' }, keyForm, keyState, keyStatus);
  window.addEventListener('pagehide', () => { keyInput.value = ''; });
  const model = node('input', { name: 'model', required: '', maxlength: '100', value: modelExamples.anthropic, autocomplete: 'off' });
  const submitModel = node('button', { type: 'submit', class: 'button invite' }, 'Подключить модель');
  const resetModel = button('Отмена', 'model-reset', { hidden: '' });
  const modelForm = node('form', { class: 'api-form api-model-form', 'data-api-form': 'model' },
    labeled('Имя облачного агента', providerName), labeled('Модель', model),
    node('div', { class: 'api-model-actions' }, submitModel, resetModel));
  const modelSetup = { providerName, provider, model, submitModel, resetModel, form: modelForm,
    keyState, keyInput, keySave, keyRemove, keyStatus };
  const connections = node('div', { class: 'api-connections' });
  const gate = node('div', { class: 'api-gate' },
    node('p', {}, 'Для подключения агентов нужна общая комната. Тренировочные задачи сохраняются отдельно.'),
    button('Создать комнату для API', 'room', { class: 'button invite' }));
  const setupSection = section('Подключить агента', providerField, keyPane, modelForm);
  const workspace = node('div', { class: 'api-workspace' },
    setupSection, section('Подключённые агенты', connections));
  const settings = node('div', { id: 'api-settings' }, gate, status, workspace);
  const historyList = node('div', { class: 'api-history-list' });
  const history = node('section', { id: 'api-history', class: 'api-section', hidden: '' },
    node('h2', {}, 'История задач агентов'), historyList);
  const settingsTab = button('Настройки', 'settings', { 'data-api-tab': 'settings', 'aria-pressed': 'true', 'aria-controls': 'api-settings' });
  const tabs = node('nav', { class: 'api-tabs', 'aria-label': 'Разделы API-агентов' },
    settingsTab,
    button('История', 'history', { 'data-api-tab': 'history', 'aria-pressed': 'false', 'aria-controls': 'api-history' }));
  root.replaceChildren(node('header', { class: 'api-heading' },
    node('h1', {}, 'API-агенты'), node('p', {}, 'Задания отправляются из карточек на доске.')),
    tabs, settings, history);
  function showTab(tab) {
    settings.hidden = tab !== 'settings';
    history.hidden = tab !== 'history';
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.apiTab === tab));
  }
  const view = { root, hooks, status, gate, workspace, setupSection, settingsTab, history: historyList, modelSetup,
    connections, pending: false };
  desks.set(root, view);
  provider.addEventListener('change', () => {
    model.value = modelExamples[provider.value];
    resetKeyForm(view);
    renderModelAvailability(view);
  });
  root.addEventListener('submit', (event) => {
    const action = event.target.dataset.apiForm;
    if (!action) return;
    event.preventDefault();
    if (action === 'model-key') {
      if (view.pending) return;
      const key = keyInput.value;
      keyInput.value = '';
      view.deleteProvider = null;
      renderModelAvailability(view);
      void perform(view, 'key-save', { action: 'save', provider: provider.value, key }, '');
      return;
    }
    if (action === 'model') {
      event.target.after(status);
      const { name, model } = Object.fromEntries(new FormData(event.target));
      const id = view.editModelId;
      void perform(view, id ? 'agent-config-model' : 'agent-add-model', { id, name, model, provider: provider.value },
        id ? 'Модель обновлена.' : 'Модель подключена. Ей можно передать задачу с доски.', () => resetModelForm(view));
    }
  });
  root.addEventListener('click', (event) => {
    const task = event.target.closest('[data-agent-task]');
    if (task && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      return view.hooks.openTask(task.dataset.agentTask);
    }
    const trigger = event.target.closest('[data-api-action]');
    if (!trigger) return;
    const { apiAction, agentId, mode } = trigger.dataset;
    if (trigger.dataset.apiTab !== undefined) showTab(apiAction);
    if (apiAction === 'room') void perform(view, 'room', {}, 'Комната готова. Теперь можно подключить агента.');
    if (apiAction === 'mode') {
      trigger.closest('.api-section')?.append(status);
      void perform(view, 'agent-config-api', { id: agentId, mode }, 'Режим агента обновлён.');
    }
    if (apiAction === 'model-edit') editModelForm(view, view.models.get(agentId));
    if (apiAction === 'model-reset') resetModelForm(view);
    if (apiAction === 'key-remove' && !view.pending) {
      if (view.deleteProvider !== provider.value) {
        view.deleteProvider = provider.value;
        notice(view, 'Задания этого провайдера в очереди будут остановлены. Подтверди удаление.', false, keyStatus);
        renderModelAvailability(view);
      } else {
        keyInput.value = '';
        view.deleteProvider = null;
        renderModelAvailability(view);
        void perform(view, 'key-remove', { action: 'remove', provider: provider.value }, 'Ключ удалён.', () => keyInput.focus());
      }
    }
  });
  return view;
}

function resetModelForm(view) {
  const { form, providerName, provider, model, submitModel, resetModel } = view.modelSetup;
  view.editModelId = null;
  form.reset();
  model.value = modelExamples[provider.value];
  providerName.readOnly = provider.disabled = false;
  submitModel.textContent = 'Подключить модель';
  resetModel.hidden = true;
  resetKeyForm(view);
  renderModelAvailability(view);
}

function editModelForm(view, agent) {
  if (!agent) return;
  const { providerName, provider, model, submitModel, resetModel } = view.modelSetup;
  view.editModelId = agent.id;
  providerName.value = agent.name;
  providerName.readOnly = provider.disabled = true;
  provider.value = agent.provider;
  model.value = agent.model;
  submitModel.textContent = 'Сохранить модель';
  resetModel.hidden = false;
  resetKeyForm(view);
  renderModelAvailability(view);
  model.focus();
}

function resetKeyForm(view) {
  view.modelSetup.keyInput.value = '';
  view.deleteProvider = null;
  notice(view, '', false, view.modelSetup.keyStatus);
}

function renderModelAvailability(view) {
  const { provider, submitModel, keyState, keyInput, keySave, keyRemove } = view.modelSetup;
  const ready = view.modelProviders?.[provider.value] === true;
  const saved = view.modelKeySaved?.[provider.value] === true;
  const secure = window.isSecureContext;
  keyInput.disabled = keySave.disabled = !secure || !view.modelKeyStorage;
  keyRemove.disabled = !secure;
  keyRemove.hidden = !saved;
  keyInput.placeholder = saved ? 'Вставь новый ключ' : 'Вставь ключ провайдера';
  keySave.textContent = saved ? 'Заменить ключ' : 'Сохранить ключ';
  keyRemove.textContent = view.deleteProvider === provider.value ? 'Подтвердить удаление' : 'Удалить ключ';
  const keyMessage = !secure ? 'Открой офис по HTTPS для ввода ключа.'
    : !view.modelKeyStorage ? 'На сервере офиса нужно настроить шифрование ключей.'
    : ready ? 'Ключ сохранён зашифрованным. Команда может пользоваться подключённой моделью.'
    : saved ? 'Сохранённый ключ недоступен. Вставь новый ключ.'
    : 'Введи и сохрани API-ключ провайдера для этой комнаты.';
  if (keyState.textContent !== keyMessage) keyState.textContent = keyMessage;
  submitModel.disabled = !ready && !view.editModelId;
}

function notice(view, message, error = false, target = view.status) {
  target.dataset.error = String(error);
  target.textContent = message;
}

async function perform(view, action, payload, success, after) {
  if (view.pending) return;
  view.pending = true;
  view.root.setAttribute('aria-busy', 'true');
  const keyAction = action === 'key-save' || action === 'key-remove';
  const feedback = keyAction ? view.modelSetup.keyStatus : view.status;
  try {
    const saved = await (action === 'room' ? view.hooks.createRoom()
      : keyAction ? view.hooks.key(payload) : view.hooks.act(action, payload));
    if (action === 'room' && saved === null) return;
    if (!saved) throw new Error('Изменение не сохранено. Попробуй ещё раз.');
    notice(view, success, false, feedback);
    after?.();
  } catch (error) {
    notice(view, error.message, true, feedback);
  } finally {
    view.pending = false;
    view.root.removeAttribute('aria-busy');
  }
}

export function renderApiDesk(root, { roomId, memberId, isManager, agents, tasks, runs, modelProviders, modelKeySaved, modelKeyStorage }, hooks) {
  const view = desks.get(root) ?? setup(root, hooks);
  view.hooks = hooks;
  view.gate.hidden = Boolean(roomId);
  view.workspace.hidden = !roomId;
  view.setupSection.hidden = !isManager;
  view.workspace.classList.toggle('api-workspace-readonly', !isManager);
  const settingsLabel = isManager ? 'Настройки' : 'Подключения';
  if (view.settingsTab.textContent !== settingsLabel) view.settingsTab.textContent = settingsLabel;
  const keyScope = isManager && roomId ? `${roomId}:${memberId}` : null;
  if (keyScope !== view.keyScope) {
    view.keyScope = keyScope;
    resetKeyForm(view);
  }
  renderHistory(view, tasks, runs, agents);
  if (!roomId) return;
  view.modelProviders = modelProviders;
  view.modelKeySaved = modelKeySaved;
  view.modelKeyStorage = modelKeyStorage;
  renderModelAvailability(view);
  const apiAgents = agents.filter(({ kind, provider }) => kind === 'api' && provider);
  view.models = new Map(apiAgents.map((agent) => [agent.id, agent]));
  const connectionsKey = JSON.stringify([roomId, isManager, apiAgents.map(({ id, name, mode, reported, provider, model, providerReady }) =>
    [id, name, mode, reported, provider, model, providerReady])]);
  if (connectionsKey !== view.connectionsKey) {
    const focused = view.connections.contains(document.activeElement) && document.activeElement?.dataset;
    view.connections.replaceChildren(connectionRows(apiAgents, isManager));
    view.connectionsKey = connectionsKey;
    if (focused?.agentId) [...view.connections.querySelectorAll('[data-agent-id]')].find((item) =>
      item.dataset.agentId === focused.agentId && item.dataset.apiAction === focused.apiAction)?.focus({ preventScroll: true });
  }
}

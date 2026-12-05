const formatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Astrakhan' });

function renderPreview(element, text, entities = []) {
  const children = [];
  let cursor = 0;
  for (const { type, offset, length } of entities) {
    const end = offset + length;
    children.push(text.slice(cursor, offset));
    const emphasis = document.createElement(type === 'bold' ? 'strong' : 'em');
    emphasis.textContent = text.slice(offset, end);
    children.push(emphasis);
    cursor = end;
  }
  element.replaceChildren(...children, text.slice(cursor));
}

export function createReportSettings(root, request) {
  const form = root.querySelector('form');
  const { token, chatId, time } = form.elements;
  const save = form.querySelector('[type=submit]');
  const test = root.querySelector('[data-report-test]');
  const previewButton = root.querySelector('[data-report-preview]');
  const disable = root.querySelector('[data-report-disable]');
  const feedback = root.querySelector('[role=status]');
  const delivery = root.querySelector('[data-report-delivery]');
  const alert = root.querySelector('[data-report-alert]');
  const preview = root.querySelector('pre');
  let roomId;
  let settings;
  let pending = false;
  let refreshedAt = 0;
  let dirty = false;

  function notice(message, error = false) {
    feedback.dataset.error = String(error);
    feedback.textContent = message;
  }

  function render() {
    const editable = Boolean(settings?.available && window.isSecureContext && !pending);
    for (const control of [token, chatId, time, save]) control.disabled = !editable;
    previewButton.disabled = pending || !roomId;
    disable.disabled = pending || !settings?.configured;
    test.disabled = !editable || !settings?.configured;
    token.required = !settings?.configured;
    token.placeholder = settings?.configured ? 'Токен сохранён' : 'Токен от BotFather';
    const last = settings?.lastDelivery;
    delivery.textContent = settings?.configured
      ? `Следующая отправка — ${formatter.format(settings.nextAt)}. ${last
        ? last.status === 'sent' ? `Отправлено ${formatter.format(last.at)}.`
          : last.status === 'failed' ? `Последняя попытка: ${last.message}` : 'Последняя попытка отправки началась.'
        : 'Первая отправка по расписанию ещё впереди.'}`
      : settings?.available === false ? 'Для этого сервера нужно настроить ключ шифрования отчётов.'
        : !window.isSecureContext ? 'Для ввода токена открой офис по HTTPS или localhost.' : 'Отправка в Telegram выключена.';
    const lastAlert = settings?.lastAlert;
    alert.hidden = !lastAlert;
    if (lastAlert) {
      alert.textContent = lastAlert.status === 'sent' ? `Последнее уведомление отправлено ${formatter.format(lastAlert.at)}.`
        : `${lastAlert.status === 'retry' ? 'Повторим отправку уведомления.' : 'Уведомление не доставлено.'} ${lastAlert.message}`;
    }
  }

  async function run(action, values = {}, announce = '') {
    if (!roomId || pending) return;
    const target = roomId;
    pending = true;
    if (action !== 'settings') notice('');
    render();
    try {
      const result = await request(target, { action, ...values });
      if (target !== roomId) return;
      if (result.settings) {
        settings = result.settings;
        if (!dirty || action !== 'settings') {
          chatId.value = settings.chatId;
          time.value = settings.time;
          dirty = false;
        }
      }
      if (result.preview) {
        renderPreview(preview, result.preview, result.previewEntities);
        preview.hidden = false;
        preview.focus();
      }
      if (announce) notice(announce);
    } catch (error) {
      if (target === roomId) notice(error.message, true);
    } finally {
      pending = false;
      render();
    }
  }

  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = { token: token.value, chatId: chatId.value, time: time.value };
    token.value = '';
    void run('save', values, 'Настройки Telegram сохранены.');
  });
  test.addEventListener('click', () => void run('test', {}, 'Отчёт отправлен в Telegram.'));
  previewButton.addEventListener('click', () => void run('preview'));
  disable.addEventListener('click', () => void run('disable', {}, 'Отправка в Telegram выключена.'));

  return (nextRoom) => {
    if (nextRoom !== roomId) {
      roomId = nextRoom;
      settings = null;
      dirty = false;
      refreshedAt = 0;
      form.reset();
      preview.hidden = true;
      notice('');
      render();
    }
    if (!roomId || root.hidden || pending || (settings && form.contains(document.activeElement)) || Date.now() - refreshedAt < 15_000) return;
    refreshedAt = Date.now();
    void run('settings');
  };
}

import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { requestTelegram } from '../telegram-api.mjs';

export function formatReport({ people, open, doing, done, agents, working }) {
  return [
    'SHIFT HQ · Сводка команды',
    `На этаже: ${people}`,
    `Задачи: ${open} к выполнению, ${doing} в работе, ${done} готово`,
    `Агенты: ${working} работают из ${agents} подключённых`,
  ].join('\n');
}

export function wantsReport(update, chatId, username) {
  const message = update.message;
  if (String(message?.chat?.id) !== chatId) return false;
  const command = message.text?.trim().toLowerCase();
  return command === '/shift' || Boolean(username && command === `/shift@${username.toLowerCase()}`);
}

async function requestJson(url, options = {}, timeout = 8_000) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const endpoint = new URL(process.env.SHIFT_REPORT_URL ?? '');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  const key = process.env.SHIFT_REPORT_KEY ?? '';
  if (!(endpoint.protocol === 'https:' || (loopback && endpoint.protocol === 'http:')) ||
      endpoint.username || endpoint.password || key.length < 24) throw new Error('Проверь настройки сводки.');
  const report = async () => formatReport(await requestJson(endpoint, { headers: { Authorization: `Bearer ${key}` } }));
  if (!process.argv.includes('--listen')) {
    console.log(await report());
    return;
  }
  const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  const chatId = process.env.TELEGRAM_SHIFT_CHAT_ID ?? '';
  if (!/^\d+:[\w-]+$/.test(token) || !/^-?\d+$/.test(chatId)) throw new Error('Задай токен бота и ID разрешённого чата.');
  const telegram = (method, body = {}, timeout) => requestTelegram(token, method, body, { timeout });
  const { username } = await telegram('getMe');
  let offset;
  while (true) {
    try {
      const updates = await telegram('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, 32_000);
      for (const update of updates) {
        if (wantsReport(update, chatId, username)) {
          await telegram('sendMessage', { chat_id: chatId, text: await report() });
        }
        offset = update.update_id + 1;
      }
    } catch {
      console.error('Сводка или Telegram временно недоступны. Повтор через 5 секунд.');
      await pause(5000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Не удалось запустить сводку. Проверь переменные окружения и доступность сервера.');
    process.exitCode = 1;
  });
}

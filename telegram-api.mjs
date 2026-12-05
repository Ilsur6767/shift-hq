export async function requestTelegram(token, method, body, { fetcher = fetch, timeout = 8_000 } = {}) {
  let response;
  try {
    response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'manual', signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw Object.assign(new Error('Telegram не ответил. Проверь доступ сервера к Telegram.'), { retryAfter: 30 });
  }
  const result = await response.json().catch(() => null);
  if ([401, 404].includes(response.status)) throw new Error('Telegram отклонил токен бота.');
  if ([400, 403].includes(response.status)) throw new Error('Бот не может отправить сообщение в этот чат. Проверь Chat ID и доступ бота.');
  if (response.status === 429 || response.status >= 500) {
    const retryAfter = result?.parameters?.retry_after;
    throw Object.assign(new Error('Telegram временно отклонил отправку.'), {
      retryAfter: Number.isInteger(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) : 30,
    });
  }
  if (!response.ok || !result?.ok) throw new Error('Telegram отклонил отправку. Попробуй позже.');
  return result.result;
}

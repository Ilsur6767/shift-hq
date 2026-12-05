export const modelRequestTimeout = 55_000;

const providerErrors = {
  auth: 'Провайдер отклонил API-ключ или доступ к модели.',
  rate: 'Провайдер ограничил запрос. Проверь баланс и лимиты.',
  model: 'Проверь идентификатор модели и доступ к ней.',
  network: 'Сервер не смог получить ответ от провайдера.',
  empty: 'Модель вернула пустой результат.',
};

function providerError(status) {
  if ([401, 403].includes(status)) return providerErrors.auth;
  if ([402, 429].includes(status)) return providerErrors.rate;
  if ([400, 404].includes(status)) return providerErrors.model;
  return providerErrors.network;
}

export async function fetchModelReply({ agent, key, input, guide, schema, fetcher = fetch }) {
  const content = JSON.stringify(input);
  const anthropic = agent.provider === 'anthropic';
  const endpoint = anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://api.openai.com/v1/responses';
  const body = anthropic
    ? { model: agent.model, max_tokens: schema ? 3000 : 1100, system: [{ type: 'text', text: guide }],
      messages: [{ role: 'user', content }], ...(schema && { output_config: { format: { type: 'json_schema', schema } } }) }
    : { model: agent.model, max_output_tokens: schema ? 3000 : 1100, instructions: guide, input: content, store: false,
      ...(schema && { text: { format: { type: 'json_schema', name: 'office_agent_turn', strict: true, schema } } }) };
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (anthropic) headers['anthropic-version'] = '2026-10-21';

  try {
    const response = await fetcher(endpoint, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual',
      signal: AbortSignal.timeout(modelRequestTimeout),
    });
    if (!response.ok) return { error: providerError(response.status) };
    const result = await response.json();
    const blocks = anthropic ? result.content
      : result.output?.filter(({ type }) => type === 'message').flatMap(({ content: parts }) => parts);
    const output = blocks?.filter((block) => block?.type === (anthropic ? 'text' : 'output_text') && typeof block.text === 'string')
      .map((block) => block.text.replaceAll(key, '[ключ скрыт]')).join('\n').trim();
    const text = schema ? output : output?.slice(0, 1200).replace(/[\ud800-\udbff]$/u, '');
    if (!text) return { error: providerErrors.empty };
    if (schema && ((result.stop_reason && result.stop_reason !== 'end_turn') || result.status === 'incomplete')) {
      return { error: 'Агент не смог подготовить полный ответ. Попробуй сократить сообщение.' };
    }
    return { text, usage: { input: result.usage?.input_tokens, output: result.usage?.output_tokens } };
  } catch {
    return { error: providerErrors.network };
  }
}

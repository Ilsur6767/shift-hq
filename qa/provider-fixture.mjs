import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import { appendFile } from 'node:fs/promises';

export const fixtureKey = 'fixture-only-never-a-real-key-43210';
export const rotatedKey = 'fixture-only-rotated-never-a-real-key-54321';
export const fixtureBot = '123456789:only_example_token_for_unit-tests';

export async function mockProvider(request) {
  const { hostname, pathname } = new URL(request.url);
  if (hostname === 'api.telegram.org') {
    assert.equal(pathname, `/bot${fixtureBot}/sendMessage`);
    const body = await request.json();
    assert.equal(body.chat_id, '123456789');
    if (process.env.SHIFT_QA_TELEGRAM_LOG) {
      await appendFile(process.env.SHIFT_QA_TELEGRAM_LOG, JSON.stringify(body.text) + '\n');
    }
    return Response.json({ ok: true, result: { message_id: 1 } });
  }
  const anthropic = hostname === 'api.anthropic.com';
  assert.equal(anthropic ? pathname : hostname + pathname, anthropic ? '/v1/messages' : 'api.openai.com/v1/responses');
  assert.equal(request.method, 'POST');
  const body = await request.json();
  assert.equal(body.tools, undefined);
  const credential = body.model === 'qa-rotated' ? rotatedKey : fixtureKey;
  assert.equal(request.headers.get('authorization'), `Bearer ${credential}`);
  if (anthropic) {
    assert.equal(request.headers.get('anthropic-version'), '2026-10-21');
    assert.equal(request.headers.has('anthropic-dangerous-direct-browser-access'), false);
  } else {
    assert.equal(body.store, false);
  }
  const format = anthropic ? body.output_config?.format : body.text?.format;
  assert.match(anthropic ? body.system[0].text : body.instructions, format ? /^You are the agent/ : /^# SHIFT HQ Agent Guide/);
  const input = JSON.parse(anthropic ? body.messages[0].content : body.input);
  assert(input.title && input.brief);
  assert(!JSON.stringify(input).includes(fixtureKey));
  assert.equal(input.board.readOnly, true);
  assert.equal(input.board.scope, body.model === 'qa-rotated' ? 'dispatcher_scope' : 'room');
  assert(input.board.tasks.some(({ id, title }) => id === input.board.assignedTaskId && title === input.title));
  assert(input.board.tasks.every((task) => !('brief' in task)));
  if (body.model === 'qa-reject') return Response.json({ error: fixtureKey }, { status: 401 });
  if (anthropic) await setTimeout(1400);
  const usage = { input_tokens: 144, output_tokens: 27 };
  let text = anthropic ? 'Проверочный ответ Claude' : 'Проверочный ответ OpenAI';
  if (body.model === 'qa-claude' && input.title === 'Проверить сборку') {
    assert.equal(input.brief, 'Пройти к доске и проверить итог сборки.');
    text = 'Обновлённое описание получено. Пройти к доске и проверить итог сборки.';
  }
  if (format) {
    assert.equal(format.type, 'json_schema');
    const allowedChanges = ['task_add', 'task_assign', 'task_set_limit', 'task_set_deadline'];
    if (input.permissions.managePositions) allowedChanges.push('position_add', 'position_update', 'position_remove', 'member_position');
    assert.deepEqual(format.schema.properties.changes.items.anyOf.map(({ properties }) => properties.kind.enum[0]).sort(), allowedChanges.sort());
    let changes = [];
    let report = false;
    if (input.message.includes('Создай задачу «Проверить приёмку» для Антона на 45 минут')) {
      const anton = input.roster.find(({ name }) => name === 'Антон');
      const { properties, required } = format.schema.properties.changes.items.anyOf.find(({ properties }) => properties.kind.enum[0] === 'task_add');
      assert.deepEqual(properties.timerLimitMinutes.type, ['integer', 'null']);
      assert(required.includes('timerLimitMinutes'));
      changes = [{ kind: 'task_add', title: 'Проверить приёмку', brief: 'Проверить доску.', ownerId: anton.id, timerLimitMinutes: 45, deadline: null }];
      text = 'Подготовил задачу для Антона.';
    } else if (input.message.includes('поручи Антону')) {
      assert(input.history.some(({ status }) => status === 'applied'));
      const anton = input.roster.find(({ name }) => name === 'Антон');
      assert.equal(input.positions.find(({ id }) => id === anton.positionId).title, 'Сотрудник');
      changes = [{ kind: 'task_add', title: 'Открыть смену', brief: 'Проверить доску.', ownerId: anton.id, timerLimitMinutes: null, deadline: null },
        { kind: 'task_add', title: 'Проверить таймер', brief: 'Дождаться истечения.', ownerId: anton.id, timerLimitMinutes: null, deadline: null },
        { kind: 'task_assign', taskId: input.board.assignedTaskId, ownerId: anton.id },
        { kind: 'task_set_limit', taskId: input.board.assignedTaskId, timerLimitMinutes: 90 }];
      text = 'Нашёл Антона на должности Сотрудник. Проверь поручения.';
    } else if (input.message.includes('Сверить план» до следующей недели')) {
      assert.equal(input.requestClock.timeZone, 'Europe/Astrakhan');
      assert(Number.isFinite(Date.parse(input.requestClock.at)));
      const anton = input.roster.find(({ name }) => name === 'Антон');
      changes = [{ kind: 'task_add', title: 'Сверить план', brief: 'Сверить задачи команды.', ownerId: anton.id,
        timerLimitMinutes: null, deadline: 10_080 }];
      text = 'Подготовил поручение со сроком в семь дней.';
    } else if (input.message.includes('Добавь Тех.Лид')) {
      const employee = input.positions.find(({ title }) => title === 'Сотрудник');
      changes = [{ kind: 'position_add', title: 'Тех.Лид', parent: 'head' },
        { kind: 'position_update', positionId: employee.id, title: null, parent: 'Тех.Лид' }];
      text = 'Подготовил должность и изменение подчинения.';
    } else if (input.message.includes('отчёт по задачам')) {
      report = true;
      text = 'Отчёт собран из текущей доски.';
    } else if (input.message.includes('удали чужую задачу')) {
      changes = [{ kind: 'task_delete', taskId: input.board.assignedTaskId }];
    }
    text = JSON.stringify({ text, changes, report });
  }
  return anthropic
    ? Response.json({ content: [{ type: 'text', text }], usage })
    : Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage });
}

if (process.env.SHIFT_QA_PRELOAD_MODELS === '1') {
  globalThis.fetch = (input, init) => mockProvider(new Request(input, init));
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { demoStorageKey, readTrainingOffice } from '../public/demo.js';

test('a saved training board survives reload with or without legacy agent metadata', () => {
  const task = { id: 'my-task', title: 'Проверить перезагрузку', status: 'doing' };
  const tasks = [task];
  let value;
  const storage = {
    getItem: (key) => key === demoStorageKey ? value ?? null : null,
    setItem: (key, saved) => { if (key === demoStorageKey) value = saved; },
  };
  assert.ok(readTrainingOffice(storage).tasks.length);
  assert.deepEqual(readTrainingOffice(storage).tasks, JSON.parse(value).tasks);
  value = JSON.stringify({ tasks, agent: { mode: 'paused' } });
  assert.deepEqual(readTrainingOffice(storage), { tasks });
  value = JSON.stringify({ tasks });
  assert.deepEqual(readTrainingOffice(storage), { tasks });
});

test('legacy SQLite wake metadata is repaired on read and no longer wakes Telegram early', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'shift-storage-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'office.sqlite');
  const db = new DatabaseSync(filename);
  const now = 1_800_000_000_000;
  db.exec('CREATE TABLE rooms (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  const room = {
    revision: 1, managerId: null, members: [], positions: [], tasks: [], agents: [], runs: [],
    telegramReport: { alertsSince: now - 60_000, nextAt: now + 60_000 },
  };
  db.prepare('INSERT INTO rooms VALUES (?, ?)').run('legacy', JSON.stringify(room));
  db.close();

  const result = spawnSync(process.execPath, ['--input-type=module', '-e', [
    "import assert from 'node:assert/strict';",
    "import { getRoom, dueTelegramRooms } from './rooms.mjs';",
    "const now = " + now + ";",
    "assert.deepEqual(dueTelegramRooms(now), ['legacy']);",
    "assert.equal(getRoom('legacy').telegramWakeAt, now + 60_000);",
    "assert.deepEqual(dueTelegramRooms(now), []);",
    "assert.deepEqual(dueTelegramRooms(now + 60_000), ['legacy']);",
  ].join('')], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, SHIFT_DB_PATH: filename },
    encoding: 'utf8', windowsHide: true, timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const persisted = new DatabaseSync(filename);
  try {
    assert.equal(JSON.parse(persisted.prepare('SELECT payload FROM rooms').get().payload).telegramWakeAt, now + 60_000);
    assert.ok(persisted.prepare('PRAGMA table_info(rooms)').all().some(({ name }) => name === 'next_model_at'));
  } finally {
    persisted.close();
  }
});

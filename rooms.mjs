import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { newRoom, randomId, restoreRoom, serializeRoom } from './office-identity.mjs';
import { storeTelegramWake } from './telegram-events.mjs';
import { modelJobLease, modelWakeAt } from './model-agents.mjs';

const filename = process.env.SHIFT_DB_PATH ?? resolve('data', 'shift.sqlite');
if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
const database = new DatabaseSync(filename);
database.exec(`PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, payload TEXT NOT NULL)`);
const telegramWake = "min(coalesce(json_extract(payload, '$.telegramWakeAt'), 0), json_extract(payload, '$.telegramReport.nextAt'))";
const hasTelegram = "json_type(payload, '$.telegramReport') = 'object'";
const roomColumns = database.prepare('PRAGMA table_info(rooms)');
const hasModelWake = () => roomColumns.all().some(({ name }) => name === 'next_model_at');
if (!hasModelWake()) {
  // Check again under the write lock in case another process migrated while we waited.
  database.exec('BEGIN IMMEDIATE');
  try {
    if (!hasModelWake()) database.exec(`ALTER TABLE rooms ADD COLUMN next_model_at INTEGER;
      UPDATE rooms SET next_model_at = (
        SELECT coalesce(
          min(CASE WHEN json_extract(task.value, '$.apiJob.status') = 'running'
            THEN json_extract(task.value, '$.apiJob.updatedAt') + ${modelJobLease} END),
          min(CASE WHEN json_extract(task.value, '$.apiJob.status') = 'queued'
            THEN json_extract(task.value, '$.apiJob.queuedAt') END))
        FROM json_each(rooms.payload, '$.tasks') AS task
        WHERE json_extract(task.value, '$.apiJob.execution') = 'server'
      );`);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
database.exec(`CREATE INDEX IF NOT EXISTS rooms_next_telegram ON rooms(${telegramWake}) WHERE ${hasTelegram};
  CREATE INDEX IF NOT EXISTS rooms_next_model ON rooms(next_model_at) WHERE next_model_at IS NOT NULL`);
const read = database.prepare('SELECT payload FROM rooms WHERE id = ?');
const write = database.prepare(`INSERT INTO rooms(id, payload, next_model_at) VALUES(?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, next_model_at = excluded.next_model_at`);
const count = database.prepare('SELECT count(*) AS total FROM rooms');
const due = database.prepare(`SELECT id FROM rooms WHERE ${hasTelegram} AND ${telegramWake} <= ?`);
const modelDue = database.prepare('SELECT id FROM rooms WHERE next_model_at <= ?');
const rooms = new Map();
function localEncryptionKey(variable, suffix) {
  let cached;
  return () => {
    if (cached) return cached;
    const configured = process.env[variable];
    if (configured !== undefined) return /^[a-f0-9]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : undefined;
    if (filename === ':memory:') return cached = randomBytes(32);
    const keyFile = `${filename}.${suffix}`;
    try {
      cached = readFileSync(keyFile);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      try { writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
      catch (writeError) { if (writeError.code !== 'EEXIST') throw writeError; }
      cached = readFileSync(keyFile);
    }
    return cached;
  };
}

export const getTelegramKey = localEncryptionKey('SHIFT_TELEGRAM_KEY', 'telegram-key');
export const getModelEncryptionKey = localEncryptionKey('SHIFT_MODEL_KEY', 'model-key');

export function dueTelegramRooms(now) {
  return due.all(now).map(({ id }) => id);
}

export function dueModelRooms(now) {
  return modelDue.all(now).map(({ id }) => id);
}

export function getRoom(id) {
  if (rooms.has(id)) return rooms.get(id);
  const row = read.get(id);
  if (!row) return null;
  const { room, changed } = restoreRoom(row.payload);
  if (changed) saveRoom(id, room);
  rooms.set(id, room);
  return room;
}

export function saveRoom(id, room) {
  storeTelegramWake(room);
  const modelWake = modelWakeAt(room);
  write.run(id, serializeRoom(room), Number.isFinite(modelWake) ? modelWake : null);
}

export function createRoom() {
  if (count.get().total >= 1000) return null;
  const id = randomId();
  const room = newRoom();
  saveRoom(id, room);
  rooms.set(id, room);
  return id;
}

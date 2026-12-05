import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { newRoom, randomId, restoreRoom, serializeRoom } from './office-identity.mjs';
import { createOfficeApi, json, matchRoomPath, responseHeaders, secureCredentialRequest } from './office-api.mjs';
import { createTelegramReports } from './telegram-reports.mjs';
import { createServerModels } from './model-agents.mjs';
import { createModelKeys } from './model-keys.mjs';
import { storeTelegramWake } from './telegram-events.mjs';

const legacyRoomId = 'shifthq-test-room-000001';
const publicOffice = new HTMLRewriter().on('html', {
  element(html) { html.setAttribute('data-public-office', ''); },
});

export class OfficeRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const storage = ctx.storage.kv;
    const id = ctx.id.name;
    const payload = storage.get('room');
    const restored = payload ? restoreRoom(payload) : null;
    let room = restored?.room ?? null;
    this.needsSchedule = restored?.changed ?? false;
    if (this.needsSchedule) storage.put('room', serializeRoom(room));
    const rooms = {
      createRoom() {
        if (room || id === legacyRoomId) return null;
        room = newRoom();
        return id;
      },
      getRoom: (requestedId) => requestedId === id ? room : null,
      saveRoom(requestedId, value) {
        if (requestedId === id) {
          storeTelegramWake(value);
          storage.put('room', serializeRoom(value));
        }
      },
    };
    const telegramKey = /^[a-f0-9]{64}$/i.test(env.SHIFT_TELEGRAM_KEY ?? '') ? Buffer.from(env.SHIFT_TELEGRAM_KEY, 'hex') : null;
    // Model jobs, reports and task deadlines share the room's single durable alarm.
    this.schedule = () => {
      const next = Math.min(this.telegram.wakeAt(room), this.models.wakeAt(id, room));
      return Number.isFinite(next) ? ctx.storage.setAlarm(Math.max(Date.now(), next)) : ctx.storage.deleteAlarm();
    };
    this.telegram = createTelegramReports({ ...rooms, getKey: () => telegramKey, available: Boolean(telegramKey),
      schedule: this.schedule,
    });
    const modelEncryptionKey = /^[a-f0-9]{64}$/i.test(env.SHIFT_MODEL_KEY ?? '') ? Buffer.from(env.SHIFT_MODEL_KEY, 'hex') : null;
    const modelKeys = createModelKeys(() => modelEncryptionKey);
    const agentGuide = async () => {
      const response = await env.ASSETS.fetch(new Request('https://shift-assets.local/AGENT.md'));
      if (!response.ok) throw new Error('Agent guide is unavailable.');
      return response.text();
    };
    this.models = createServerModels({ ...rooms, keys: modelKeys, schedule: this.schedule, guide: agentGuide });
    this.api = createOfficeApi(rooms, { reportRoom: env.SHIFT_REPORT_ROOM, reportKey: env.SHIFT_REPORT_KEY,
      telegram: this.telegram, models: this.models, modelKeys,
      localKeyEntry: true, bootstrapOwner: true, allowNewMembers: id !== legacyRoomId,
    });
  }

  async fetch(request) {
    if (this.needsSchedule) {
      await this.schedule();
      this.needsSchedule = false;
    }
    return this.api(request);
  }

  async alarm() {
    try {
      const results = await Promise.allSettled([this.telegram.deliver(this.ctx.id.name), this.models.run(this.ctx.id.name)]);
      const failed = results.find(({ status }) => status === 'rejected');
      if (failed) throw failed.reason;
    } finally {
      await this.schedule();
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/rooms' && request.method === 'POST') {
        if (!secureCredentialRequest(url, true)) return json(403, { error: 'Открой офис по HTTPS для создания комнаты.' });
        const key = request.headers.get('CF-Connecting-IP') || 'local';
        const { success } = await env.ROOM_CREATION_LIMITER.limit({ key });
        if (!success) return json(429, { error: 'Создано слишком много комнат за минуту. Попробуй чуть позже.' });
        const headers = new Headers(request.headers);
        headers.delete('authorization');
        return env.ROOMS.getByName(randomId()).fetch(new Request(request, { headers }));
      }
      const route = matchRoomPath(url.pathname);
      if (!route) return json(404, { error: 'Адрес не найден.' });
      return env.ROOMS.getByName(route.id).fetch(request);
    }

    const openOffice = url.pathname === '/office';
    if (url.pathname === '/') url.pathname = '/landing.html';
    if (openOffice) url.pathname = '/index.html';
    if (url.pathname === '/docs' || url.pathname === '/docs/') url.pathname = '/docs.html';
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const type = asset.headers.get('Content-Type') ?? 'application/octet-stream';
    const cache = type.startsWith('text/html') ? 'no-store' : asset.headers.get('Cache-Control') ?? 'private, max-age=30';
    const headers = new Headers(asset.headers);
    for (const [name, value] of Object.entries(responseHeaders(type, cache))) headers.set(name, value);
    const response = new Response(asset.body, { status: asset.status, headers });
    return openOffice && asset.ok && type.startsWith('text/html') ? publicOffice.transform(response) : response;
  },
};

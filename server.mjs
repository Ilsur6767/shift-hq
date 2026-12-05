import { createServer } from 'node:http';
import { open, readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createRoom, dueModelRooms, dueTelegramRooms, getModelEncryptionKey, getRoom, getTelegramKey, saveRoom } from './rooms.mjs';
import { createOfficeApi, json, responseHeaders } from './office-api.mjs';
import { createTelegramReports } from './telegram-reports.mjs';
import { createServerModels } from './model-agents.mjs';
import { createModelKeys } from './model-keys.mjs';

const port = Number(process.env.PORT ?? 4186);
const host = process.env.HOST ?? '127.0.0.1';
const telegram = createTelegramReports({ getRoom, saveRoom, getKey: getTelegramKey });
const modelKeys = createModelKeys(getModelEncryptionKey);
const agentGuide = () => readFile(new URL('./public/AGENT.md', import.meta.url), 'utf8');
const models = createServerModels({ getRoom, saveRoom, keys: modelKeys, guide: agentGuide });
const api = createOfficeApi({ createRoom, getRoom, saveRoom }, {
  reportRoom: process.env.SHIFT_REPORT_ROOM,
  reportKey: process.env.SHIFT_REPORT_KEY,
  telegram, models, modelKeys,
  localKeyEntry: ['127.0.0.1', '::1', 'localhost'].includes(host),
});
const files = new Map([
  ['/', ['landing.html', 'text/html; charset=utf-8']],
  ['/index.html', ['landing.html', 'text/html; charset=utf-8']],
  ['/office', ['index.html', 'text/html; charset=utf-8']],
  ['/docs', ['docs.html', 'text/html; charset=utf-8']],
  ['/docs/', ['docs.html', 'text/html; charset=utf-8']],
  ['/docs.css', ['docs.css', 'text/css; charset=utf-8']],
  ['/docs.js', ['docs.js', 'text/javascript; charset=utf-8']],
  ['/landing.js', ['landing.js', 'text/javascript; charset=utf-8']],
  ['/street.js', ['street.js', 'text/javascript; charset=utf-8']],
  ['/arrival.js', ['arrival.js', 'text/javascript; charset=utf-8']],
  ['/arrival-sound.js', ['arrival-sound.js', 'text/javascript; charset=utf-8']],
  ['/window-life.js', ['window-life.js', 'text/javascript; charset=utf-8']],
  ['/api-desk.js', ['api-desk.js', 'text/javascript; charset=utf-8']],
  ['/AGENT.md', ['AGENT.md', 'text/plain; charset=utf-8']],
  ['/api-desk.css', ['api-desk.css', 'text/css; charset=utf-8']],
  ['/tasks.js', ['tasks.js', 'text/javascript; charset=utf-8']],
  ['/demo.js', ['demo.js', 'text/javascript; charset=utf-8']],
  ['/board.js', ['board.js', 'text/javascript; charset=utf-8']],
  ['/board.css', ['board.css', 'text/css; charset=utf-8']],
  ['/landing.css', ['landing.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/world.js', ['world.js', 'text/javascript; charset=utf-8']],
  ['/art.js', ['art.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/theme.css', ['theme.css', 'text/css; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/report-settings.js', ['report-settings.js', 'text/javascript; charset=utf-8']],
  ['/org.js', ['org.js', 'text/javascript; charset=utf-8']],
  ['/org-editor.js', ['org-editor.js', 'text/javascript; charset=utf-8']],
  ['/pixels/shift-workbench-full.webp', ['pixels/shift-workbench-full.webp', 'image/webp']],
]);
for (const name of ['limezu-people', 'limezu-seated', 'limezu-relaxed', 'limezu-breathing', 'limezu-chair-left', 'limezu-chair-right',
  'shift-facade-composed', 'shift-facade-office', 'shift-facade-depth', 'shift-facade-rooms',
  'shift-workbench', 'shift-workbench-clean', 'shift-car', 'shift-car-open', 'shift-mark', 'guide-floor',
  'limezu-room-materials', 'limezu-chair-front', 'limezu-chair-back',
  'chair', 'desk', 'desk-pc', 'plant', 'cooler', 'coffee', 'cabinet', 'printer', 'trash', 'table', 'pc']) {
  files.set(`/pixels/${name}.png`, [`pixels/${name}.png`, 'image/png']);
}

async function handle(request) {
  if (!request.url?.startsWith('/') || request.url.startsWith('//')) return json(400, { error: 'Некорректный адрес.' });
  const url = new URL('http://localhost:' + port + request.url);
  if (url.pathname.startsWith('/api/')) {
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : Readable.toWeb(request);
    return api(new Request(url, { method: request.method, headers: request.headers, body, duplex: 'half' }));
  }
  const file = files.get(url.pathname);
  if (!file || request.method !== 'GET') return json(404, { error: 'Страница не найдена.' });
  const [filename, type] = file;
  const cache = type.startsWith('text/html') ? 'no-store' : 'private, max-age=30, must-revalidate';
  const asset = await open(new URL(`./public/${filename}`, import.meta.url));
  try {
    const { size } = await asset.stat();
    const stream = asset.createReadStream();
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: stream.readableHighWaterMark, size: (chunk) => chunk.byteLength } });
    return new Response(body, {
      headers: { ...responseHeaders(type, cache), 'Content-Length': String(size) },
    });
  } catch (error) {
    await asset.close();
    throw error;
  }
}

createServer(async (request, res) => {
  let response;
  try { response = await handle(request); }
  catch {
    console.error('Ошибка обработки HTTP-запроса.');
    response = json(500, { error: 'Ошибка сервера.' });
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    res.end();
    return;
  }
  try {
    await pipeline(Readable.fromWeb(response.body), res);
  } catch {
    // The pipeline releases the source even if the browser disconnects mid-download.
    if (!res.destroyed) res.destroy();
  }
}).listen(port, host, () => console.log(`SHIFT HQ · http://${host}:${port}/`));

async function sendDueReports() {
  const now = Date.now();
  const results = await Promise.allSettled(dueTelegramRooms(now).map((id) => telegram.deliver(id, now)));
  if (results.some(({ status }) => status === 'rejected')) throw new Error('Сбой обработки очереди Telegram.');
}
const reportTick = () => void sendDueReports().catch(() => console.error('Ошибка планировщика Telegram-отчётов.'));
setInterval(reportTick, 1_000).unref();
reportTick();

async function runDueModels() {
  const now = Date.now();
  const results = await Promise.allSettled(dueModelRooms(now).map((id) => models.run(id, now)));
  if (results.some(({ status }) => status === 'rejected')) throw new Error('Сбой обработки очереди моделей.');
}
const modelTick = () => void runDueModels().catch(() => console.error('Ошибка очереди серверных моделей.'));
setInterval(modelTick, 1000).unref();
modelTick();

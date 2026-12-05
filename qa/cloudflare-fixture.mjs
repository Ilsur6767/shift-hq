import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mockProvider } from './provider-fixture.mjs';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const { Miniflare } = await import(process.env.MINIFLARE_MODULE
  ? pathToFileURL(process.env.MINIFLARE_MODULE).href : 'miniflare');
const root = new URL('../', import.meta.url);
const server = new Miniflare({
  host: '127.0.0.1',
  port: 4215,
  modules: true,
  modulesRules: [{ type: 'ESModule', include: ['**/*.mjs', '**/*.js'] }],
  scriptPath: fileURLToPath(new URL(config.main, root)),
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags,
  assets: { directory: fileURLToPath(new URL(config.assets.directory + '/', root)), binding: config.assets.binding,
    assetConfig: { html_handling: config.assets.html_handling },
    routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: config.assets.run_worker_first } },
  durableObjects: { ROOMS: { className: 'OfficeRoom', useSQLite: true } },
  durableObjectsPersist: process.env.SHIFT_QA_DURABLE_DB || false,
  bindings: { SHIFT_MODEL_KEY: '09'.repeat(32), SHIFT_TELEGRAM_KEY: '07'.repeat(32) },
  ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...limit }) => [name, limit])),
  outboundService: mockProvider,
});
console.log(`SHIFT HQ Worker · ${await server.ready}`);

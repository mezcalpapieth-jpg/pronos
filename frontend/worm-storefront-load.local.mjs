import assert from 'node:assert/strict';
import { Agent, createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { createWormPreviewHandler } from './api/worm-preview.js';
import { createWormNeonStore } from './api/_lib/worm-neon-store.js';
import { createWormStorefrontWaitlist } from './api/worm-storefront-waitlist.js';
import { replayStorefront } from './worm-storefront-load.mjs';

const BUILD = resolve(process.argv[2] ?? new URL('./worm-storefront/', import.meta.url).pathname);
const BROWSER_ONLY = process.env.WORM_STOREFRONT_BROWSER === '1';
const MARKETS = [
  ['4', 'sports', '¿Ganarán los visitantes el partido?'],
  ['5', 'sports', '¿Ganará el equipo local la final?'],
  ['6', 'politics', '¿Pasará el proyecto a segunda lectura?'],
  ['7', 'politics', '¿Se votará la propuesta esta semana?'],
].map(([key, category, title]) => ({
  condition_id: key.repeat(43), category, title, state: 'open', last_trade_price: '0.55',
  resolution_date: Math.floor(Date.now() / 1000) + 3600,
  config: { kind: 'orderbook', taker_fee_rate: '0.05' },
  outcomes: [{ is_yes: true, text: 'Sí' }, { is_yes: false, text: 'No' }],
}));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };

const count = () => ({ origin: 0, neonQueries: 0, wormRequests: {}, otherUpstream: 0 });
let counters = count();
let clockOffset = 0;
let edgeReads = false;
let offline = false;
const now = () => Date.now() + clockOffset;

async function fixtureFetch(target, options) {
  const url = new URL(target);
  assert.equal(options?.method ?? 'GET', 'GET', 'Storefront should use read-only provider requests.');
  if (url.hostname === 'api.bitso.com') {
    counters.otherUpstream++;
    const updated = new Date(now()).toISOString();
    return Response.json({ success: true,
      payload: { book: 'usd_mxn', last: '17.5', bid: '17.45', ask: '17.55', created_at: updated } });
  }
  if (url.hostname !== 'api.worm.wtf') {
    counters.otherUpstream++;
    assert.fail(`Unexpected provider ${url.hostname}`);
  }
  const [, resource, id, operation] = url.pathname.split('/');
  const group = operation || resource;
  counters.wormRequests[group] = (counters.wormRequests[group] ?? 0) + 1;
  await sleep(60);
  if (offline) return new Response('provider offline', { status: 503 });
  if (resource === 'search') {
    const category = url.searchParams.get('category');
    const rows = MARKETS.filter(market => !category || market.category === category);
    return Response.json({ data: rows.map(summary => ({ result_type: 'market', summary })) });
  }
  const market = MARKETS.find(row => row.condition_id === id);
  if (!market) return new Response('not found', { status: 404 });
  if (!operation) return Response.json({ data: market });
  if (operation === 'stats') return Response.json({ data: { total_volume: '1200' } });
  const isYes = url.searchParams.get('is_yes') === 'true';
  if (operation === 'book') {
    return Response.json({ data: { market: id, is_yes: isYes,
      bid: [{ price: '0.54', total_amount: '1000' }], ask: [{ price: '0.56', total_amount: '1000' }] } });
  }
  if (operation === 'candles') {
    const candleInterval = url.searchParams.get('interval');
    if (market === MARKETS[2] || (market === MARKETS[0] && candleInterval === '5m')) {
      return Response.json({ data: [] });
    }
    const start = Number(url.searchParams.get('start_time'));
    const interval = candleInterval === '5m' ? 300 : 1800;
    const data = [1, 2, 3].map(step => ({ timestamp: start + step * interval, is_yes: isYes,
      open: '0.53', high: '0.57', low: '0.52', close: '0.55', volume: '12' }));
    return Response.json({ data });
  }
  return new Response('not found', { status: 404 });
}

const index = await readFile(resolve(BUILD, 'index.html'));
const config = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const siteHeaders = config.routes[0].headers;
const pg = new PGlite();
await pg.exec(await readFile(new URL('./ops/worm-storefront-cache.sql', import.meta.url), 'utf8'));
await pg.exec(await readFile(new URL('./ops/worm-storefront-waitlist.sql', import.meta.url), 'utf8'));
const env = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'codex/worm-storefront-preview',
  WORM_STOREFRONT_DATABASE_URL: 'postgresql://test:test@preview.example.neon.tech/neondb',
  WORM_STOREFRONT_PREVIEW: 'true', MXN_CHECKOUT_ENABLED: 'false', VITE_MXN_CHECKOUT_ENABLED: 'false',
  WORM_MELD_ENABLED: 'false',
};
const sqlFor = () => ({
  async query(statement, parameters) {
    counters.neonQueries++;
    return (await pg.query(statement, parameters)).rows;
  },
});

const handlers = Array.from({ length: 4 }, () => createWormPreviewHandler({
  env, now, fetchImpl: fixtureFetch, sharedStore: createWormNeonStore({ env, sqlFor }),
  featuredPins: async () => [], session: async () => null,
}));
const waitlist = createWormStorefrontWaitlist({ env, sqlFor });

const edge = new Map();
const agent = new Agent({ keepAlive: true, maxSockets: 100 });
let nextHandler = 0;

function localFetch(url, options) {
  return new Promise((resolve, reject) => {
    const req = request(url, { agent, signal: options.signal }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers }));
      } catch (error) {
        reject(error);
      }
    });
    req.once('error', reject).end();
  });
}

function send(res, { status, headers, body }) {
  res.writeHead(status, headers);
  res.end(body);
}

function apiRequest(req, res, handler = handlers[nextHandler++ % handlers.length]) {
  const key = req.url;
  const hit = edge.get(key);
  if (req.method === 'GET' && edgeReads && hit?.expiresAt > now()) {
    return send(res, { ...hit, headers: { ...hit.headers, 'x-vercel-cache': 'HIT' } });
  }
  counters.origin++;
  const headers = { 'content-type': 'application/json', 'x-vercel-cache': 'MISS' };
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { headers[key.toLowerCase()] = value; },
    json(payload) { this.end(JSON.stringify(payload)); },
    end(body) {
      const result = { status: this.statusCode, headers, body };
      const ttl = Number(/(?:^|,\s*)s-maxage=(\d+)/.exec(headers['vercel-cdn-cache-control'] ?? '')?.[1]);
      if (req.method === 'GET' && ttl > 0 && result.status === 200) {
        edge.set(key, { ...result, expiresAt: now() + ttl * 1000 });
      }
      send(res, result);
    },
  };
  return handler(req, response);
}

async function app(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/api/worm-preview') return apiRequest(req, res);
  if (path === '/api/worm-storefront-waitlist') {
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      req.body = Buffer.concat(chunks).toString();
    }
    return apiRequest(req, res, waitlist);
  }
  if (path.startsWith('/api/')) return send(res, { status: 404, headers: {}, body: '' });
  const extension = extname(path);
  if (!extension) return send(res, { status: 200, headers: { ...siteHeaders, 'content-type': 'text/html' }, body: index });
  const assetPath = path.replace(/^\/worm-storefront(?=\/)/, '');
  const file = resolve(BUILD, `.${assetPath}`);
  if (!file.startsWith(`${BUILD}${sep}`)) return send(res, { status: 404, headers: {}, body: '' });
  const body = await readFile(file).catch(() => null);
  send(res, { status: body ? 200 : 404, headers: { 'content-type': TYPES[extension] ?? 'application/octet-stream' }, body });
}

const server = createServer((req, res) => app(req, res).catch(error => {
  console.error(error.message);
  send(res, { status: 500, headers: {}, body: '' });
}));
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function browserSmoke() {
  const require = createRequire(new URL('./app/package.json', import.meta.url));
  const packageName = process.env.WORM_STOREFRONT_PLAYWRIGHT_PATH ?? 'playwright';
  assert.equal(require(`${packageName}/package.json`).version, require('./package.json').devDependencies.playwright);
  const { chromium } = require(packageName);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ locale: 'es-MX' });
    const writes = [];
    await context.route('**/*', route => {
      const request = route.request();
      const { origin: destination, pathname } = new URL(request.url());
      if (destination !== origin) return route.abort();
      if (request.method() !== 'GET' && request.method() !== 'HEAD') writes.push(pathname);
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('heading', { name: /Únete a la lista de espera|Join the waitlist/ }).waitFor();
    assert.equal(await page.locator('.markets-grid').count(), 0);
    await page.locator('#waitlist-email').fill('storefront-browser@example.invalid');
    await page.getByRole('button', { name: /Explorar mercados|Explore markets/ }).click();
    await page.getByRole('button', { name: /Invita a un amigo|Invite a friend/ }).waitFor();
    const result = await pg.query('SELECT email FROM public.worm_storefront_waitlist');
    assert.deepEqual(result.rows, [{ email: 'storefront-browser@example.invalid' }]);
    await page.reload();
    await page.getByRole('button', { name: /Invita a un amigo|Invite a friend/ }).waitFor();
    await page.locator(`a[href^="/markets/external/${MARKETS[0].condition_id}"]`).first().click();
    await page.getByRole('heading', { name: MARKETS[0].title, exact: true }).waitFor();
    await page.locator('.worm-chart-plot').waitFor();
    const rangeTabs = page.getByRole('group', { name: /^(Periodo|Time range)$/ });
    for (const [label, apiRange] of [['1 h', '1h'], ['6 h', '6h']]) {
      const shortResponse = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/worm-preview' && url.searchParams.get('view') === 'history'
          && url.searchParams.get('range') === apiRange;
      });
      await rangeTabs.getByRole('button', { name: new RegExp(`^${apiRange[0]} ?h$`) }).click();
      const payload = await (await shortResponse).json();
      assert(payload.data.series.every(series => series.data.length === 0));
      await page.getByText(new RegExp(`Sin datos para ${label}\\. Se muestran 24 h\\.|No data for ${apiRange}\\. Showing 24h\\.`)).waitFor();
      await rangeTabs.locator('button[aria-pressed="true"]').filter({ hasText: /^24 ?h$/ }).waitFor();
      await page.locator('.worm-chart-plot').waitFor();
    }
    await page.getByRole('button', { name: /Estimar compra|Estimate buy/ }).click();
    await page.locator('.worm-fee-breakdown').waitFor();
    assert.deepEqual(writes, ['/api/worm-storefront-waitlist']);
    console.log(JSON.stringify({ browser: 'Bundled Chromium headless shell', homepage: true,
      waitlist: 'Local database signup and session persisted across reload', chart: 'Rendered with 24h fallback from 1h and 6h',
      estimate: 'Rendered using public GETs', writes }, null, 2));
  } finally {
    await browser.close();
  }
}

async function load() {
  const cold = { ...await replayStorefront({ origin, fetchImpl: localFetch }), providerMetrics: counters };
  counters = count();
  edgeReads = true;
  const warm = { ...await replayStorefront({ origin, fetchImpl: localFetch }), providerMetrics: counters };
  counters = count();
  offline = true;
  clockOffset = 180_000;
  const stale = await fetch(`${origin}/api/worm-preview?view=markets&limit=20&category=sports&sort=trending&lang=es`);
  const staleData = (await stale.json()).data;
  const safety = await fetch(`${origin}/api/worm-preview?view=markets`, { method: 'POST' });
  const result = { environment: 'Local Vite build, PGlite, Worm fixtures and simulated CDN cache',
    cold, warm, stale: { status: stale.status, retainedMarkets: staleData?.markets?.length, markedStale: staleData?.stale },
    writeAttempt: { status: safety.status } };
  console.log(JSON.stringify(result, null, 2));
  assert.equal(cold.completed, cold.users);
  assert.equal(cold.fullCardPrices, cold.users);
  assert.equal(cold.populatedCharts, 75);
  assert.equal(cold.emptyCharts, 25);
  assert.deepEqual(cold.chartRequestedRanges, { '1h': 34, '6h': 66 });
  assert.equal(cold.populatedChartRanges['24h'], 25);
  assert.equal(cold.chartFallbackAttempts, 50);
  assert.equal(cold.chartFallbackRecoveries, 25);
  assert.equal(warm.completed, warm.users);
  assert.equal(warm.populatedCharts, cold.populatedCharts);
  assert.equal(warm.chartFallbackAttempts, cold.chartFallbackAttempts);
  assert.equal(warm.chartFallbackRecoveries, cold.chartFallbackRecoveries);
  assert.equal(warm.providerMetrics.origin, 0, 'Warm responses should be reusable by the CDN.');
  assert.equal(warm.providerMetrics.neonQueries, 0);
  assert.deepEqual(warm.providerMetrics.wormRequests, {});
  assert.equal(staleData?.stale, true, 'An outage should serve a marked last-good catalog.');
  assert.equal(staleData?.markets.length, 2);
  assert.equal(safety.status, 405);
}

try {
  if (BROWSER_ONLY) await browserSmoke();
  else await load();
} finally {
  agent.destroy();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await pg.close();
}

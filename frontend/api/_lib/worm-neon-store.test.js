import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createWormNeonStore } from './worm-neon-store.js';
import { createWormPreviewHandler } from '../worm-preview.js';
import { verifiedWormSettlement } from '../../shared/worm-settlement.js';

const STORE_URL = 'postgresql://test:test@preview.example.neon.tech/neondb';
const SCHEMA = new URL('../../ops/worm-storefront-cache.sql', import.meta.url);

async function storeFixture(t, env = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(SCHEMA, 'utf8'));
  const options = {
    env: { WORM_STOREFRONT_DATABASE_URL: STORE_URL, ...env },
    sqlFor: () => ({ query: async (statement, values) => (await db.query(statement, values)).rows }),
  };
  return { db, options };
}

test('Neon cache SQL fences writes, prunes expired records, and limits both lanes across instances', async t => {
  const { db, options } = await storeFixture(t);
  const first = createWormNeonStore(options);
  const second = createWormNeonStore(options);

  const key = 'market-catalog';
  const payload = { data: { markets: [{ title: 'Market' }] }, freshUntil: 1000, staleUntil: 2000 };
  assert.equal(await first.read(key), null);
  assert.deepEqual(await Promise.all([first.acquire(key, 'one', 5_000), second.acquire(key, 'two', 5_000)]), [true, false]);
  assert.equal(await second.release(key, 'two'), false);
  assert.equal(await second.publish(key, 'two', payload, 30_000), false);
  assert.equal(await first.publish(key, 'one', payload, 30_000), true);
  assert.deepEqual(await second.read(key), payload);

  assert.equal(await first.acquire(key, 'one', 5_000), true);
  await db.exec("UPDATE public.worm_storefront_leases SET expires_at = statement_timestamp() - interval '1 second'");
  assert.equal(await first.publish(key, 'one', payload, 30_000), false);
  assert.equal(await second.acquire(key, 'two', 5_000), true);
  assert.equal(await first.release(key, 'one'), false);
  await db.exec("UPDATE public.worm_storefront_cache SET expires_at = statement_timestamp() - interval '1 second'");
  assert.equal(await second.read(key), null);

  const counts = await Promise.all(['cards', 'pages'].map(async lane => {
    const reservations = await Promise.all(Array.from({ length: 65 }, (_, i) => (i % 2 ? first : second).reserve(lane)));
    assert.ok(reservations.filter(row => !row.ok).every(row => row.retryAfterMs > 0));
    return reservations.filter(row => row.ok).length;
  }));
  assert.deepEqual(counts, [60, 20]);
  assert.equal((await db.query('SELECT count(*)::integer AS count FROM public.worm_storefront_cache')).rows[0].count, 0);
  assert.equal(await second.release(key, 'two'), true);
  await db.exec("UPDATE public.worm_storefront_budget SET cards = '{}', pages = '{}'");
  await second.cooldown(25_000);
  await first.cooldown(1_000);
  const blocked = await first.reserve('pages');
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterMs > 1_000 && blocked.retryAfterMs <= 25_000);
  assert.equal((await second.reserve('cards')).ok, false);
});

test('Worm store requires a dedicated Neon database URL', () => {
  const sqlFor = () => assert.fail('Shared database and absent configuration must fail before connecting');
  assert.equal(createWormNeonStore({ env: { DATABASE_URL: STORE_URL }, sqlFor }), null);
  assert.equal(createWormNeonStore({ env: { WORM_STOREFRONT_DATABASE_URL: STORE_URL,
    DATABASE_URL: 'postgresql://other:test@preview-pooler.example.neon.tech/neondb' }, sqlFor }), null);
});

test('separate Preview instances reuse category and chart snapshots without mixing filters', async t => {
  const { options } = await storeFixture(t, { WORM_STOREFRONT_PREVIEW: 'true', ANTHROPIC_API_KEY: 'must-not-use' });
  const calls = [];
  const id = '7'.repeat(43);
  function makeHandler() {
    return createWormPreviewHandler({
      env: options.env, sharedStore: createWormNeonStore(options),
      fetchImpl: () => assert.fail('Preview must not use the inherited translation key'),
      markets: async ({ category }) => {
        calls.push(category);
        return { markets: [{ id, category, title: 'How many delegates reach agreement on the rare resolution proposal?' }] };
      },
      history: async ({ range }) => {
        calls.push(range);
        return { range };
      },
    });
  }
  async function get(handler, query) {
    const res = {
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    await handler({ method: 'GET', headers: {}, url: `/api/worm-preview?${query}` }, res);
    assert.equal(res.code, 200);
    assert.match(res.headers['Vercel-CDN-Cache-Control'], /^public, s-maxage=\d/);
    assert.ok(Number.isFinite(Date.parse(res.body.data.observedAt)));
    return res.body.data;
  }

  for (const handler of [makeHandler(), makeHandler()]) {
    assert.equal((await get(handler, 'view=markets&category=sports&lang=es')).markets[0].category, 'sports');
    assert.equal((await get(handler, 'view=markets&category=politics')).markets[0].category, 'politics');
    assert.equal((await get(handler, `view=history&marketId=${id}&range=1h`)).range, '1h');
    assert.equal((await get(handler, `view=history&marketId=${id}&range=6h`)).range, '6h');
  }
  assert.deepEqual(calls, ['sports', 'politics', '1h', '6h']);
});

test('the storefront keeps observed resolutions across Worm refreshes, outages, and new instances', async t => {
  const { options } = await storeFixture(t, { WORM_STOREFRONT_PREVIEW: 'true' });
  const hour = 3_600_000;
  const start = Date.UTC(2026, 11, 31, 12);
  let current = start;
  let upstream = 'before';
  const calls = [];
  const firstId = '7'.repeat(43);
  const secondId = '8'.repeat(43);
  const hit = (id, secondsBefore, outcome = null, state = 'resolved') => ({
    result_type: 'market',
    summary: { condition_id: id, title: `Market ${id[0]}`, category: 'sports', state,
      resolution_date: start / 1000 - secondsBefore,
      outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
      venues: [{ venue: 'polymarket', market_key: id, settlement: { state: 'settled', outcome, price: null } }] },
  });

  function makeHandler() {
    return createWormPreviewHandler({
      env: options.env, now: () => current, sharedStore: createWormNeonStore(options),
      async fetchImpl(target) {
        const { pathname, searchParams } = new URL(target);
        assert.equal(pathname, '/search/');
        if (searchParams.get('state') === 'open') {
          return Response.json({ data: [hit(firstId, -7200, null,
            upstream === 'before' ? 'open' : 'resolved')], meta: {} });
        }
        assert.equal(searchParams.get('state'), 'resolved');
        assert.equal(searchParams.get('sort'), 'trending');
        if (searchParams.get('category') === 'finance') return Response.json({ data: [], meta: {} });
        const cursor = searchParams.get('cursor');
        calls.push({ cursor, end: searchParams.get('resolution_time_lt') });
        if (upstream === 'outage') return new Response(null, { status: 503 });
        if (upstream === 'empty') return Response.json({ data: [], meta: {} });
        if (!cursor) return Response.json({
          data: upstream === 'sparse' ? [] : [hit(secondId, 120, 'yes')],
          meta: upstream === 'sparse' ? { next_cursor: 'opaq+/ue' } : {},
        });
        assert.equal(cursor, 'opaq+/ue');
        return Response.json({ data: [hit(firstId, 3600), hit('9'.repeat(43), 0, null, 'open'),
          hit(firstId, 3600), { result_type: 'market', summary: null }], meta: {} });
      },
    });
  }

  async function get(handler, query = '', view = 'resolved_markets') {
    const res = {
      setHeader() {},
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    await handler({ method: 'GET', headers: {},
      url: `/api/worm-preview?view=${view}&limit=1&sort=created${query}` }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(res.body.policy.tradingEnabled, false);
    return res.body.data;
  }

  assert.deepEqual((await get(makeHandler(), '', 'markets')).markets.map(row => row.id), [firstId]);
  upstream = 'sparse';
  current += 30_001;
  assert.deepEqual((await get(makeHandler(), '', 'markets')).markets, []);
  const original = await get(makeHandler());
  assert.deepEqual(original.markets.map(row => row.id), [firstId]);
  assert.equal(verifiedWormSettlement(original.markets[0]), null);
  assert.deepEqual(calls, [
    { cursor: null, end: String(Math.floor(current / 1000) + 1) },
    { cursor: 'opaq+/ue', end: String(Math.floor(current / 1000) + 1) },
  ]);
  assert.deepEqual((await get(makeHandler(), '&lang=es')).markets.map(row => row.id), [firstId]);
  assert.equal(calls.length, 2);

  const resolvedObserved = current;
  upstream = 'changed';
  current += 3 * 60_000;
  const newest = await get(makeHandler());
  assert.deepEqual(newest.markets.map(row => row.id), [secondId]);
  assert.equal(verifiedWormSettlement(newest.markets[0])?.outcome, 'yes');
  assert.equal(newest.hasMore, true);
  assert.deepEqual((await get(makeHandler(), `&cursor=${newest.nextCursor}`)).markets.map(row => row.id), [firstId]);
  assert.deepEqual((await get(makeHandler(), '&category=finance')).markets, []);

  upstream = 'outage';
  current = resolvedObserved + 48 * hour - 1;
  const duringOutage = await get(makeHandler(), `&cursor=${newest.nextCursor}`);
  assert.equal(duringOutage.stale, true);
  assert.deepEqual(duringOutage.markets.map(row => row.id), [firstId]);

  upstream = 'empty';
  current = resolvedObserved + 48 * hour + 1;
  const expired = await get(makeHandler());
  assert.deepEqual(expired.markets.map(row => row.id), [secondId]);
  assert.equal(expired.nextCursor, null);
});

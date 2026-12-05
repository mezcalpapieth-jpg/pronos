import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormSharedStore } from './_lib/worm-shared-store.js';
import { createMxnCheckoutHandler } from './mxn-checkout.js';
import { createWormPreviewHandler } from './worm-preview.js';

const ENV = {
  WORM_PREVIEW_ENABLED: 'true',
  MXN_CHECKOUT_ENABLED: 'false',
  VITE_MXN_CHECKOUT_ENABLED: 'false',
  WORM_MELD_ENABLED: 'false',
};
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MARKET_ID = '5N5PfUTFJJGT1YXJ6p5meUrcXFkRQaBdP1MoT7k36wx6';
const cardsQuery = id => `view=card_books&marketIds=${id}`;
const chartQuery = id => `view=history&marketId=${id}&range=1h`;

test('only the explicit tournament namespace may use the Marketplace Redis connection', async () => {
  const env = {
    KV_REST_API_URL: 'https://marketplace.upstash.io',
    KV_REST_API_TOKEN: 'marketplace-token',
  };
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://marketplace.upstash.io/');
    assert.equal(options.headers.Authorization, 'Bearer marketplace-token');
    const [command, , keyCount, ...args] = JSON.parse(options.body);
    assert.equal(command, 'EVAL');
    for (const key of args.slice(0, keyCount)) {
      assert.match(key, /^worm:\{pronos-worm-tournament\}:/);
    }
    return Response.json({ result: [1, 0] });
  };
  assert.equal(createWormSharedStore({ env, fetchImpl }), null);
  const tournamentEnv = { ...env, WORM_REDIS_NAMESPACE: 'pronos-worm-tournament' };
  assert.throws(() => createWormSharedStore({ env: {
    ...tournamentEnv, KV_REST_API_TOKEN: undefined, WORM_REDIS_REST_TOKEN: 'manual-token',
  }, fetchImpl }), /worm_store_unavailable/);
  const store = createWormSharedStore({ env: {
    ...tournamentEnv, WORM_REDIS_REST_URL: 'https://manual.upstash.io', WORM_REDIS_REST_TOKEN: 'manual-token',
  }, fetchImpl });
  assert.deepEqual(await store.reserve('pages'), { ok: true });
});

function uniqueMarketId(index) {
  return BASE58[Math.floor(index / BASE58.length)] + BASE58[index % BASE58.length] + MARKET_ID.slice(2);
}

async function request(handler, query, session = 0, path = '/api/worm-preview', method = 'GET') {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ url: `${path}?${query}`, method, headers: { cookie: `test-session=session-${session}` } }, res);
  return res;
}

function mockedWormFetch(calls, upstreamStatus) {
  return async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.worm.wtf');
    assert.equal(options?.method ?? 'GET', 'GET');
    const match = url.pathname.match(/^\/markets\/([^/]+)\/(?:(book|candles)\/)?$/);
    assert.ok(match, `Unexpected Worm path ${url.pathname}`);
    const [, id, endpoint = 'market'] = match;
    calls.push({ endpoint, id });
    const status = upstreamStatus();
    if (status !== 200) return new Response(null, { status, headers: { 'Retry-After': '15' } });
    if (endpoint === 'market') {
      assert.equal(url.search, '');
      return Response.json({ data: {
        condition_id: id, title: 'Preview test market', state: 'open', category: 'wtf',
        config: { kind: 'orderbook' }, last_trade_price: '0.43',
        outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
      } });
    }
    if (endpoint === 'book') {
      assert.ok(['1', '100'].includes(url.searchParams.get('depth')));
      const isYes = url.searchParams.get('is_yes') === 'true';
      return Response.json({ data: {
        market: id, is_yes: isYes,
        bid: [{ price: '0.41', total_amount: '23' }],
        ask: [{ price: '0.45', total_amount: '20' }],
      } });
    }
    const interval = url.searchParams.get('interval');
    assert.ok(['5m', '30m'].includes(interval));
    assert.equal(url.searchParams.get('is_yes'), 'true');
    const end = Number(url.searchParams.get('end_time'));
    assert.equal(end - Number(url.searchParams.get('start_time')), interval === '5m' ? 3600 : 10 * 86_400);
    return Response.json({ data: [{
      timestamp: end - (interval === '5m' ? 300 : 1800),
      open: '0.41', high: '0.46', low: '0.40', close: '0.45', volume: '20', is_yes: true,
    }], meta: { is_yes: true } });
  };
}

// Every operation mutates its shared state before yielding, like the Redis
// commands used by the preview handlers. The handlers have independent local state.
function sharedStoreFixture(now) {
  const cache = new Map();
  const locks = new Map();
  const budgets = { cards: 60, pages: 20 };
  const reservations = { cards: [], pages: [] };
  let blockedUntil = 0;
  const active = (entries, key) => {
    const entry = entries.get(key);
    return entry?.expiresAt > now() ? entry.value : null;
  };
  return {
    async reserve(lane) {
      assert.ok(Object.hasOwn(budgets, lane));
      if (blockedUntil > now()) return { ok: false, retryAfterMs: blockedUntil - now() };
      reservations[lane] = reservations[lane].filter(issuedAt => issuedAt > now() - 60_000);
      if (reservations[lane].length >= budgets[lane]) {
        return { ok: false, retryAfterMs: reservations[lane][0] + 60_000 - now() };
      }
      reservations[lane].push(now());
      return { ok: true };
    },
    async cooldown(retryMs) { blockedUntil = Math.max(blockedUntil, now() + retryMs); },
    async read(key) { return structuredClone(active(cache, key)); },
    async acquire(key, owner, ttlMs) {
      if (active(locks, key) !== null) return false;
      locks.set(key, { value: owner, expiresAt: now() + ttlMs });
      return true;
    },
    async publish(key, owner, value, ttlMs) {
      if (active(locks, key) !== owner) return false;
      cache.set(key, { value: structuredClone(value), expiresAt: now() + ttlMs });
      locks.delete(key);
      return true;
    },
    async release(key, owner) {
      return active(locks, key) === owner && locks.delete(key);
    },
  };
}

function previewFixture({ upstreamStatus = () => 200 } = {}) {
  let current = Date.now();
  const now = () => current;
  const calls = [];
  const sharedStore = sharedStoreFixture(now);
  const options = { env: ENV, now, fetchImpl: mockedWormFetch(calls, upstreamStatus), sharedStore };
  const newHandler = () => createWormPreviewHandler(options);
  return { calls, sharedStore, newHandler, now, advance: ms => { current += ms; } };
}

test('100 preview sessions share one Worm card read across separate handlers', async () => {
  const { calls, newHandler } = previewFixture();
  const handlers = Array.from({ length: 10 }, newHandler);
  const warm = await request(newHandler(), cardsQuery(MARKET_ID));
  assert.equal(warm.code, 200);
  const [book] = warm.body.data.books;
  assert.ok(book.observedAt);
  assert.equal(book.outcomes.yes.bestAsk, '0.45');
  assert.equal(book.outcomes.no.bestAsk, '0.59');

  const results = await Promise.all(Array.from({ length: 100 }, (_, index) =>
    request(handlers[index % handlers.length], cardsQuery(MARKET_ID), index + 1)));
  for (const result of results) {
    assert.equal(result.code, 200);
    assert.deepEqual(result.body.data.books, [book]);
    assert.equal(result.body.policy.tradingEnabled, false);
    assert.equal(result.body.policy.fundingEnabled, false);
  }
  assert.deepEqual(calls, [{ endpoint: 'book', id: MARKET_ID }]);
});

test('a later empty Worm book leaves a stale reference for a different preview instance', async () => {
  let current = Date.now();
  let empty = false;
  let upstreamCalls = 0;
  const now = () => current;
  const sharedStore = sharedStoreFixture(now);
  const handler = () => createWormPreviewHandler({ env: ENV, now, sharedStore,
    book: async () => {
      upstreamCalls += 1;
      return { bestAsk: empty ? null : '0.41', bestBid: empty ? null : '0.39', observedAt: new Date(now()).toISOString() };
    },
  });
  const first = await request(handler(), cardsQuery(MARKET_ID));
  const initial = first.body.data.books[0];
  assert.equal(initial.bestAsk, '0.41');

  empty = true;
  current += 3 * 60_000;
  const later = await request(handler(), cardsQuery(MARKET_ID), 2);
  assert.deepEqual(later.body.data.books[0], { ...initial, stale: true });
  assert.equal(later.headers['Cache-Control'], 'no-store');

  await request(handler(), cardsQuery(MARKET_ID), 3);
  assert.equal(upstreamCalls, 2);

  empty = false;
  current += 21_000;
  const refreshed = await request(handler(), cardsQuery(MARKET_ID), 4);
  assert.equal(refreshed.body.data.books[0].observedAt, new Date(current).toISOString());
  assert.equal(refreshed.body.data.books[0].stale, undefined);
});

test('overlapping cold reads across instances share one chart fetch', async () => {
  const { calls, newHandler } = previewFixture();
  const handlers = Array.from({ length: 10 }, newHandler);
  const results = await Promise.all(handlers.map((handler, index) => request(handler, chartQuery(MARKET_ID), index)));
  const first = results[0];
  assert.equal(first.code, 200);
  assert.deepEqual(first.body.data.series.map(series => series.data[0].p), [45, 55]);
  for (const result of results) assert.deepEqual(result.body.data, first.body.data);
  assert.deepEqual(calls, [{ endpoint: 'candles', id: MARKET_ID }]);
});

test('separate card and page budgets cap concurrent cold misses across instances', async () => {
  const { calls, newHandler } = previewFixture();
  const handlers = Array.from({ length: 10 }, newHandler);
  const cards = Array.from({ length: 65 }, (_, index) => cardsQuery(uniqueMarketId(index)));
  const charts = Array.from({ length: 25 }, (_, index) => chartQuery(uniqueMarketId(index)));
  const cardReads = Promise.all(cards.map((query, index) => request(handlers[index % handlers.length], query, index)));
  const chartReads = Promise.all(charts.map((query, index) => request(handlers[index % handlers.length], query, index + 65)));
  const [cardResults, chartResults] = await Promise.all([cardReads, chartReads]);

  assert.equal(calls.filter(({ endpoint }) => endpoint === 'book').length, 60);
  assert.equal(calls.filter(({ endpoint }) => endpoint === 'candles').length, 20);
  assert.equal(cardResults.filter(({ body }) => body.data.books[0].observedAt != null).length, 60);
  for (const result of cardResults.filter(({ body }) => body.data.books[0].observedAt == null)) {
    assert.equal(result.code, 200);
    assert.equal(result.body.data.books[0].bestAsk, null);
    assert.equal(result.body.data.books[0].bestBid, null);
    assert.ok(result.body.data.retryAfterMs > 0);
  }
  assert.equal(chartResults.filter(({ code }) => code === 200).length, 20);
  const chartShortages = chartResults.filter(({ code }) => code === 429);
  assert.equal(chartShortages.length, 5);
  for (const result of chartShortages) assert.ok(Number(result.headers['Retry-After']) > 0);
});

test('a snapshot charges the pages budget for its market, book and chart calls separately', async () => {
  const { calls, newHandler } = previewFixture();
  const chartHandler = newHandler();
  const charts = await Promise.all(Array.from({ length: 18 }, (_, index) =>
    request(chartHandler, chartQuery(uniqueMarketId(index)), index)));
  assert.ok(charts.every(({ code }) => code === 200));
  const snapshot = await request(newHandler(), `view=snapshot&marketId=${MARKET_ID}`);
  assert.equal(snapshot.code, 429);
  const snapshotCalls = calls.filter(({ id }) => id === MARKET_ID);
  assert.deepEqual(snapshotCalls.map(({ endpoint }) => endpoint), ['market', 'book']);
  assert.equal(calls.length, 20);

  const cards = await request(newHandler(), cardsQuery(MARKET_ID));
  assert.equal(cards.code, 200);
  assert.equal(cards.body.data.books[0].bestAsk, '0.45');
  assert.equal(calls.length, 21);
});

test('a provider 429 labels retained data stale and pauses cold chart calls across instances', async () => {
  let status = 200;
  const { calls, newHandler, advance } = previewFixture({ upstreamStatus: () => status });
  const warm = await request(newHandler(), cardsQuery(MARKET_ID));
  assert.equal(warm.code, 200);
  const [book] = warm.body.data.books;
  assert.ok(book.observedAt);
  const warmChart = await request(newHandler(), chartQuery(MARKET_ID));
  assert.equal(warmChart.code, 200);

  advance(31_000);
  status = 429;
  const fallback = await request(newHandler(), cardsQuery(MARKET_ID), 2);
  assert.equal(fallback.code, 200);
  assert.equal(fallback.body.data.books[0].stale, true);
  assert.equal(fallback.body.data.books[0].observedAt, book.observedAt);
  assert.deepEqual(fallback.body.data.books[0].outcomes, book.outcomes);
  assert.ok(fallback.body.data.retryAfterMs > 0);
  assert.equal(fallback.headers['Cache-Control'], 'no-store');

  const staleChart = await request(newHandler(), chartQuery(MARKET_ID), 3);
  assert.equal(staleChart.code, 200);
  assert.equal(staleChart.body.data.stale, true);
  assert.equal(staleChart.body.data.sampledAt, warmChart.body.data.sampledAt);
  assert.deepEqual(staleChart.body.data.series, warmChart.body.data.series);
  assert.equal(staleChart.headers['Cache-Control'], 'no-store');
  assert.ok(staleChart.body.data.retryAfterMs > 0);

  const coldChart = await request(newHandler(), chartQuery(uniqueMarketId(0)), 4);
  assert.equal(coldChart.code, 429);
  assert.ok(Number(coldChart.headers['Retry-After']) > 0);
  assert.deepEqual(calls.map(({ endpoint }) => endpoint), ['book', 'candles', 'book']);
});

test('a configured shared store outage does not bypass the Worm traffic limit', async () => {
  const { calls, newHandler, sharedStore } = previewFixture();
  const unavailable = async () => { throw new Error('test store unavailable'); };
  Object.assign(sharedStore, { read: unavailable, acquire: unavailable, reserve: unavailable });
  const [cards, chart] = await Promise.all([
    request(newHandler(), cardsQuery(MARKET_ID)),
    request(newHandler(), chartQuery(MARKET_ID)),
  ]);
  assert.equal(cards.code, 200);
  assert.equal(cards.body.data.books[0].observedAt, null);
  assert.equal(cards.body.data.books[0].bestAsk, null);
  assert.equal(chart.code, 503);
  assert.deepEqual(calls, []);
});

test('Vercel requests with missing or invalid shared storage stop before reaching Worm', async () => {
  const calls = [];
  const fetchImpl = input => { calls.push(input); assert.fail('Unexpected provider fetch'); };
  for (const storage of [{}, { WORM_REDIS_REST_URL: 'https://invalid.example', WORM_REDIS_REST_TOKEN: 'test-token' }]) {
    const handler = createWormPreviewHandler({ env: { ...ENV, VERCEL: '1', ...storage }, fetchImpl });
    for (const query of [cardsQuery(MARKET_ID), chartQuery(MARKET_ID)]) {
      const { code, body } = await request(handler, query);
      assert.equal(code, 503);
      assert.equal(body.error, 'worm_store_unavailable');
    }
  }
  assert.deepEqual(calls, []);
});

test('shared preview keeps checkout and Meld disabled for an authenticated request', async () => {
  const { now, sharedStore } = previewFixture();
  const calls = [];
  const unexpectedFetch = input => { calls.push(input); assert.fail('Unexpected provider fetch'); };
  const preview = createWormPreviewHandler({
    env: { ...ENV, WORM_MELD_API_KEY: 'test-meld-key' }, now, sharedStore, fetchImpl: unexpectedFetch,
    fx: async () => ({ bid: '19.9', ask: '20', timeMs: now() }),
    session: () => ({ sub: 'test-user' }),
  });
  const funding = await request(preview, 'view=funding&direction=deposit&mxnAmount=100', 1);
  assert.equal(funding.code, 200);
  assert.equal(funding.body.data.executable, false);
  assert.equal(funding.body.data.options.find(option => option.id === 'meld')?.reason, 'disabled');
  const trade = await request(preview, `view=trade&marketId=${MARKET_ID}&outcome=yes&side=buy&mxnAmount=100`, 1, '/api/worm-preview', 'POST');
  assert.equal(trade.code, 405);
  const checkout = createMxnCheckoutHandler({ env: ENV, data: { markets: unexpectedFetch } });
  const blocked = await request(checkout, 'action=markets', 1, '/api/mxn-checkout');
  assert.equal(blocked.code, 404);
  assert.equal(blocked.body.error, 'mxn_checkout_disabled');
  assert.deepEqual(calls, []);
});

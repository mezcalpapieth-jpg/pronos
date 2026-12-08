import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormPreviewHandler } from '../worm-preview.js';
import { WORM_EVENT_VOLUME_BATCH_SIZE } from './worm-event-volumes.js';
import { createWormSharedStore } from './worm-shared-store.js';
import { wormSharedReadStoreKey } from './worm-shared-reads.js';

const EVENT_ID = '5N5PfUTFJJGT1YXJ6p5meUrcXFkRQaBdP1MoT7k36wx6';
const OTHER_ID = '7'.repeat(43);
const NOW = Date.UTC(2026, 11, 5);
const CHILD_SUFFIXES = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const childId = index => EVENT_ID.slice(0, -2) + 'x' + CHILD_SUFFIXES[index];
const eventQuery = `view=event&eventId=${EVENT_ID}`;
const volumeQuery = `view=event_volumes&eventId=${EVENT_ID}`;

async function request(handler, query, method = 'GET') {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ url: `/api/worm-preview?${query}`, method, headers: {} }, res);
  return res;
}

function upstreamEvent(count) {
  return { condition_id: EVENT_ID, title: 'Governor of Campeche', category: 'politics', markets: Array.from({ length: count }, (_, index) => ({
    condition_id: childId(index), event: { condition_id: EVENT_ID }, title: `Candidate ${index}`,
    state: index % 2 === 0 ? 'open' : 'resolved', category: 'politics',
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  })) };
}

test('only an explicit volume request reads the verified event children, including resolved markets', async () => {
  const calls = [];
  const count = 35;
  let concurrent = 0;
  let peak = 0;
  const handler = createWormPreviewHandler({ env: { WORM_PREVIEW_ENABLED: 'true' }, now: () => NOW,
    fetchImpl: async (target, options) => {
      const url = new URL(target);
      assert.equal(url.origin, 'https://api.worm.wtf');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.equal(url.search, '');
      calls.push(url.pathname);
      if (url.pathname === `/events/${EVENT_ID}/`) return Response.json({ data: upstreamEvent(count), error: null });
      if (url.pathname === `/events/${OTHER_ID}/`) return Response.json({ data: null, error: 'not_found' }, { status: 404 });
      const index = upstreamEvent(count).markets.findIndex(market => url.pathname === `/markets/${market.condition_id}/stats/`);
      assert.ok(index >= 0, 'Unexpected child stats request');
      peak = Math.max(peak, ++concurrent);
      await new Promise(resolve => setImmediate(resolve));
      concurrent--;
      if (index === 0) return Response.json({ error: 'not_found' }, { status: 404 });
      if (index === 3) return Response.json({ data: { total_volume: 'NaN' }, error: null });
      return Response.json({ data: { total_volume: index === 1 ? '0.00' : '3175.19', total_volume_24h: '953.25' }, error: null });
    },
  });

  assert.equal((await request(handler, eventQuery)).code, 200);
  assert.deepEqual(calls, [`/events/${EVENT_ID}/`]);
  for (const invalid of ['view=event_volumes', 'view=event_volumes&eventId=../markets', `${volumeQuery}&offset=33`,
    `${volumeQuery}&offset=32&offset=0`, `${volumeQuery}&offset=032`, `${volumeQuery}&marketId=${OTHER_ID}`]) {
    assert.equal((await request(handler, invalid)).code, 400);
  }
  assert.equal((await request(handler, volumeQuery, 'POST')).code, 405);
  assert.deepEqual(calls, [`/events/${EVENT_ID}/`]);
  assert.equal((await request(handler, `view=event_volumes&eventId=${OTHER_ID}`)).code, 502);
  assert.equal((await request(handler, `${volumeQuery}&offset=64`)).code, 400);
  assert.equal(calls.filter(path => path.endsWith('/stats/')).length, 0);

  const first = await request(handler, volumeQuery);
  assert.equal(first.code, 200);
  assert.equal(first.headers['Cache-Control'], 'no-store');
  assert.equal(first.body.policy.tradingEnabled, false);
  assert.equal(first.body.data.readOnly, true);
  assert.equal(first.body.data.nextOffset, WORM_EVENT_VOLUME_BATCH_SIZE);
  assert.deepEqual(first.body.data.coverage, { known: 30, returned: 32, total: count });
  assert.deepEqual(first.body.data.markets.slice(0, 4), [null, 0, 3175.19, null].map((totalVolume, index) => ({
    id: childId(index), totalVolume, observedAt: totalVolume == null ? null : new Date(NOW).toISOString(), stale: false,
  })));
  assert.equal(first.body.data.retryAfterMs, 30_000);
  assert.equal(peak, 4);
  const next = await request(handler, `${volumeQuery}&offset=${first.body.data.nextOffset}`);
  assert.equal(next.body.data.nextOffset, null);
  assert.deepEqual(next.body.data.coverage, { known: 3, returned: 3, total: count });
  assert.deepEqual(next.body.data.markets.map(row => row.id), [32, 33, 34].map(childId));
  assert.equal(calls.filter(path => path.endsWith('/stats/')).length, count);
});

test('shared event validation and volume cache are reused, while the cards budget protects stale reads', async () => {
  const records = new Map();
  const locks = new Map();
  const reservations = [];
  let current = NOW;
  let retryAfterMs = 0;
  const now = () => current;
  const store = {
    async read(key) { return records.get(key); },
    async readMany(keys) { return keys.map(key => records.get(key)); },
    async acquire(key, owner) {
      if (locks.has(key)) return false;
      locks.set(key, owner);
      return true;
    },
    async publish(key, owner, record) {
      assert.equal(locks.get(key), owner);
      records.set(key, record);
      locks.delete(key);
      return true;
    },
    async release(key, owner) {
      if (locks.get(key) === owner) locks.delete(key);
    },
    async reserve(lane) {
      reservations.push(lane);
      return lane === 'cards' && retryAfterMs ? { ok: false, retryAfterMs } : { ok: true };
    },
  };
  const makeHandler = () => createWormPreviewHandler({ env: { WORM_PREVIEW_ENABLED: 'true', VERCEL: '1' }, now,
    sharedStore: store,
    book: async () => ({ bestBid: '0.41', bestAsk: '0.45', observedAt: new Date(current).toISOString() }),
    fetchImpl: async target => new URL(target).pathname.endsWith('/stats/')
      ? Response.json({ data: { total_volume: '1.50' }, error: null })
      : Response.json({ data: upstreamEvent(2), error: null }),
  });
  await request(makeHandler(), `${eventQuery}&lang=es`);
  const first = await request(makeHandler(), volumeQuery);
  assert.equal(first.code, 200);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards']);
  const cached = await request(makeHandler(), volumeQuery);
  assert.deepEqual(cached.body.data, first.body.data);
  const cardQuery = `view=card_books&marketIds=${[childId(0), childId(1)].join(',')}`;
  const cards = await request(makeHandler(), cardQuery);
  assert.equal(cards.code, 200);
  assert.deepEqual(cards.body.data.volumes, first.body.data.markets);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards']);

  current += 300_001;
  retryAfterMs = 42_000;
  const stale = await request(makeHandler(), volumeQuery);
  assert.equal(stale.code, 200);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards', 'pages', 'cards', 'cards']);
  assert.equal(stale.body.data.retryAfterMs, retryAfterMs);
  assert.deepEqual(stale.body.data.markets, first.body.data.markets.map(row => ({ ...row, stale: true })));
  assert.equal(stale.headers['Cache-Control'], 'no-store');
  const staleCards = await request(makeHandler(), cardQuery);
  assert.deepEqual(staleCards.body.data.volumes, stale.body.data.markets);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards', 'pages', 'cards', 'cards']);
});

test('card books read one batch of existing volume records without requesting Worm stats', async () => {
  const [zeroId, staleId, unknownId, expiredId] = [0, 1, 2, 3].map(childId);
  const cacheReads = [];
  const wormCalls = [];
  const observedAt = new Date(NOW - 360_000).toISOString();
  const known = (id, totalVolume) => ({ id, totalVolume, observedAt, stale: false });
  const volumeKey = id => wormSharedReadStoreKey(`market-volume:v1:${id}`);
  const records = new Map([
    [volumeKey(zeroId), { data: known(zeroId, 0), freshUntil: NOW + 100, staleUntil: NOW + 1000 }],
    [volumeKey(staleId), { data: known(staleId, 125.25), freshUntil: NOW - 1, staleUntil: NOW + 1000 }],
    [volumeKey(expiredId), { data: known(expiredId, 20), freshUntil: NOW - 100, staleUntil: NOW - 1 }],
  ]);
  let volumeCacheUnavailable = false;
  const store = {
    async read(key) { return records.get(key); },
    async readMany(keys) {
      cacheReads.push(keys);
      if (volumeCacheUnavailable) throw new Error('test Redis read failure');
      return keys.map(key => records.get(key) ?? null);
    },
    async acquire() { return true; },
    async release() { return true; },
    async publish(key, _owner, record) { records.set(key, record); return true; },
    async reserve() { return { ok: true }; },
  };
  const handler = createWormPreviewHandler({ env: { WORM_PREVIEW_ENABLED: 'true' }, now: () => NOW,
    sharedStore: store, book: async ({ marketId }) => {
      wormCalls.push(marketId);
      return { bestBid: '0.41', bestAsk: '0.45', observedAt };
    },
    fetchImpl: async (target) => { throw new Error(`Unexpected Worm request: ${target}`); },
  });
  const ids = [zeroId, staleId, unknownId, expiredId];
  const query = `view=card_books&marketIds=${ids.join(',')}`;
  const result = await request(handler, query);
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.data.volumes, [known(zeroId, 0), { ...known(staleId, 125.25), stale: true }]);
  assert.deepEqual(result.body.data.books.map(row => row.bestAsk), ids.map(() => '0.45'));
  assert.deepEqual(cacheReads, [ids.map(volumeKey)]);
  assert.deepEqual(wormCalls, ids);

  volumeCacheUnavailable = true;
  const fallback = await request(handler, query);
  assert.equal(fallback.code, 200);
  assert.equal(fallback.body.data.volumes, undefined);
  assert.deepEqual(fallback.body.data.books, result.body.data.books);
  assert.deepEqual(wormCalls, ids);
});

test('detail volume reads one stats URL using the pages lane and shares fresh and stale cache data', async () => {
  const [detailId, unknownId, malformedId] = [0, 1, 2].map(childId);
  const records = new Map();
  const locks = new Set();
  const calls = [];
  let timestamp = NOW;
  let retryAfterMs = 0;
  const store = {
    async read(key) { return records.get(key); },
    async readMany(keys) { return keys.map(key => records.get(key)); },
    async acquire(key) {
      if (locks.has(key)) return false;
      locks.add(key);
      return true;
    },
    async release(key) { locks.delete(key); },
    async publish(key, _owner, record) {
      records.set(key, record);
      locks.delete(key);
      return true;
    },
    async reserve(lane) {
      assert.equal(lane, 'pages');
      return retryAfterMs ? { ok: false, retryAfterMs } : { ok: true };
    },
  };
  const handler = createWormPreviewHandler({ env: { WORM_PREVIEW_ENABLED: 'true', VERCEL: '1' },
    now: () => timestamp, sharedStore: store, fetchImpl: async (target, options) => {
      calls.push(target);
      assert.equal(options.credentials, 'omit');
      if (target.endsWith('/' + unknownId + '/stats/')) return Response.json({}, { status: 404 });
      if (target.endsWith('/' + malformedId + '/stats/')) return Response.json({ data: { total_volume: '-5' } });
      return Response.json({ data: { total_volume: '0.00' }, error: null });
    } });
  const path = id => 'view=market_volume&marketId=' + id;
  assert.equal((await request(handler, path(detailId), 'POST')).code, 405);
  assert.equal((await request(handler, path('../stats'))).code, 400);
  assert.equal((await request(handler, path(detailId) + '&marketId=' + malformedId)).code, 400);
  assert.equal(calls.length, 0);

  const detail = await request(handler, path(detailId));
  const zero = { id: detailId, totalVolume: 0, observedAt: new Date(NOW).toISOString(), stale: false };
  assert.equal(detail.headers['Cache-Control'], 'no-store');
  assert.equal(detail.body.policy.tradingEnabled, false);
  assert.deepEqual(detail.body.data, { source: 'worm', readOnly: true, volume: zero });
  assert.deepEqual((await request(handler, path(detailId))).body.data, detail.body.data);
  assert.deepEqual(calls, ['https://api.worm.wtf/markets/' + detailId + '/stats/']);

  const unavailable = id => ({ id, totalVolume: null, observedAt: null, stale: false });
  assert.deepEqual((await request(handler, path(unknownId))).body.data.volume, unavailable(unknownId));
  assert.deepEqual((await request(handler, path(malformedId))).body.data.volume, unavailable(malformedId));
  assert.equal(calls.length, 3);

  timestamp += 300_001;
  retryAfterMs = 42_000;
  const stale = await request(handler, path(detailId));
  assert.deepEqual(stale.body.data, { source: 'worm', readOnly: true, volume: { ...zero, stale: true }, retryAfterMs });
  assert.equal(calls.length, 3);
  const cached = await request(handler, 'view=cached_volumes&marketIds=' + [detailId, unknownId, malformedId].join(','));
  assert.deepEqual(cached.body.data.markets, [stale.body.data.volume]);
});

test('the batched display endpoint only reads retained stats from the cache', async () => {
  const [fresh, stale, invalid, expired, unknown] = [0, 1, 2, 3, 4].map(childId);
  const known = (id, totalVolume) => ({ id, totalVolume, observedAt: new Date(NOW - 1_000).toISOString(), stale: false });
  const key = id => wormSharedReadStoreKey('market-volume:v1:' + id);
  const records = new Map([
    [key(fresh), { data: known(fresh, 0), freshUntil: NOW + 100, staleUntil: NOW + 200 }],
    [key(stale), { data: known(stale, 100), freshUntil: NOW - 100, staleUntil: NOW + 100 }],
    [key(invalid), { data: known(invalid, -1), freshUntil: NOW + 100, staleUntil: NOW + 200 }],
    [key(expired), { data: known(expired, 10), freshUntil: NOW - 200, staleUntil: NOW - 100 }],
  ]);
  const reads = [];
  let redisError = false;
  const store = { async readMany(keys) {
    reads.push(keys);
    if (redisError) throw new Error('test Redis read failure');
    return keys.map(key => records.get(key));
  } };
  const handler = createWormPreviewHandler({ env: { WORM_PREVIEW_ENABLED: 'true' }, now: () => NOW,
    sharedStore: store, fetchImpl: async () => {
      assert.fail('cached_volumes must never contact Worm');
    } });
  const ids = [fresh, stale, invalid, expired, unknown];
  const query = 'view=cached_volumes&marketIds=' + ids.join(',');
  for (const invalidIds of ['', 'bad', [fresh, fresh].join(','), Array.from({ length: 33 }, (_, i) => childId(i)).join(',')]) {
    assert.equal((await request(handler, 'view=cached_volumes&marketIds=' + invalidIds)).code, 400);
  }
  assert.equal(reads.length, 0);
  const result = await request(handler, query);
  assert.equal(result.code, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.deepEqual(result.body.data, { source: 'worm', readOnly: true,
    markets: [known(fresh, 0), { ...known(stale, 100), stale: true }] });
  assert.deepEqual(reads, [ids.map(key)]);
  redisError = true;
  assert.deepEqual((await request(handler, query)).body.data.markets, []);
});

test('the Redis reader uses one MGET for cache keys in their requested order', async () => {
  const commands = [];
  const record = { data: { totalVolume: 0 } };
  const store = createWormSharedStore({ env: { WORM_REDIS_REST_URL: 'https://test.upstash.io', WORM_REDIS_REST_TOKEN: 'test' },
    fetchImpl: async (_url, { body }) => {
      commands.push(JSON.parse(body));
      return Response.json({ result: [JSON.stringify(record), null, 'invalid JSON'] });
    },
  });
  assert.deepEqual(await store.readMany(['stats:1', 'stats:2', 'stats:3']), [record, null, null]);
  assert.equal(commands.length, 1);
  const [method, script, count, ...keys] = commands[0];
  assert.equal(method, 'EVAL');
  assert.match(script, /MGET/);
  assert.equal(count, 3);
  assert.equal(new Set(keys).size, 3);
  assert.ok(keys.every(key => /^worm:\{pronos-worm\}:cache:[a-f0-9]{64}$/.test(key)));
});

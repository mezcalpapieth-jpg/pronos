import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormPreviewHandler } from '../worm-preview.js';
import { WORM_EVENT_VOLUME_BATCH_SIZE } from './worm-event-volumes.js';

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
  const cardQuery = `view=market_volumes&marketIds=${childId(0)},${childId(1)}`;
  const cards = await request(makeHandler(), cardQuery);
  assert.equal(cards.code, 200);
  assert.deepEqual(cards.body.data, { source: 'worm', readOnly: true, markets: first.body.data.markets });
  for (const invalid of ['view=market_volumes', 'view=market_volumes&marketIds=../stats',
    `view=market_volumes&marketIds=${childId(0)},${childId(0)}`,
    `view=market_volumes&marketIds=${Array.from({ length: 7 }, (_, index) => childId(index)).join(',')}`]) {
    assert.equal((await request(makeHandler(), invalid)).code, 400);
  }
  assert.equal((await request(makeHandler(), cardQuery, 'POST')).code, 405);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards']);

  current += 300_001;
  retryAfterMs = 42_000;
  const stale = await request(makeHandler(), volumeQuery);
  assert.equal(stale.code, 200);
  assert.deepEqual(reservations, ['pages', 'cards', 'cards', 'pages', 'cards', 'cards']);
  assert.equal(stale.body.data.retryAfterMs, retryAfterMs);
  assert.deepEqual(stale.body.data.markets, first.body.data.markets.map(row => ({ ...row, stale: true })));
  assert.equal(stale.headers['Cache-Control'], 'no-store');
});

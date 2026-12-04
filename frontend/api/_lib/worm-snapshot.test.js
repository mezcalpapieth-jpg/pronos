import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWormSnapshotService } from './worm-snapshot.js';

const ID = '7n9G9WfQ2V7d6hM3XK8pQ4LwR2eY6aT1uJ5cB8mN3qPz';
const NOW = Date.parse('2026-12-03T00:00:00Z');
const END = NOW / 1000;
const DAY = 86_400;
const BAR = 1_800;

function market(extra = {}) {
  return { provider: 'polymarket', venues: [{ venue: 'polymarket' }], eventTitle: 'USMCA',
    title: 'Extended in 2026?', state: 'open', lastTradePrice: '0.11', ...extra };
}

function book(bids, asks, depthLimit = 100) {
  const levels = rows => rows.map(([price, shares]) => ({ price, shares }));
  return { bestBid: bids[0]?.[0], bestAsk: asks[0]?.[0], bids: levels(bids), asks: levels(asks),
    depthLimit, observedAt: new Date(NOW).toISOString() };
}

function history(candles = []) {
  return { candles, series: [{ key: 'yes', data: candles.map(candle => ({ t: candle.t, p: candle.close * 100 })) }] };
}

function fixture(bookData, historyData = history()) {
  return createWormSnapshotService({
    now: () => NOW,
    market: async () => market(),
    book: async () => bookData,
    history: async () => historyData,
  })({ marketId: ID });
}

function candle(t, close, volumeShares) {
  return { timestamp: t, open: close, high: close, low: close, close, volume: volumeShares, is_yes: true };
}

test('snapshot reads the YES book and 10 days of complete 30-minute candles in three provider requests', async () => {
  const requests = [];
  const getSnapshot = createWormSnapshotService({
    now: () => NOW,
    fetchImpl: async (url, init) => {
      assert.equal(init?.method ?? 'GET', 'GET');
      const uri = new URL(url);
      requests.push(uri);
      let data;
      if (uri.pathname.endsWith('/book/')) {
        data = { market: ID, is_yes: true, bid: [{ price: '0.015', total_amount: '1000' }],
          ask: [{ price: '0.044', total_amount: '1000' }] };
      } else if (uri.pathname.endsWith('/candles/')) {
        data = [candle(END - 7 * DAY - BAR, '0.1', '123'), candle(END - 7 * DAY, '0.07', '100'),
          candle(END - DAY - BAR, '0.02', '2000'), candle(END - DAY, '0.5', '4000'),
          candle(END - BAR, '0.03', '12.5'), candle(END - BAR + 30, '0.99', '9999')];
      } else {
        data = { condition_id: ID, title: 'Extended in 2026?', event: { title: 'USMCA' }, state: 'open',
          last_trade_price: '0.11', config: { kind: 'polymarket' }, venues: [{ venue: 'polymarket' }],
          outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }] };
      }
      return new Response(JSON.stringify({ data, error: null, meta: {} }));
    },
  });

  const data = await getSnapshot({ marketId: ID });
  assert.deepEqual(requests.map(url => [url.pathname, Object.fromEntries(url.searchParams)]), [
    [`/markets/${ID}/`, {}],
    [`/markets/${ID}/book/`, { depth: '100', is_yes: 'true' }],
    [`/markets/${ID}/candles/`, { start_time: String(END - 10 * DAY), end_time: String(END), interval: '30m', is_yes: 'true' }],
  ]);
  assert.deepEqual(data.price, { mid: 0.0295, bestBid: 0.015, bestAsk: 0.044, spread: 0.029,
    lastTrade: 0.11, quality: 'ok' });
  assert.deepEqual(data.liquidity, { bidUsdc: 15, askUsdc: 44, bandPoints: 5, scope: 'primary_venue',
    sufficient: false, depthLimited: false });
  assert.deepEqual(data.movement, { change24hPoints: 0.95, change7dPoints: -7.05,
    volume24hShares: 4012.5, lastCandleAt: new Date(NOW).toISOString() });
  assert.deepEqual(data.sparkline, [{ t: END - 7 * DAY, p: 7 }, { t: END - DAY - BAR, p: 2 },
    { t: END - DAY, p: 50 }, { t: END - BAR, p: 3 }]);
  assert.equal(data.venue, 'polymarket');
  assert.equal(data.quoteOutcome, 'yes');
  assert.equal(data.readOnly, true);
});

test('wide, one-sided and empty books never produce movement from an implied substitute price', async () => {
  const oldHistory = history([{ t: END - 7 * DAY - BAR, close: 0.4, volumeShares: 12 }]);
  const wide = await fixture(book([['0.001', '2000']], [['0.998', '1000']]), oldHistory);
  assert.equal(wide.price.mid, 0.4995);
  assert.equal(wide.price.quality, 'wide');
  assert.equal(wide.liquidity.sufficient, false);
  assert.equal(wide.movement.change24hPoints, null);
  assert.equal(wide.movement.change7dPoints, null);
  assert.equal(wide.movement.volume24hShares, null);

  const oneSided = await fixture(book([], [['0.51', '1200']]), oldHistory);
  assert.deepEqual(oneSided.price, { mid: null, bestBid: null, bestAsk: 0.51,
    spread: null, lastTrade: 0.11, quality: 'one_sided' });
  assert.equal(oneSided.liquidity.askUsdc, null);
  assert.equal(oneSided.movement.change24hPoints, null);

  const empty = await fixture(book([], []));
  assert.equal(empty.price.quality, 'no_book');
  assert.equal(empty.liquidity.sufficient, false);
  assert.equal(empty.movement.lastCandleAt, null);
  assert.deepEqual(empty.sparkline, []);
});

test('depth includes exact band edges and marks enough visible liquidity on both sides', async () => {
  const shallow = await fixture(book([['0.15', '1000'], ['0.125', '2800'], ['0.12499999', '5000']],
    [['0.2', '1000'], ['0.225', '1400'], ['0.22500001', '5000']]));
  assert.equal(shallow.price.quality, 'ok');
  assert.equal(shallow.price.spread, 0.05);
  assert.deepEqual(shallow.liquidity, { bidUsdc: 500, askUsdc: 515, bandPoints: 5, scope: 'primary_venue',
    depthLimited: false, sufficient: true });

  const manyLevels = Array.from({ length: 100 }, (_, i) => [(0.51 + i / 10_000).toFixed(4), '5']);
  const limited = await fixture(book([['0.5', '1500']], manyLevels));
  assert.equal(limited.liquidity.depthLimited, true);
  assert.equal(limited.liquidity.sufficient, false);
  assert.equal(limited.liquidity.askUsdc, 257.475);
});

test('native Worm orderbook has Worm scope and unknown backend has no inferred venue', async () => {
  const getSnapshot = provider => createWormSnapshotService({
    now: () => NOW,
    market: async () => market({ provider, venues: [] }),
    book: async () => book([['0.5', '1000']], [['0.51', '1200']]),
    history: async () => history(),
  })({ marketId: ID });
  const native = await getSnapshot('orderbook');
  assert.equal(native.venue, 'worm');
  assert.equal(native.liquidity.scope, 'worm');
  const unknown = await getSnapshot('prop_amm');
  assert.equal(unknown.venue, null);
  assert.equal(unknown.liquidity.scope, null);
});

test('locked or crossed books are rejected before publishing prices or liquidity', async () => {
  for (const bid of ['0.51', '0.52']) {
    await assert.rejects(fixture(book([[bid, '1000']], [['0.51', '1000']])), { code: 'worm_invalid_data' });
  }
});

test('resolved snapshots retain reported history without making a book request or inferring the result', async () => {
  const getSnapshot = createWormSnapshotService({
    now: () => NOW,
    market: async () => market({ state: 'resolved', lastTradePrice: '1' }),
    book: async () => assert.fail('resolved markets do not need a current book'),
    history: async () => history([{ t: END - BAR, close: 1, volumeShares: 0 }]),
  });
  const data = await getSnapshot({ marketId: ID });
  assert.equal(data.state, 'resolved');
  assert.equal(data.price.lastTrade, 1);
  assert.equal(data.price.mid, null);
  assert.equal(data.price.quality, 'no_book');
  assert.equal(data.movement.change24hPoints, null);
  assert.equal(data.movement.volume24hShares, 0);
  assert.equal(Object.hasOwn(data, 'outcome'), false);
});

test('snapshot coalesces same-market reads for 15 seconds and retries an expired failed read', async () => {
  let requests = 0;
  let clock = NOW;
  const getSnapshot = createWormSnapshotService({
    now: () => clock,
    market: async () => {
      requests++;
      if (requests === 2) throw new Error('test upstream failure');
      return market();
    },
    book: async () => book([], []),
    history: async () => history(),
  });
  const input = { marketId: ID };
  const [first, concurrent] = await Promise.all([getSnapshot(input), getSnapshot(input)]);
  assert.equal(first, concurrent);
  assert.equal(requests, 1);
  clock += 14_999;
  assert.equal(await getSnapshot(input), first);
  clock++;
  await assert.rejects(getSnapshot(input), /test upstream failure/);
  assert.equal(requests, 2);
  await getSnapshot(input);
  assert.equal(requests, 3);
});

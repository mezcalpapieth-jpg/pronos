import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWormStreamService } from './worm-stream.js';

const markets = [...'123456789ABCDEFGHJKLM'].map((suffix, order) => ({
  marketId: `${'A'.repeat(43)}${suffix}`,
  label: `Mercado ${order + 1}`,
  category: 'finance',
  order,
}));
const readSnapshot = async ({ marketId }) => ({ marketId, readOnly: true });

test('curates up to 20 stream markets and isolates one failed snapshot', async () => {
  const brokenId = markets[8].marketId;
  const requested = [];
  const read = createWormStreamService({ markets: markets.slice(0, 20).reverse(), now: () => 0,
    snapshot: async ({ marketId }) => {
      requested.push(marketId);
      if (marketId === brokenId) throw new Error('upstream error body');
      return readSnapshot({ marketId });
    },
  });
  const result = await read();
  assert.equal(result.source, 'worm');
  assert.equal(result.readOnly, true);
  assert.equal(result.observedAt, '1970-01-01T00:00:00.000Z');
  assert.deepEqual(requested, markets.slice(0, 20).map(market => market.marketId));
  assert.deepEqual(result.errors, [{ marketId: brokenId, error: 'snapshot_unavailable' }]);
  assert.deepEqual(result.markets, markets.slice(0, 20)
    .filter(market => market.marketId !== brokenId)
    .map(market => ({ ...market, snapshot: { marketId: market.marketId, readOnly: true } })));
});

test('reads or rotates on-air metadata without fetching any market data', async () => {
  let at = 0;
  let reads = 0;
  const read = createWormStreamService({ markets: markets.slice(0, 2).reverse(), now: () => at,
    snapshot: input => { reads++; return readSnapshot(input); },
  });
  assert.deepEqual(await read({ only: 'onair' }), { onAir: {
    marketId: markets[0].marketId, scene: 'stream', alertsEnabled: false,
  } });
  at = 60_000;
  assert.equal((await read({ only: 'onair' })).onAir.marketId, markets[1].marketId);
  assert.equal(reads, 0);
  assert.equal((await read()).onAir.marketId, markets[1].marketId);
  assert.equal(reads, 2);
  at = 120_000;
  assert.equal((await read({ only: 'onair' })).onAir.marketId, markets[0].marketId);
  assert.equal(reads, 2);
});

test('coalesces overlapping stream reads and rejects snapshots for a different market', async () => {
  let reads = 0;
  const read = createWormStreamService({ markets: markets.slice(0, 1), now: () => 0,
    snapshot: () => { reads++; return readSnapshot({ marketId: markets[1].marketId }); },
  });
  const first = read();
  const second = read();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(reads, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(a.markets, []);
  assert.deepEqual(a.errors, [{ marketId: markets[0].marketId, error: 'snapshot_unavailable' }]);
  await read();
  assert.equal(reads, 2);
});

test('validates playlist size, identities, labels and rotation order', () => {
  for (const invalid of [[], markets, [{ ...markets[0], marketId: 'invalid' }],
    [{ ...markets[0], label: 'Uno dos tres cuatro cinco seis' }],
    [markets[0], { ...markets[1], marketId: markets[0].marketId }],
    [markets[0], { ...markets[1], order: markets[0].order }]]) {
    assert.throws(() => createWormStreamService({ markets: invalid, snapshot: readSnapshot }),
      /invalid_worm_stream_playlist/);
  }
});

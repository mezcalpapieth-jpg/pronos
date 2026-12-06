import assert from 'node:assert/strict';
import test from 'node:test';
import { wormEventVolume, wormLastTradeReference } from './wormMarketDisplay.js';

test('the last YES trade is a display reference, with an explicitly implied NO', () => {
  assert.deepEqual(wormLastTradeReference({ lastTradePrice: 0 }, 'yes'), { price: 0, implied: false });
  assert.deepEqual(wormLastTradeReference({ last_trade_price: '0.25' }, 'no'), { price: 0.75, implied: true });
  for (const raw of [null, '', '  ', false, -0.5, '2', 'NaN', '0x1', Infinity]) {
    assert.equal(wormLastTradeReference({ lastTradePrice: raw }, 'yes'), null);
  }
  assert.equal(wormLastTradeReference({ probabilityYes: 0.42 }, 'yes'), null);
  assert.equal(wormLastTradeReference({ lastTradePrice: 0.5 }, 'other'), null);
});

test('parent volume sums only known children, counts provider zeros and identifies partial or stale data', () => {
  const markets = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'c' }];
  const rows = new Map([['a', { totalVolume: 0 }], ['b', { totalVolume: 12.5, stale: true }],
    ['c', { totalVolume: null }], ['other', { totalVolume: 100 }]]);
  assert.deepEqual(wormEventVolume(markets, rows), { totalVolume: 12.5, known: 2, count: 3, stale: true });
  assert.deepEqual(wormEventVolume(markets, null), { totalVolume: null, known: 0, count: 3, stale: false });
  assert.deepEqual(wormEventVolume(markets.slice(0, 1), rows), { totalVolume: 0, known: 1, count: 1, stale: false });
});

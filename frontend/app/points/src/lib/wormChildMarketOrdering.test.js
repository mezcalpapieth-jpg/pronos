import assert from 'node:assert/strict';
import test from 'node:test';
import { isOpenWormChild, orderWormChildMarkets } from './wormChildMarketOrdering.js';

const now = Date.parse('2026-12-05T13:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const child = (id, fields) => ({ id, state: 'open', ...fields });
const ids = markets => markets.map(market => market.id);

test('default order stays in provider order and retains closed children', () => {
  const markets = [child('first'), child('closed', { state: 'resolved' }), child('last')];
  assert.equal(orderWormChildMarkets(markets, 'in-order'), markets);
});

test('Percentage ranks highest fresh YES buy price with last traded YES as reference', () => {
  const markets = [
    child('empty', { lastTradePrice: '0.5' }), child('old', { lastTradePrice: '0.8' }), child('above'), child('expired', { endAt: iso(0) }),
    child('invalid'), child('below'), child('favorite', { lastTradePrice: '0.01' }), child('even'), child('retained'), child('future'),
  ];
  const quotes = new Map([
    ['above', { bestAsk: '0.7', observedAt: iso(0) }],
    ['below', { bestAsk: 0.3, observedAt: iso(-1_000) }],
    ['even', { bestAsk: '0.5', observedAt: iso(0) }],
    ['favorite', { bestAsk: '0.95', observedAt: iso(0) }],
    ['old', { bestAsk: '0.5', observedAt: iso(-45_000) }],
    ['expired', { bestAsk: '0.5', observedAt: iso(0) }],
    ['invalid', { bestAsk: '50', observedAt: iso(0) }],
    ['retained', { bestAsk: '0.5', observedAt: iso(0), stale: true }],
    ['future', { bestAsk: '0.5', observedAt: iso(5_001) }],
  ]);
  assert.deepEqual(ids(orderWormChildMarkets(markets, 'percentage', { quotes, now })), [
    'favorite', 'old', 'above', 'empty', 'even', 'below', 'expired', 'invalid', 'retained', 'future',
  ]);
  assert.equal(isOpenWormChild(markets.find(market => market.id === 'expired'), now), false);
  assert.equal(isOpenWormChild(child('past-resolution', { resolutionAt: iso(-1) }), now), false);
});

test('Volume uses lifetime totals, ranks reported zero ahead of missing, and leaves ties stable', () => {
  const markets = [
    child('unknown', { totalVolume24h: 50_000 }), child('first-zero', { totalVolume: '0' }),
    child('top', { totalVolume: '1' }), child('same-first', { totalVolume: '10.05' }),
    child('same-second', { totalVolume: 10.05 }), child('invalid', { totalVolume: -1 }),
    child('second-zero'),
  ];
  const volumes = new Map([['top', 100.12], ['second-zero', 0], ['same-first', null]]);
  assert.deepEqual(ids(orderWormChildMarkets(markets, 'volume', { volumes })), [
    'top', 'same-first', 'same-second', 'first-zero', 'second-zero', 'unknown', 'invalid',
  ]);
});

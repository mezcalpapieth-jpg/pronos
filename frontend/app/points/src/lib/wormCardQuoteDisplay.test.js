import assert from 'node:assert/strict';
import test from 'node:test';
import { wormCardQuoteDisplay, wormLastTradeReference } from './wormCardQuoteDisplay.js';

test('last YES trade and implied NO preserve real zeros and reject invalid prices', () => {
  assert.deepEqual(wormLastTradeReference(0, 'yes'), { price: 0, implied: false });
  assert.deepEqual(wormLastTradeReference('0.25', 'no'), { price: 0.75, implied: true });
  assert.deepEqual(wormLastTradeReference('1', 'no'), { price: 0, implied: true });
  for (const raw of [null, '', '  ', false, -0.5, '2', 'NaN', '0x1', Infinity]) {
    assert.equal(wormLastTradeReference(raw, 'yes'), null);
  }
  assert.equal(wormLastTradeReference(0.5, 'other'), null);
});

test('card displays the fresh ask before the retained ask and uses last trade only for missing asks', () => {
  const liveAt = '2026-12-05T13:15:00Z';
  const retainedAt = '2026-12-05T13:12:00Z';
  const book = {
    outcomes: { yes: { bestAsk: 0, observedAt: liveAt }, no: { bestBid: 0.4, observedAt: liveAt } },
    references: { yes: { bestAsk: { price: 0.25, observedAt: retainedAt } } },
  };
  assert.deepEqual(wormCardQuoteDisplay(book, 'yes', 0.5), { price: 0, observedAt: liveAt, reference: false });
  delete book.outcomes.yes;
  assert.deepEqual(wormCardQuoteDisplay(book, 'yes', 0.5), { price: 0.25, observedAt: retainedAt, reference: true });
  assert.deepEqual(wormCardQuoteDisplay(book, 'no', 0.25), { price: 0.75, implied: true, lastTrade: true });
  assert.equal(wormCardQuoteDisplay(book, 'no', null), null);
  assert.equal(wormCardQuoteDisplay(null, 'yes', null), null);
});

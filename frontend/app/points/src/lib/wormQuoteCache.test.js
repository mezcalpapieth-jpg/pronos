import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormQuoteCache, wormDisplayedQuote, wormQuoteView } from './wormQuoteCache.js';

const marketId = 'BrCpDBugHL1qimxgpQ9UkcQNoxSMmNHRnLuNP5XLkMcg';
const start = Date.parse('2026-12-04T22:00:00Z');

function setup() {
  const data = new Map();
  const storage = () => ({ getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) });
  let now = start;
  const cache = createWormQuoteCache({ storage, now: () => now });
  return { cache, storage, moveTo: millis => { now = start + millis; },
    view: (reader = cache) => wormQuoteView(reader.get(marketId), now) };
}

const observation = (offset, bestAsk, bestBid) => ({ bestAsk, bestBid, observedAt: new Date(start + offset).toISOString() });
const reference = (offset, price, isReference = true) => ({ price, observedAt: observation(offset).observedAt, reference: isReference });
const save = (cache, outcomes, stale) => cache.record([{ marketId, outcomes, stale }]);

test('remembers actual asks and bids in a new browser instance and marks old quotes as references', () => {
  const { cache, storage, view, moveTo } = setup();
  save(cache, { yes: observation(0, '0.53', '0.52'), no: observation(0, '0.48', '0.47') });
  const reloaded = createWormQuoteCache({ storage, now: () => start + 45_000 });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(0, 0.53, false));
  assert.deepEqual(wormDisplayedQuote(view(), 'no', 'bestAsk'), reference(0, 0.48, false));
  moveTo(45_000);
  assert.deepEqual(wormDisplayedQuote(view(reloaded), 'yes', 'bestAsk'), reference(0, 0.53));
  assert.deepEqual(wormDisplayedQuote(view(reloaded), 'no', 'bestBid'), reference(0, 0.47));
  assert.equal(view(reloaded).observedAt, undefined);
});

test('preserves a missing ask independently of bids and failed outcomes', () => {
  const { cache, view, moveTo } = setup();
  save(cache, { yes: observation(0, '0.53', '0.52'), no: observation(0, '0.48', '0.47') });
  moveTo(10_000);
  save(cache, { yes: observation(10_000, null, '0.50'), no: { observedAt: null, bestAsk: null, bestBid: null } });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(0, 0.53));
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestBid'), reference(10_000, 0.50, false));
  assert.deepEqual(wormDisplayedQuote(view(), 'no', 'bestAsk'), reference(0, 0.48, false));
  save(cache, { no: { ...observation(10_000, null, '0.46'), lastTradePrice: 0.5 } });
  assert.deepEqual(wormDisplayedQuote(view(), 'no', 'bestAsk'), reference(0, 0.48));
});

test('displays independent asks at their original precision', () => {
  const { cache, view } = setup();
  save(cache, { yes: observation(0, '0.3754', '0.34'), no: observation(0, '0.6686', '0.62') });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(0, 0.3754, false));
  assert.deepEqual(wormDisplayedQuote(view(), 'no', 'bestAsk'), reference(0, 0.6686, false));
});

test('rejects invented or invalid buy quotes, even when last trade and bid are available', () => {
  const { cache, view } = setup();
  save(cache, { yes: { ...observation(0, null, '0.50'), lastTradePrice: 0.52 } });
  assert.equal(wormDisplayedQuote(view(), 'yes', 'bestAsk'), null);
  save(cache, { yes: observation(0, '1.1', '0.50'), no: observation(6_000, '0.49', null) });
  assert.equal(wormDisplayedQuote(view(), 'yes', 'bestAsk'), null);
  assert.equal(wormDisplayedQuote(view(), 'no', 'bestAsk'), null);
  save(cache, { no: observation(0, '0.49', null) });
  assert.equal(wormDisplayedQuote(view(), 'yes', 'bestAsk'), null);
  assert.deepEqual(wormDisplayedQuote(view(), 'no', 'bestAsk'), reference(0, 0.49, false));
});

test('retains the newest observation across stale and out-of-order responses', () => {
  const { cache, view, moveTo } = setup();
  moveTo(10_000);
  save(cache, { yes: observation(10_000, '0.53', '0.52') });
  save(cache, { yes: observation(0, '0.60', '0.58') }, true);
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(10_000, 0.53, false));
  save(cache, { yes: observation(10_000, '0.53', '0.52') }, true);
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(10_000, 0.53));
  save(cache, { yes: observation(10_000, '0.53', '0.52') });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(10_000, 0.53));
  save(cache, { yes: observation(10_001, '0.54', '0.53') });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(10_001, 0.54, false));
});

test('can recover an older ask as a reference when a newer book is one-sided', () => {
  const { cache, view, moveTo } = setup();
  moveTo(10_000);
  save(cache, { yes: observation(10_000, null, '0.52') });
  save(cache, { yes: observation(0, '0.53', '0.51') });
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestAsk'), reference(0, 0.53));
  assert.deepEqual(wormDisplayedQuote(view(), 'yes', 'bestBid'), reference(10_000, 0.52, false));
  moveTo(24 * 60 * 60 * 1_000);
  assert.equal(wormDisplayedQuote(view(), 'yes', 'bestAsk'), null);
});

test('still remembers quotes when browser storage is disabled', () => {
  const cache = createWormQuoteCache({ storage: () => { throw new Error('Storage disabled'); }, now: () => start });
  save(cache, { yes: observation(0, '0.53', '0.52') });
  assert.deepEqual(wormDisplayedQuote(wormQuoteView(cache.get(marketId), start), 'yes', 'bestAsk'), reference(0, 0.53, false));
});

test('bounds stored markets and evicts the least recently recorded', () => {
  const { cache, storage } = setup();
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const ids = Array.from({ length: 129 }, (_, index) => {
    return '2'.repeat(31) + alphabet[Math.floor(index / alphabet.length)] + alphabet[index % alphabet.length];
  });
  cache.record(ids.map(marketId => ({ marketId, outcomes: { yes: observation(0, '0.53', '0.52') } })));
  assert.equal(cache.get(ids[0]), null);
  assert.equal(cache.get(ids[1]).yes.quote.bestAsk, 0.53);
  const reloaded = createWormQuoteCache({ storage, now: () => start });
  assert.equal(reloaded.get(ids[0]), null);
  assert.equal(reloaded.get(ids.at(-1)).yes.quote.bestAsk, 0.53);
});

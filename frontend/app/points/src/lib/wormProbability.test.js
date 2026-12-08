import test from 'node:test';
import assert from 'node:assert/strict';
import { wormBinaryProbability, wormCents } from './wormProbability.js';

const view = outcomes => ({ outcomes, references: {} });

test('Sí and No always add up to 100%', () => {
  const book = view({ yes: { bestAsk: 0.49, bestBid: 0.45, observedAt: 1 }, no: { bestAsk: 0.55, observedAt: 1 } });
  const probability = wormBinaryProbability(book, {});
  assert.ok(Math.abs(probability.yes - 0.47) < 1e-9);
  assert.ok(Math.abs(probability.yes + probability.no - 1) < 1e-9);
});

test('falls back to the NO ask, then to the last trade', () => {
  assert.ok(Math.abs(wormBinaryProbability(view({ no: { bestAsk: 0.7 } }), {}).yes - 0.3) < 1e-9);
  const last = wormBinaryProbability(null, { lastTradePrice: '0.12' });
  assert.equal(last.yes, 0.12);
  assert.equal(last.reference, true);
  assert.equal(wormBinaryProbability(null, {}), null);
});

test('cents read like Polymarket', () => {
  assert.equal(wormCents(0.375), '37.5¢');
  assert.equal(wormCents(0.5), '50¢');
  assert.equal(wormCents(0.0004), '<0.1¢');
});

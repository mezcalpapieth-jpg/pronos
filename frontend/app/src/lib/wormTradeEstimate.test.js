import assert from 'node:assert/strict';
import test from 'node:test';
import { wormTradeEstimate } from './wormTradeEstimate.js';

const quote = {
  side: 'buy', status: 'estimated', leverage: 1, shares: '25.125',
  estimatedGrossUSDC: '5.5', fxRate: '18.50',
  observedAt: '2026-12-06T10:01:00Z', fxObservedAt: '2026-12-06T10:00:00Z',
  fees: { closing: '0.04', providerFundsNeeded: '5.9' },
};

test('buy estimates use the gross full-win payout even when a closing rate is published', () => {
  assert.deepEqual(wormTradeEstimate(quote), { gross: 25.125, fxRate: 18.5 });
  assert.deepEqual(wormTradeEstimate({ ...quote, status: 'partial' }), { gross: 25.125, fxRate: 18.5 });
  assert.equal(wormTradeEstimate({ ...quote, leverage: 2 }).gross, null);
});

test('sell estimates use visible gross proceeds and preserve missing values', () => {
  const sell = { ...quote, side: 'sell' };
  assert.deepEqual(wormTradeEstimate(sell), { gross: 5.5, fxRate: 18.5 });
  assert.equal(wormTradeEstimate({ ...sell, estimatedGrossUSDC: null }).gross, null);
  assert.equal(wormTradeEstimate({ ...sell, shares: '0' }).gross, null);
  assert.deepEqual(wormTradeEstimate({ ...sell, status: 'unavailable' }), { gross: null, fxRate: null });
});

test('an absent, invalid, expired or future Bitso rate leaves a USDC-only estimate', () => {
  assert.deepEqual(wormTradeEstimate({ ...quote, fxObservedAt: '2026-12-06T09:59:00Z' }), { gross: 25.125, fxRate: null });
  assert.equal(wormTradeEstimate({ ...quote, fxObservedAt: '2026-12-06T10:01:06Z' }).fxRate, null);
  assert.equal(wormTradeEstimate({ ...quote, fxObservedAt: undefined }).fxRate, null);
  assert.equal(wormTradeEstimate({ ...quote, fxRate: '0' }).fxRate, null);
});

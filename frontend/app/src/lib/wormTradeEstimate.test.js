import assert from 'node:assert/strict';
import test from 'node:test';
import { wormTradeEstimate } from './wormTradeEstimate.js';

const buy = {
  side: 'buy', kind: 'provider_estimate', status: 'estimated', leverage: 1,
  shares: '20', estimatedGrossUSDC: '9.996', usdcAmount: '10.000000',
  fees: { providerFeeAmount: '0.1', providerFundsNeeded: '10.0', closing: '0.02' },
  market: { provider: 'polymarket', config: { kind: 'polymarket' }, fees: { closing: '0.02' },
    venues: [{ venue: 'kalshi', fees: { closing: '0.04' } }, { venue: 'polymarket', fees: { closing: '0.02' } }] },
  observedAt: '2026-12-06T09:00:30.000Z', fxObservedAt: '2026-12-06T09:00:00.000Z', fxRate: '18.50',
};

test('buy keeps gross settlement separate from profit and counts the opening fee once', () => {
  assert.deepEqual(wormTradeEstimate(buy), { gross: 20, closingFee: 0.4, net: 19.6, pnl: 9.6, fxRate: 18.5 });
  assert.equal(wormTradeEstimate({ ...buy, shares: '10.100000' }).pnl, -0.102);
  assert.equal(wormTradeEstimate({ ...buy, market: { ...buy.market, fees: {},
    venues: [{ venue: 'polymarket', fees: { closing: 0 } }] } }).pnl, 10);
});

test('profit needs the known venue rate and full provider debit while provisional payout can still show', () => {
  const incomplete = [
    { status: 'partial' }, { kind: 'visible_book_simulation' },
    { fees: { ...buy.fees, providerFundsNeeded: '9.996' } },
    { market: { provider: 'polymarket', venues: [{ venue: 'kalshi', fees: { closing: '0.02' } }] } },
    { market: { ...buy.market, fees: { closing: '0.03' } } },
    { market: { ...buy.market, fees: { closing: '-0.02' } } },
  ];
  for (const patch of incomplete) {
    const result = wormTradeEstimate({ ...buy, ...patch });
    assert.equal(result.gross, 20);
    assert.equal(result.pnl, null);
  }
});

test('sell uses visible gross proceeds and never invents net proceeds or a position basis', () => {
  const sell = { ...buy, side: 'sell', kind: 'visible_book_simulation', status: 'partial', shares: '12.3', estimatedGrossUSDC: '4.125' };
  assert.deepEqual(wormTradeEstimate(sell), { gross: 4.125, closingFee: null, net: null, pnl: null, fxRate: 18.5 });
  assert.equal(wormTradeEstimate({ ...sell, shares: '0', estimatedGrossUSDC: '0' }).gross, null);
});

test('absent, invalid, expired-at-quote and excessively future FX leaves USDC intact', () => {
  for (const patch of [{ fxRate: '' }, { fxRate: '0' }, { fxObservedAt: null },
    { fxObservedAt: '2026-12-06T08:58:30.000Z' }, { fxObservedAt: '2026-12-06T09:00:36.000Z' }]) {
    const result = wormTradeEstimate({ ...buy, ...patch });
    assert.equal(result.fxRate, null);
    assert.equal(result.pnl, 9.6);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSamplePortfolio } from './samplePortfolio.js';

const active = [
  { id: 1, question: 'A', outcomes: ['Sí', 'No'], prices: [0.5, 0.5], ammMode: 'unified' },
  { id: 2, question: 'B', outcomes: ['X', 'Y', 'Z'], prices: [0.3, 0.4, 0.3], ammMode: 'parallel', legIds: [21, 22, 23] },
  { id: 3, question: 'Casi resuelto', outcomes: ['Sí', 'No'], prices: [0.99, 0.01] },
  { id: 4, question: 'Bitcoin 11:30', outcomes: ['SUBE', 'BAJA'], prices: [0.5, 0.5], crypto5min: true },
];
const resolved = [
  { id: 8, question: 'C', outcomes: ['Sí', 'No'], outcome: 1 },
  { id: 9, question: 'D', outcomes: ['Sí', 'No'], outcome: 0 },
];

test('the example portfolio uses real markets and its totals add up', () => {
  const sample = buildSamplePortfolio(active, resolved, 1_700_000_000_000);
  assert.deepEqual(sample.positions.map(p => [p.marketId, p.parentMarketId, p.outcomeLabel]), [[1, null, 'Sí'], [22, 2, 'Y']]);
  for (const p of sample.positions) {
    assert.ok(Math.abs(p.shares * p.currentPrice - p.costBasis - p.pnl) < 1e-9);
  }
  assert.deepEqual(sample.history.map(m => [m.outcomeStatus, m.pickedOutcomeLabel]), [['won', 'No'], ['lost', 'No']]);
  const total = [...sample.positions.map(p => p.pnl), ...sample.history.map(m => m.netPnl)].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sample.historySummary.totalPnl - total) < 1e-9);
  assert.ok(Math.abs(sample.pnlSeries.at(-1).v - total) < 1e-6);
  assert.equal(sample.pnlSeries.at(-1).t, 1_700_000_000);
});

test('without markets the example is empty', () => {
  const sample = buildSamplePortfolio([], []);
  assert.deepEqual([sample.positions, sample.history, sample.pnlSeries], [[], [], []]);
});

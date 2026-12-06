import test from 'node:test';
import assert from 'node:assert/strict';
import { getWormBrowseDate, orderPointsMarkets, resolvePointsMarketSort } from './pointsMarketOrdering.js';

const markets = [
  { id: 'undated', volume: 1_000 },
  { id: 'early', status: 'active', endTime: '2026-11-18', createdAt: '2026-11-02', tradeVolume: 0 },
  { id: 'late', status: 'active', endTime: '2026-12-18', createdAt: '2026-11-15', tradeVolume: 20 },
  { id: 'ended', status: 'resolved', endTime: '2026-10-02', tradeVolume: 20 },
];

test('Points market sort uses true turnover and leaves ties in the grid default order', () => {
  assert.deepEqual(orderPointsMarkets(markets, 'volume').map(m => m.id), ['late', 'ended', 'early', 'undated']);
  assert.equal(orderPointsMarkets(markets, 'trending'), markets);
  assert.equal(orderPointsMarkets(markets, 'invalid'), markets);
});

test('Points market sort uses real creation and close dates, with missing values last', () => {
  assert.deepEqual(orderPointsMarkets(markets, 'new').map(m => m.id), ['late', 'early', 'undated', 'ended']);
  assert.deepEqual(orderPointsMarkets(markets, 'closing', Date.parse('2026-11-17')).map(m => m.id), ['early', 'late', 'ended', 'undated']);
});

test('discovery can default to closing while keeping explicit sorts and provider order for unknown dates', () => {
  const sort = resolvePointsMarketSort(null, 'closing');
  assert.equal(resolvePointsMarketSort('trending', 'closing'), 'trending');
  assert.equal(resolvePointsMarketSort('unknown', 'closing'), 'closing');
  assert.equal(resolvePointsMarketSort(null), 'trending');
  assert.equal(resolvePointsMarketSort('closing', 'new', { archive: true }), 'new');
  assert.equal(resolvePointsMarketSort('volume', 'new', { archive: true }), 'volume');
  const providerPage = [
    { id: 'ranked-earlier', source: 'worm', createdAt: '2026-12-02' },
    { id: 'ranked-later', source: 'worm', createdAt: '2026-11-18' },
  ];
  assert.deepEqual(orderPointsMarkets([...providerPage, markets[1]], sort, Date.parse('2026-11-17')).map(m => m.id),
    ['early', 'ranked-earlier', 'ranked-later']);
});


test('Worm close sorting uses the advertised date kind while retaining market identity and state', () => {
  const providerPage = [
    { id: 'undated', source: 'worm', status: 'active' },
    { id: 'resolution', source: 'worm', status: 'active', resolutionAt: '2026-12-02T18:00:00Z' },
    { id: 'original-kickoff', source: 'worm', status: 'active', startAtSource: 'original_schedule',
      startAt: '2026-11-22T18:00:00Z', resolutionAt: '2026-11-17T18:00:00Z' },
    { id: 'close', source: 'worm', status: 'active', endTime: '2026-11-18T18:00:00Z',
      startAt: '2026-11-21T18:00:00Z', resolutionAt: '2026-11-24T18:00:00Z' },
  ];
  assert.deepEqual(providerPage.map(m => getWormBrowseDate(m)?.kind), [undefined, 'resolution', 'original_start', 'close']);
  const ordered = orderPointsMarkets(providerPage, 'closing', Date.parse('2026-11-16'));
  assert.deepEqual(ordered, [providerPage[3], providerPage[2], providerPage[1], providerPage[0]]);
  assert.equal(ordered[1], providerPage[2]);
  assert.equal(ordered[1].endTime, undefined);
  assert.equal(ordered[1].status, 'active');
});

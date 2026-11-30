import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWormCandles, readWormOddsHistory } from './worm-odds-history.js';

const t = 1714300800;
const options = { conditionId: 'opaque-worm-market', interval: '30m', startTime: t, endTime: t + 7200, now: () => (t + 7200) * 1000 };
const candle = (timestamp = t, extra = {}) => ({
  timestamp, open: '0.640000', high: '0.690000', low: '0.630000', close: '0.670000', volume: '1245.000000', is_yes: true, ...extra,
});

test('one public request uses documented seconds and interval; closing odds are percent and volume is shares', async () => {
  const paths = [];
  const history = await readWormOddsHistory({ ...options, conditionId: 'opaque/id?', getJson: async path => {
    paths.push(path);
    return { data: [candle()], meta: { is_yes: true }, error: null };
  } });
  assert.equal(paths.length, 1);
  assert.equal(paths[0], `/markets/opaque%2Fid%3F/candles/?start_time=${t}&end_time=${t + 7200}&interval=30m&is_yes=true`);
  assert.deepEqual(history.series, [
    { key: 'yes', derived: false, data: [{ t, p: 67 }] },
    { key: 'no', derived: true, data: [{ t, p: 33 }] },
  ]);
  assert.equal(history.volumeUnit, 'shares');
  assert.equal(history.candles[0].volumeShares, 1245);
  assert.equal(history.sampledAt, new Date(options.now()).toISOString());
});

test('NO-scale input is never inverted twice and can preserve valid zero or one prices', () => {
  const result = normalizeWormCandles([candle(t, { open: '0', low: '0', high: '1', close: '0', is_yes: false })], { ...options, isYes: false });
  assert.deepEqual(result.series.map(series => ({ key: series.key, derived: series.derived, p: series.data[0].p })), [
    { key: 'yes', derived: true, p: 100 }, { key: 'no', derived: false, p: 0 },
  ]);
});

test('sorts and deduplicates without fabricating samples in gaps; rejects malformed or unfinished buckets', () => {
  const result = normalizeWormCandles([
    candle(t + 3600), candle(), candle(t, { close: '0.66' }),
    candle(t - 1800), candle(t + 5400), candle(t + 1800, { close: null }),
    candle(t + 1800, { close: '' }), candle(t + 1800, { close: '1.1' }),
    candle(t + 1800, { volume: '-1' }), candle(t + 1800, { is_yes: false }),
    candle(t + 1800, { high: '0.60' }), candle(t + 0.5),
  ], { ...options, now: () => (t + 6300) * 1000 });
  assert.deepEqual(result.series[0].data, [{ t, p: 66 }, { t: t + 3600, p: 67 }]);
  assert.equal(result.droppedCandles, 9);
  assert.equal(result.completeBucketsOnly, true);
});

test('empty chart is valid; malformed envelopes and mismatched outcome metadata stay unavailable', () => {
  assert.deepEqual(normalizeWormCandles({ data: [], error: null }, options).series.map(s => s.data), [[], []]);
  for (const response of [{}, { data: {} }, { data: [], error: { code: 400 } }, { data: [candle()], meta: { is_yes: false } }]) {
    assert.throws(() => normalizeWormCandles(response, options), { code: 'worm_candles_unavailable', status: 502 });
  }
});

test('invalid ranges and unsupported display-range strings never send an upstream request', async () => {
  let requests = 0;
  const getJson = async () => { requests++; return []; };
  for (const change of [
    { interval: '1h' }, { interval: 'all' }, { interval: 'game' }, { startTime: t * 1000 },
    { endTime: t }, { endTime: t + 2592001 }, { isYes: 'false' }, { conditionId: '' },
  ]) await assert.rejects(readWormOddsHistory({ ...options, ...change, getJson }), { code: 'invalid_worm_history_request' });
  assert.equal(requests, 0);
  await readWormOddsHistory({ ...options, interval: '5m', endTime: t + 2592000, getJson });
  assert.equal(requests, 1);
});

test('transport errors remain visible to the caller and do not become an empty verified chart', async () => {
  const upstream = Object.assign(new Error('rate_limited'), { status: 429 });
  await assert.rejects(readWormOddsHistory({ ...options, getJson: async () => { throw upstream; } }), error => error === upstream);
});

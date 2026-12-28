import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWormHistoryWithFallback } from './worm-history.js';

const chart = (range, populated = false) => ({
  range,
  series: [{ key: 'yes', data: populated ? [{ t: 1, p: 0 }] : [] }],
});

test('empty short charts switch once to the real 24h window', async () => {
  for (const range of ['1h', '6h']) {
    const requests = [];
    const daily = chart('24h', true);
    const result = await loadWormHistoryWithFallback(range, async requested => {
      requests.push(requested);
      return requested === '24h' ? daily : chart(range);
    });
    assert.deepEqual(requests, [range, '24h']);
    assert.deepEqual(result, { history: daily, usedFallback: true });
  }
});

test('even one candle keeps the selected short range and long ranges never fall back', async () => {
  for (const history of [chart('1h', true), chart('24h'), chart('7d'), chart('30d')]) {
    const requests = [];
    const result = await loadWormHistoryWithFallback(history.range, async requested => {
      requests.push(requested);
      return history;
    });
    assert.deepEqual(requests, [history.range]);
    assert.deepEqual(result, { history, usedFallback: false });
  }
});

test('an empty 24h response stays empty, and a failed short read does not trigger a fallback', async () => {
  const result = await loadWormHistoryWithFallback('1h', async range => chart(range));
  assert.deepEqual(result, { history: chart('24h'), usedFallback: true });

  const requests = [];
  const error = new Error('worm_rate_limited');
  await assert.rejects(loadWormHistoryWithFallback('1h', async range => {
    requests.push(range);
    throw error;
  }), error);
  assert.deepEqual(requests, ['1h']);
});

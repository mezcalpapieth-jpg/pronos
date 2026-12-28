import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { loadWormHistoryWithFallback, WORM_HISTORY_RANGES, wormHistoryHasData } from './shared/worm-history.js';

const USERS = 100;
const MARKET_API = '/api/worm-preview';
const CATEGORIES = ['sports', 'politics'];
const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function storefrontTarget(origin) {
  const url = new URL(origin);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  const preview = url.protocol === 'https:' && url.hostname.endsWith('.vercel.app') && url.port === '';
  assert(local || preview, 'Use localhost or the verified Vercel Preview hostname.');
  assert(url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password,
    'Supply only the site origin.');
  return { origin: url.origin, preview };
}

function api(view, parameters = {}) {
  return `${MARKET_API}?${new URLSearchParams({ view, ...parameters })}`;
}

function countBy(rows, key) {
  const result = {};
  for (const row of rows) result[row[key]] = (result[row[key]] ?? 0) + 1;
  return result;
}

function summarize(measurements) {
  const times = measurements.map(row => row.latencyMs).sort((a, b) => a - b);
  return {
    requests: measurements.length,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
    status: countBy(measurements, 'status'),
    cdn: countBy(measurements, 'cdn'),
    route: countBy(measurements, 'route'),
    failures: measurements.filter(row => row.failure).slice(0, 5),
  };
}

export async function replayStorefront({ origin, headers = {}, fetchImpl = globalThis.fetch }) {
  const target = storefrontTarget(origin);
  const measurements = [];
  const wave = [];
  let chartFallbackAttempts = 0;

  async function get(route, path, select) {
    const start = performance.now();
    const measurement = { route, status: 0, cdn: 'none' };
    try {
      const response = await fetchImpl(new URL(path, target.origin), {
        headers, redirect: 'manual', signal: AbortSignal.timeout(15_000),
      });
      measurement.status = response.status;
      measurement.cdn = response.headers.get('x-vercel-cache') ?? 'none';
      assert.equal(response.status, 200);
      if (target.preview && route === 'catalog') {
        assert.equal(response.headers.get('x-pronos-worm-storefront'), 'preview', 'Missing Preview marker.');
      }
      if (route === 'home') {
        assert.match(response.headers.get('content-type') ?? '', /text\/html/);
        assert.match(await response.text(), /<div\s+id=["']root["']/, 'Homepage must contain the application.');
        return;
      }
      const { ok, policy, data, error } = await response.json();
      assert.equal(ok, true, error);
      assert.equal(policy.mode, 'read_only');
      assert.equal(policy.tradingEnabled, false);
      assert.equal(policy.fundingEnabled, false);
      return select(data);
    } catch (error) {
      measurement.failure = error.cause?.code ? `${error.message} (${error.cause.code})` : error.message;
      throw error;
    } finally {
      measurement.latencyMs = Math.round(performance.now() - start);
      measurements.push(measurement);
    }
  }

  function catalog(category) {
    return get('catalog', api('markets', { limit: '20', category, sort: 'trending', lang: 'es' }), data => {
      assert.equal(data.source, 'worm');
      assert.equal(data.readOnly, true);
      const ids = data.markets.slice(0, 2).map(market => market.id);
      assert(ids.length && ids.every(id => MARKET_ID.test(id)), `No usable ${category} markets.`);
      return ids;
    });
  }

  async function chart(marketId, requestedRange) {
    const { history, usedFallback } = await loadWormHistoryWithFallback(requestedRange, range => {
      if (range !== requestedRange) chartFallbackAttempts++;
      return get('history', api('history', { marketId, range }), data => {
        assert.equal(data.marketId, marketId);
        assert.equal(data.range, range);
        assert.equal(data.interval, WORM_HISTORY_RANGES[range].interval);
        assert.deepEqual(data.series.map(series => series.key), ['yes', 'no']);
        assert(data.series.every(series => Array.isArray(series.data)));
        return data;
      });
    });
    return { requestedRange, actualRange: history.range, usedFallback, populated: wormHistoryHasData(history) };
  }

  if (target.preview) await catalog(CATEGORIES[0]);
  measurements.length = 0;
  const users = await Promise.allSettled(Array.from({ length: USERS }, async (_, user) => {
    wave.push(performance.now());
    await get('home', '/');
    const ids = await catalog(CATEGORIES[user % CATEGORIES.length]);
    const marketId = ids[Math.floor(user / CATEGORIES.length) % ids.length];
    const range = user % 3 === 0 ? '1h' : '6h';
    const routes = await Promise.allSettled([
      get('cards', api('card_books', { marketIds: [...ids].sort().join(',') }), data => {
        assert.equal(data.books.length, ids.length);
        return data.books.filter(book => book.outcomes?.yes?.bestAsk != null && book.outcomes?.no?.bestAsk != null).length;
      }),
      get('detail', api('market', { marketId, lang: 'es' }), data => {
        assert.equal((data.market ?? data).id, marketId);
      }),
      chart(marketId, range),
    ]);
    const failure = routes.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    return { fullCardPrices: routes[0].value === ids.length, chart: routes[2].value };
  }));

  const completed = users.filter(result => result.status === 'fulfilled');
  const charts = completed.map(result => result.value.chart);
  const populated = charts.filter(result => result.populated);
  return {
    users: USERS,
    completed: completed.length,
    initialWaveSpreadMs: Math.round(wave.at(-1) - wave[0]),
    fullCardPrices: completed.filter(result => result.value.fullCardPrices).length,
    populatedCharts: populated.length,
    emptyCharts: charts.length - populated.length,
    chartRequestedRanges: countBy(charts, 'requestedRange'),
    populatedChartRanges: countBy(populated, 'actualRange'),
    chartFallbackAttempts,
    chartFallbackRecoveries: populated.filter(result => result.usedFallback).length,
    ...summarize(measurements),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const headers = bypass ? { 'x-vercel-protection-bypass': bypass } : {};
  const result = await replayStorefront({ origin: process.argv[2], headers });
  console.log(JSON.stringify(result, null, 2));
  if (result.completed !== result.users) process.exitCode = 1;
}

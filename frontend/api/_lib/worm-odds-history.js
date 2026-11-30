// Public, read-only Worm candles. The caller owns transport, caching and timeouts.
// https://docs.worm.wtf/api-reference/markets/market-candles
const INTERVAL_SECONDS = Object.freeze({ '5m': 300, '30m': 1800 });
const MAX_WINDOW_SECONDS = 30 * 24 * 60 * 60;

function historyError(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}

function decimal(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return NaN;
  if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value)) return NaN;
  return Number(value);
}

function requestWindow({ conditionId, startTime, endTime, interval, isYes, nowMs }) {
  const intervalSeconds = INTERVAL_SECONDS[interval];
  const end = endTime ?? Math.floor(nowMs / 1000);
  const start = startTime ?? end - 24 * 60 * 60;
  if (typeof conditionId !== 'string' || !conditionId || conditionId.length > 512
      || conditionId.trim() !== conditionId || !intervalSeconds || typeof isYes !== 'boolean'
      || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0
      || end <= start || end - start > MAX_WINDOW_SECONDS
      || !Number.isFinite(nowMs) || !Number.isFinite(new Date(nowMs).getTime())) {
    throw historyError('invalid_worm_history_request');
  }
  return { conditionId, startTime: start, endTime: end, interval, intervalSeconds, isYes, nowMs };
}

function normalize(response, config) {
  const { conditionId, interval, intervalSeconds, startTime, endTime, isYes, nowMs } = config;
  const rows = Array.isArray(response) ? response : response?.data;
  if (!Array.isArray(rows) || (!Array.isArray(response) && response?.error)
      || (response?.meta?.is_yes !== undefined && response.meta.is_yes !== isYes)) {
    throw historyError('worm_candles_unavailable', 502);
  }
  const byTime = new Map();
  let droppedCandles = 0;
  for (const row of rows) {
    const t = row?.timestamp;
    const [open, high, low, close, volumeShares] = ['open', 'high', 'low', 'close', 'volume'].map(key => decimal(row?.[key]));
    if (!Number.isSafeInteger(t) || t <= 0
        || t < startTime || t >= endTime || t + intervalSeconds > Math.min(endTime, Math.floor(nowMs / 1000))
        || row?.is_yes !== isYes || ![open, high, low, close].every(price => Number.isFinite(price) && price >= 0 && price <= 1)
        || !Number.isFinite(volumeShares) || volumeShares < 0
        || low > Math.min(open, close) || high < Math.max(open, close) || low > high) {
      droppedCandles++;
      continue;
    }
    // Keep the latest valid copy if an upstream/cache merge duplicates a bucket.
    byTime.set(t, { t, open, high, low, close, volumeShares, isYes });
  }
  const candles = [...byTime.values()].sort((a, b) => a.t - b.t);
  const asPercent = price => Number((price * 100).toFixed(8));
  return {
    source: 'worm', marketId: conditionId, interval, startTime, endTime,
    sampledAt: new Date(nowMs).toISOString(), volumeUnit: 'shares',
    completeBucketsOnly: true, droppedCandles,
    series: [true, false].map(outcome => ({
      key: outcome ? 'yes' : 'no', derived: outcome !== isYes,
      data: candles.map(candle => ({ t: candle.t, p: asPercent(outcome === isYes ? candle.close : 1 - candle.close) })),
    })),
    candles,
  };
}

/** Normalize an already-fetched envelope (or unwrapped data array) for chart display. */
export function normalizeWormCandles(response, {
  conditionId, startTime, endTime, interval = '30m', isYes = true, now = Date.now,
} = {}) {
  return normalize(response, requestWindow({ conditionId, startTime, endTime, interval, isYes, nowMs: now() }));
}

/** One public GET; the opposite outcome is a labelled binary complement, not a second venue quote. */
export async function readWormOddsHistory({
  conditionId, getJson, startTime, endTime, interval = '30m', isYes = true, now = Date.now,
} = {}) {
  if (typeof getJson !== 'function') throw historyError('invalid_worm_history_request');
  const config = requestWindow({ conditionId, startTime, endTime, interval, isYes, nowMs: now() });
  const query = new URLSearchParams({
    start_time: String(config.startTime), end_time: String(config.endTime), interval, is_yes: String(isYes),
  });
  const response = await getJson(`/markets/${encodeURIComponent(conditionId)}/candles/?${query}`);
  return normalize(response, config);
}

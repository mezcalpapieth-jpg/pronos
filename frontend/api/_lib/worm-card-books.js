const CACHE_MS = 20_000;
const RETRY_MS = 8_000;
const MAX_ENTRIES = 256;

export function createWormCardBooks({ book, fetchImpl, now }) {
  const cache = new Map();
  const pending = new Map();

  function load(marketId) {
    const cached = cache.get(marketId);
    if (cached?.expiresAt > now()) return cached.data;
    if (pending.has(marketId)) return pending.get(marketId);

    const task = Promise.resolve()
      .then(() => book({ marketId, outcome: 'yes', depth: 1, fetchImpl }))
      .then(({ bestBid, bestAsk, observedAt }) => ({ marketId, bestBid, bestAsk, observedAt }))
      .catch(() => ({ marketId, bestBid: null, bestAsk: null, observedAt: null }))
      .then(data => {
        cache.delete(marketId);
        cache.set(marketId, { data, expiresAt: now() + (data.observedAt ? CACHE_MS : RETRY_MS) });
        if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
        return data;
      })
      .finally(() => pending.delete(marketId));

    pending.set(marketId, task);
    return task;
  }

  return async marketIds => ({ books: await Promise.all(marketIds.map(load)) });
}

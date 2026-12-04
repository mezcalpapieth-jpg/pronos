const CACHE_MS = 20_000;
const RETRY_MS = 8_000;
const MAX_ENTRIES = 256;

export function createWormCardBooks({ book, fetchImpl, now }) {
  const cache = new Map();
  const pending = new Map();

  const readSide = (marketId, outcome) => Promise.resolve()
    .then(() => book({ marketId, outcome, depth: 1, fetchImpl }))
    .then(({ bestBid, bestAsk, observedAt }) => ({ bestBid, bestAsk, observedAt }))
    .catch(() => ({ bestBid: null, bestAsk: null, observedAt: null }));

  function load(marketId) {
    const cached = cache.get(marketId);
    if (cached?.expiresAt > now()) return cached.data;
    if (pending.has(marketId)) return pending.get(marketId);

    const task = Promise.all([readSide(marketId, 'yes'), readSide(marketId, 'no')]).then(([yes, no]) => {
        const data = { marketId, ...yes, outcomes: { yes, no } };
        cache.delete(marketId);
        cache.set(marketId, { data, expiresAt: now() + (yes.observedAt && no.observedAt ? CACHE_MS : RETRY_MS) });
        if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
        return data;
      })
      .finally(() => pending.delete(marketId));

    pending.set(marketId, task);
    return task;
  }

  return async marketIds => ({ books: await Promise.all(marketIds.map(load)) });
}

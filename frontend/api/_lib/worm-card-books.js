import { mirrorWormBookTop } from './worm-public.js';

const CACHE_MS = 20_000;
const RETENTION_MS = 15 * 60_000;
const RETRY_MS = 8_000;
const MAX_ENTRIES = 256;
const MISSING = Object.freeze({ bestBid: null, bestAsk: null, observedAt: null });
const missingCard = marketId => ({ marketId, ...MISSING, outcomes: { yes: MISSING, no: MISSING } });

function hasPrices(data) {
  return Object.values(data.outcomes).some(side => side.bestBid != null || side.bestAsk != null);
}

function referenceIsUsable(data, now) {
  return data && hasPrices(data) && Math.max(...Object.values(data.outcomes)
    .map(side => Date.parse(side.observedAt) || 0)) > now - RETENTION_MS;
}

export function createWormCardBooks({ book, fetchImpl, now, readShared }) {
  const cache = new Map();
  const pending = new Map();

  async function readSide(marketId, outcome) {
    try {
      const { bestBid, bestAsk, observedAt } = await book({ marketId, outcome, depth: 1, fetchImpl });
      return { bestBid, bestAsk, observedAt };
    } catch (error) {
      if (error?.retryAfterMs != null) throw error;
      return MISSING;
    }
  }

  async function readCard(marketId) {
    const yes = await readSide(marketId, 'yes');
    const no = yes.observedAt ? mirrorWormBookTop(yes) : await readSide(marketId, 'no');
    return { marketId, ...yes, outcomes: { yes, no } };
  }

  function loadLocal(marketId) {
    const cached = cache.get(marketId);
    if (cached?.expiresAt > now()) return cached.data;
    if (pending.has(marketId)) return pending.get(marketId);

    const task = readCard(marketId).then(data => {
      cache.delete(marketId);
      cache.set(marketId, { data, expiresAt: now() + (data.observedAt ? CACHE_MS : RETRY_MS) });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
      return data;
    }).finally(() => pending.delete(marketId));
    pending.set(marketId, task);
    return task;
  }

  async function load(marketId) {
    if (!readShared) return { data: await loadLocal(marketId) };
    try {
      return await readShared(`card-book:v2:${marketId}`, async previous => {
        const data = await readCard(marketId);
        if (hasPrices(data)) return data;
        return referenceIsUsable(previous, now()) ? { ...previous, stale: true } : data;
      }, { freshMs: CACHE_MS, retentionMs: RETENTION_MS });
    } catch (error) {
      return { data: missingCard(marketId), retryAfterMs: error?.retryAfterMs };
    }
  }

  return async marketIds => {
    const results = await Promise.all(marketIds.map(load));
    const retryAfterMs = Math.max(0, ...results.map(result => result.retryAfterMs ?? 0));
    return {
      books: results.map(({ data, stale }) => {
        if (!stale && !data.stale) return data;
        return referenceIsUsable(data, now()) ? { ...data, stale: true } : missingCard(data.marketId);
      }),
      ...(retryAfterMs ? { retryAfterMs } : {}),
    };
  };
}

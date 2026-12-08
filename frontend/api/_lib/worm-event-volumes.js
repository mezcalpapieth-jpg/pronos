import { publicJson } from './mxn-checkout-data.js';
import { checkoutError } from './mxn-checkout-quote.js';
import { wormSharedReadStoreKey } from './worm-shared-reads.js';

export const WORM_EVENT_VOLUME_BATCH_SIZE = 32;
const CONCURRENCY = 4;
const RETRY_MS = 30_000;
const CACHE_POLICY = { freshMs: 5 * 60_000, retentionMs: 24 * 60 * 60_000 };
const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
const volumeCacheKey = id => `market-volume:v1:${id}`;
const missingVolume = id => ({ id, totalVolume: null, observedAt: null, stale: false });

export async function readCachedWormMarketVolumes(ids, { store, now }) {
  if (!store?.readMany) return undefined;
  let records;
  try {
    records = await store.readMany(ids.map(id => wormSharedReadStoreKey(volumeCacheKey(id))));
  } catch {
    return undefined;
  }
  const timestamp = now();
  return records.flatMap((record, index) => {
    const data = record?.data;
    if (!(record?.staleUntil > timestamp) || data?.id !== ids[index]
      || !Number.isFinite(data.totalVolume) || data.totalVolume < 0
      || !Number.isFinite(Date.parse(data.observedAt))) return [];
    return [{ id: data.id, totalVolume: data.totalVolume, observedAt: data.observedAt, stale: !(record.freshUntil > timestamp) }];
  });
}

async function readVolume(id, { fetchImpl, now }) {
  const data = await publicJson(async (url, options) => {
    const response = await fetchImpl(url, options);
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw checkoutError('market_not_found');
    }
    return response;
  }, `https://api.worm.wtf/markets/${id}/stats/`, undefined, { maxBytes: 16_384 });

  const volume = data?.data?.total_volume;
  if (data?.error != null || typeof volume !== 'string' || !/^\d+(?:\.\d+)?$/.test(volume)
    || !Number.isFinite(Number(volume))) throw checkoutError('worm_invalid_data');
  return { id, totalVolume: Number(volume), observedAt: new Date(now()).toISOString(), stale: false };
}

export function createWormMarketVolume({ fetchImpl, now, readShared }) {
  return async id => {
    const refresh = async previous => {
      try {
        return await readVolume(id, { fetchImpl, now });
      } catch (error) {
        if (error?.code === 'market_not_found' && previous?.totalVolume == null) return missingVolume(id);
        throw error;
      }
    };
    const result = await (readShared ? readShared(volumeCacheKey(id), refresh, CACHE_POLICY)
      : refresh().then(data => ({ data }))).catch(error => ({ retryAfterMs: error?.retryAfterMs ?? RETRY_MS }));
    const retryAfterMs = result.retryAfterMs ?? (result.stale ? RETRY_MS : 0);
    return { volume: volumeResult(id, result), ...(retryAfterMs > 0 ? { retryAfterMs } : {}) };
  };
}

function volumeResult(id, { data, stale }) {
  if (data?.id !== id || !Number.isFinite(data.totalVolume) || data.totalVolume < 0
    || typeof data.observedAt !== 'string' || !Number.isFinite(Date.parse(data.observedAt))) return missingVolume(id);
  return { id, totalVolume: data.totalVolume, observedAt: data.observedAt, stale: stale === true };
}

export function createWormEventVolumes({ event, fetchImpl, now, readShared }) {
  const load = createWormMarketVolume({ fetchImpl, now, readShared });

  return async (eventId, offset) => {
    // Verify membership through Worm's event before reserving any stats reads.
    const parent = await event(eventId);
    if (parent?.eventId !== eventId || !Array.isArray(parent.markets)) throw checkoutError('worm_invalid_data');
    if (offset > 0 && offset >= parent.markets.length) throw checkoutError('invalid_query');
    const ids = parent.markets.slice(offset, offset + WORM_EVENT_VOLUME_BATCH_SIZE).map(market => market.id);
    if (ids.some(id => typeof id !== 'string' || !MARKET_ID.test(id))) throw checkoutError('worm_invalid_data');

    const results = [];
    for (let index = 0; index < ids.length; index += CONCURRENCY) {
      results.push(...await Promise.all(ids.slice(index, index + CONCURRENCY).map(load)));
    }
    const markets = results.map(result => result.volume);
    const retryAfterMs = Math.max(0, ...results.map(result => result.retryAfterMs ?? 0));
    const nextOffset = offset + ids.length;
    return {
      source: 'worm', readOnly: true, eventId, markets,
      coverage: { known: markets.filter(market => market.totalVolume != null).length, returned: markets.length, total: parent.markets.length },
      nextOffset: nextOffset < parent.markets.length ? nextOffset : null,
      ...(retryAfterMs > 0 ? { retryAfterMs } : {}),
    };
  };
}

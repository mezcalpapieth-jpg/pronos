import { useEffect, useState } from 'react';
import { WORM_CACHED_VOLUME_BATCH_SIZE } from '../../../../shared/worm-volumes.js';
import { wormClient } from './useWormCatalog.js';

export function useCachedWormEventVolumes(markets, warm = true) {
  const [detail, setDetail] = useState(null);
  const key = [...new Set(markets?.map(market => market.id))].slice(0, WORM_CACHED_VOLUME_BATCH_SIZE).join(',');
  useEffect(() => {
    if (!key) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const ids = key.split(',');

    async function load() {
      try {
        const { markets: cached } = await wormClient.cachedMarketVolumes(ids, { signal });
        if (signal.aborted) return;
        // Warm one child on a cold event. The other children use shared data
        // or an explicit volume sort, which already loads and caches stats.
        const rows = cached.length || !warm ? cached : [(await wormClient.marketVolume(ids[0], { signal })).volume];
        if (!signal.aborted) setDetail({ key, rows: new Map(rows.filter(row => row.totalVolume != null).map(row => [row.id, row])) });
      } catch {
        // Event browsing and sorting can continue when volume is unavailable.
      }
    }

    load();
    return () => controller.abort();
  }, [key, warm]);
  return key && detail?.key === key ? detail.rows : null;
}

export function useWormEventVolumes(eventId, enabled) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const rows = new Map();
    let timer;

    async function load(offset, retried = false) {
      try {
        const result = await wormClient.eventVolumes(eventId, { offset, signal: controller.signal });
        if (controller.signal.aborted) return;
        for (const row of result.markets) {
          if (row.totalVolume != null) rows.set(row.id, row);
        }
        setDetail({ eventId, rows: new Map(rows), volumes: new Map([...rows].map(([id, row]) => [id, row.totalVolume])) });
        if (result.retryAfterMs && !retried) {
          timer = setTimeout(() => load(offset, true), result.retryAfterMs);
        } else if (result.nextOffset != null) {
          timer = setTimeout(() => load(result.nextOffset), result.retryAfterMs ?? 0);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error?.retryAfterMs && !retried) {
          timer = setTimeout(() => load(offset, true), error.retryAfterMs);
        } else if (!rows.size) {
          setDetail({ eventId, error: true });
        }
      }
    }

    load(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, eventId]);
  return enabled && detail?.eventId === eventId ? detail : null;
}

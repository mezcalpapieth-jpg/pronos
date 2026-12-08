import { useEffect, useState } from 'react';
import { wormClient } from './useWormCatalog.js';

const MAX_RETRIES = 6;

export function useWormEventVolumes(eventId, enabled) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const rows = new Map();
    let timer;

    // Worm stats share a per-minute budget, so a partial page is retried a few times
    // until every option has its volume.
    async function load(offset, retries = 0) {
      try {
        const result = await wormClient.eventVolumes(eventId, { offset, signal: controller.signal });
        if (controller.signal.aborted) return;
        for (const row of result.markets) {
          if (row.totalVolume != null || !rows.has(row.id)) rows.set(row.id, row);
        }
        const volumes = new Map([...rows].filter(([, row]) => row.totalVolume != null)
          .map(([id, row]) => [id, row.totalVolume]));
        setDetail({ eventId, volumes, rows: new Map(rows) });
        if (result.retryAfterMs && retries < MAX_RETRIES) {
          timer = setTimeout(() => load(offset, retries + 1), result.retryAfterMs);
        } else if (result.nextOffset != null) {
          timer = setTimeout(() => load(result.nextOffset), result.retryAfterMs ?? 0);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error?.retryAfterMs && retries < MAX_RETRIES) {
          timer = setTimeout(() => load(offset, retries + 1), error.retryAfterMs);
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

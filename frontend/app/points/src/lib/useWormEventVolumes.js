import { useEffect, useState } from 'react';
import { wormClient } from './useWormCatalog.js';

export function useWormEventVolumes(eventId, enabled) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const volumes = new Map();
    let timer;

    async function load(offset, retried = false) {
      try {
        const result = await wormClient.eventVolumes(eventId, { offset, signal: controller.signal });
        if (controller.signal.aborted) return;
        for (const { id, totalVolume } of result.markets) {
          if (totalVolume != null) volumes.set(id, totalVolume);
        }
        setDetail({ eventId, volumes: new Map(volumes) });
        if (result.retryAfterMs && !retried) {
          timer = setTimeout(() => load(offset, true), result.retryAfterMs);
        } else if (result.nextOffset != null) {
          timer = setTimeout(() => load(result.nextOffset), result.retryAfterMs ?? 0);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error?.retryAfterMs && !retried) {
          timer = setTimeout(() => load(offset, true), error.retryAfterMs);
        } else if (!volumes.size) {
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

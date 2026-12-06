import { useEffect, useState } from 'react';
import { WORM_MARKET_VOLUME_BATCH_SIZE } from '../../../../shared/worm-card-books.js';
import { wormClient } from './useWormCatalog.js';

const FRESH_MS = 5 * 60_000;
const RETRY_MS = 30_000;
const NEXT_BATCH_MS = 350;
const CACHE_LIMIT = 256;
const cache = new Map();
const queued = new Map();
const inFlight = new Map();
let timer;
let resumeAt = 0;

function schedule() {
  if (timer != null || inFlight.size || !queued.size) return;
  timer = setTimeout(flush, Math.max(NEXT_BATCH_MS, resumeAt - Date.now()));
}

async function flush() {
  timer = undefined;
  if (Date.now() < resumeAt) {
    schedule();
    return;
  }
  const batch = [...queued].slice(0, WORM_MARKET_VOLUME_BATCH_SIZE);
  if (!batch.length) return;
  for (const [id, request] of batch) {
    queued.delete(id);
    inFlight.set(id, request);
  }
  let rows = new Map();
  let retryAfterMs = 0;
  try {
    const result = await wormClient.marketVolumes(batch.map(([id]) => id));
    rows = new Map(result.markets.map(row => [row.id, row]));
    retryAfterMs = result.retryAfterMs ?? 0;
  } catch (error) {
    retryAfterMs = error?.retryAfterMs ?? RETRY_MS;
  } finally {
    resumeAt = Date.now() + retryAfterMs;
    for (const [id, request] of batch) {
      const previous = cache.get(id)?.row;
      const result = rows.get(id);
      const row = result?.totalVolume != null ? result : previous ? { ...previous, stale: true } : null;
      const retry = !row || row.stale ? retryAfterMs : 0;
      cache.delete(id);
      cache.set(id, { row, retry, expiresAt: Date.now() + (retry || FRESH_MS) });
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      request.forEach(finish => finish({ row, retry }));
      inFlight.delete(id);
    }
    schedule();
  }
}

function requestVolume(id, signal) {
  const saved = cache.get(id);
  if (saved?.expiresAt > Date.now()) {
    return Promise.resolve({ row: saved.row, retry: saved.retry && saved.expiresAt - Date.now() });
  }
  const requests = inFlight.get(id) ?? queued.get(id) ?? new Set();
  if (!inFlight.has(id)) queued.set(id, requests);
  return new Promise(resolve => {
    const finish = result => {
      signal.removeEventListener('abort', cancel);
      requests.delete(finish);
      resolve(result);
    };
    function cancel() {
      finish({ row: null, retry: 0 });
      if (!requests.size && queued.get(id) === requests) queued.delete(id);
    }
    requests.add(finish);
    signal.addEventListener('abort', cancel, { once: true });
    schedule();
  });
}

export function useWormMarketVolume(marketId, cardRef) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!marketId) return undefined;
    const controller = new AbortController();
    let retryTimer;
    let observer;
    async function load(retried = false) {
      if (controller.signal.aborted) return;
      const { row, retry } = await requestVolume(marketId, controller.signal);
      if (controller.signal.aborted) return;
      setDetail({ marketId, row });
      if (retry && !retried) retryTimer = setTimeout(() => load(true), retry);
    }
    if (cardRef?.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        load();
      });
      observer.observe(cardRef.current);
    } else {
      load();
    }
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
      observer?.disconnect();
    };
  }, [marketId, cardRef]);
  if (!marketId) return null;
  return detail?.marketId === marketId ? detail.row : cache.get(marketId)?.row ?? null;
}

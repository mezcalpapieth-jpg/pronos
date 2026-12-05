import { useEffect, useMemo, useState } from 'react';
import { createWormPreviewClient } from '@app/lib/wormPreview.js';
import { WORM_CARD_BOOK_BATCH_SIZE } from '../../../../shared/worm-card-books.js';
import { wormQuoteCache } from './wormQuoteCache.js';
import { useWormQuoteView } from './useWormQuoteView.js';

const client = createWormPreviewClient({ timeoutMs: 8_000 });
const queue = new Map();
const REFRESH_MS = 30_000;
let batchTimer;
let draining = false;
let retryAt = 0;

function scheduleBookRequests() {
  if (batchTimer == null && !draining && queue.size) {
    batchTimer = setTimeout(flushBookRequests, Math.max(20, retryAt - Date.now()));
  }
}

async function flushBookRequests() {
  batchTimer = undefined;
  if (Date.now() < retryAt) {
    scheduleBookRequests();
    return;
  }
  const hidden = document.visibilityState === 'hidden';
  const marketIds = [...queue.keys()].slice(0, hidden ? queue.size : WORM_CARD_BOOK_BATCH_SIZE);
  if (!marketIds.length) return;

  draining = true;
  try {
    if (!hidden) {
      const result = await client.cardBooks({ marketIds });
      wormQuoteCache.record(result.books.map(book => ({
        marketId: book.marketId, outcomes: book.outcomes ?? { yes: book }, stale: book.stale,
      })));
      if (result.retryAfterMs != null) retryAt = Date.now() + result.retryAfterMs;
    }
  } catch (error) {
    if (error?.code === 'worm_rate_limited') retryAt = Date.now() + error.retryAfterMs;
  } finally {
    for (const id of marketIds) {
      const listeners = queue.get(id);
      queue.delete(id);
      listeners?.forEach(listener => listener());
    }
    draining = false;
    scheduleBookRequests();
  }
}

function requestCardBook(marketId, signal) {
  return new Promise(resolve => {
    const listeners = queue.get(marketId) ?? new Set();
    const finish = () => {
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const abort = () => {
      listeners.delete(finish);
      if (!listeners.size && queue.get(marketId) === listeners) queue.delete(marketId);
      finish();
    };
    listeners.add(finish);
    queue.set(marketId, listeners);
    signal.addEventListener('abort', abort, { once: true });
    scheduleBookRequests();
  });
}

export function useWormCardBookRequests(marketIds, cardRef) {
  const [visible, setVisible] = useState(false);
  const enabled = marketIds.length > 0;

  useEffect(() => {
    if (!enabled) return undefined;
    if (!cardRef || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true));
    if (cardRef.current) observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [enabled, cardRef]);

  useEffect(() => {
    if (!marketIds.length || !visible) return undefined;
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || controller.signal.aborted || document.visibilityState === 'hidden') return;
      loading = true;
      await Promise.all(marketIds.map(marketId => requestCardBook(marketId, controller.signal)));
      loading = false;
    }
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [marketIds, visible]);
}

export function useWormCardBook(marketId, cardRef) {
  const marketIds = useMemo(() => marketId ? [marketId] : [], [marketId]);
  useWormCardBookRequests(marketIds, cardRef);
  return useWormQuoteView(marketId);
}

import { useEffect, useState } from 'react';
import { createWormPreviewClient } from '@app/lib/wormPreview.js';
import { WORM_CARD_BOOK_BATCH_SIZE, WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';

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
  let books = [];
  try {
    if (!hidden) {
      const result = await client.cardBooks({ marketIds });
      books = result.books;
      if (result.retryAfterMs != null) retryAt = Date.now() + result.retryAfterMs;
    }
  } catch (error) {
    if (error?.code === 'worm_rate_limited') retryAt = Date.now() + error.retryAfterMs;
  } finally {
    for (const id of marketIds) {
      const listeners = queue.get(id);
      queue.delete(id);
      const book = books.find(row => row.marketId === id) ?? null;
      listeners?.forEach(listener => listener(book));
    }
    draining = false;
    scheduleBookRequests();
  }
}

function requestCardBook(marketId, signal) {
  return new Promise(resolve => {
    const listeners = queue.get(marketId) ?? new Set();
    const finish = (book) => {
      signal.removeEventListener('abort', abort);
      resolve(book);
    };
    const abort = () => {
      listeners.delete(finish);
      if (!listeners.size && queue.get(marketId) === listeners) queue.delete(marketId);
      finish(null);
    };
    listeners.add(finish);
    queue.set(marketId, listeners);
    signal.addEventListener('abort', abort, { once: true });
    scheduleBookRequests();
  });
}

function latestObservation(previous, incoming, isStale, now) {
  if (typeof incoming?.observedAt !== 'string') return previous;
  const timestamp = Date.parse(incoming.observedAt);
  if (!Number.isFinite(timestamp) || timestamp > now + 5_000) return previous;
  const previousTimestamp = Date.parse(previous?.observedAt);
  if (timestamp < previousTimestamp) return previous;
  const stale = isStale === true || incoming.stale === true;
  if (timestamp === previousTimestamp && previous?.stale === true && !stale) return previous;
  return { ...incoming, stale };
}

function freshUntil(quote) {
  if (!quote || quote.stale) return 0;
  return Date.parse(quote.observedAt) + WORM_CARD_BOOK_FRESH_MS;
}

export function useWormCardBook(marketId, cardRef) {
  const [visible, setVisible] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [checkedAt, setCheckedAt] = useState(Date.now);

  useEffect(() => {
    if (!marketId) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true));
    if (cardRef.current) observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [marketId, cardRef]);

  useEffect(() => {
    if (!marketId || !visible) return undefined;
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || controller.signal.aborted || document.visibilityState === 'hidden') return;
      loading = true;
      const book = await requestCardBook(marketId, controller.signal);
      loading = false;
      if (!book || controller.signal.aborted) return;

      const now = Date.now();
      setSnapshot(previous => {
        const matching = previous?.marketId === marketId ? previous : null;
        return {
          marketId,
          yes: latestObservation(matching?.yes ?? null, book.outcomes?.yes ?? book, book.stale, now),
          no: latestObservation(matching?.no ?? null, book.outcomes?.no, book.stale, now),
        };
      });
    }
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [marketId, visible]);

  const active = snapshot?.marketId === marketId ? snapshot : null;
  const now = Math.max(checkedAt, Date.now());
  const yesUntil = freshUntil(active?.yes);
  const noUntil = freshUntil(active?.no);
  const yesFresh = yesUntil > now;
  const noFresh = noUntil > now;
  const expiresAt = Math.min(yesFresh ? yesUntil : Infinity, noFresh ? noUntil : Infinity);

  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return undefined;
    const timer = setTimeout(() => setCheckedAt(Date.now()), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  if (!active) return null;
  const outcomes = { yes: yesFresh ? active.yes : null, no: noFresh ? active.no : null };
  return {
    marketId,
    observedAt: yesFresh && (!noFresh || yesUntil <= noUntil) ? active.yes.observedAt : outcomes.no?.observedAt,
    outcomes,
    references: { yes: yesFresh ? null : active.yes, no: noFresh ? null : active.no },
  };
}

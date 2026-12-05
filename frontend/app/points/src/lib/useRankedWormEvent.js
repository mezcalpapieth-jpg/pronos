import { useEffect, useState } from 'react';
import { wormClient } from './useWormCatalog.js';

const MAX_ACTIVE = 2;
const MAX_CACHED = 64;
const CACHE_MS = 30_000;
const cache = new Map();
const requests = new Map();
let active = 0;

function drain() {
  for (const [key, request] of requests) {
    if (active >= MAX_ACTIVE) return;
    if (request.started) continue;
    active += 1;
    request.started = true;
    wormClient.rankedEvent(request.eventId, { lang: request.lang }).then(markets => {
      cache.delete(key);
      cache.set(key, { markets, expiresAt: Date.now() + CACHE_MS });
      if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
      request.listeners.forEach(listener => listener(markets));
    }).catch(() => {
      // Browse cards keep the catalog's children while ranking is unavailable.
    }).finally(() => {
      requests.delete(key);
      active -= 1;
      drain();
    });
  }
}

function subscribe(eventId, lang, listener) {
  const key = `${eventId}/${lang}`;
  const cached = cache.get(key);
  if (cached?.expiresAt > Date.now()) {
    listener(cached.markets);
    return () => {};
  }
  const request = requests.get(key) ?? { eventId, lang, started: false, listeners: new Set() };
  request.listeners.add(listener);
  requests.set(key, request);
  drain();
  return () => {
    request.listeners.delete(listener);
    if (!request.started && !request.listeners.size) requests.delete(key);
  };
}

export function useRankedWormEvent(eventId, lang, ref, enabled) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!enabled || !ref.current) return undefined;
    let unsubscribe;
    const watch = () => {
      unsubscribe ??= subscribe(eventId, lang, markets => setDetail({ eventId, lang, markets }));
    };
    const unwatch = () => {
      unsubscribe?.();
      unsubscribe = undefined;
    };
    if (typeof IntersectionObserver === 'undefined') {
      watch();
      return unwatch;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) watch();
      else unwatch();
    });
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      unwatch();
    };
  }, [eventId, lang, ref, enabled]);
  return enabled && detail?.eventId === eventId && detail.lang === lang ? detail.markets : null;
}

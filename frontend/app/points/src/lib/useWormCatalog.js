import { useEffect, useRef, useState } from 'react';
import { createWormPreviewClient } from '@app/lib/wormPreview.js';

export const wormClient = createWormPreviewClient();
const emptyPage = { markets: [], nextCursor: null, pending: true, error: '' };
const storefront = import.meta.env?.BASE_URL === '/worm-storefront/';
// Keep recent tab results for this browser within the server's catalog freshness window.
const sportsFirstPages = new Map();
const SPORTS_PAGE_FRESH_MS = 30_000;
const MAX_SPORTS_FIRST_PAGES = 12;

function cachedSportsPage(key) {
  const cached = sportsFirstPages.get(key);
  return cached?.expiresAt > Date.now() ? cached.data : null;
}

function rememberSportsPage(key, data) {
  if (!key || data.stale) return;
  const now = Date.now();
  const expiresAt = Math.min(now, Date.parse(data.observedAt)) + SPORTS_PAGE_FRESH_MS;
  if (!(expiresAt > now)) return;
  sportsFirstPages.delete(key);
  if (sportsFirstPages.size >= MAX_SPORTS_FIRST_PAGES) {
    sportsFirstPages.delete(sportsFirstPages.keys().next().value);
  }
  sportsFirstPages.set(key, { data, expiresAt });
}

export function useWormCatalog({ category, q, limit = 24, sort, sport, league, tag, group, geo, lang,
  resolved = false, sportsEvents = false, weatherEvents = false, enabled = true } = {}) {
  const [page, setPage] = useState(emptyPage);
  const [retry, setRetry] = useState(0);
  const request = useRef(null);
  const resolutionAfter = useRef();
  const consumedCursors = useRef(new Set());
  const loadCatalog = sportsEvents ? wormClient.sportsEvents : weatherEvents ? wormClient.weatherEvents : wormClient.markets;
  const filtersKey = JSON.stringify([category, q, limit, sort, sport, league, tag, group, geo, lang, resolved, sportsEvents, weatherEvents]);
  const queryKey = JSON.stringify([filtersKey, enabled, retry]);
  const sportsCacheKey = storefront && category === 'sports' && !resolved && !q ? filtersKey : null;

  useEffect(() => {
    if (!enabled) return;
    consumedCursors.current.clear();
    // The storefront applies a current cutoff server-side while keeping a stable cache key.
    // Legacy callers keep their five-minute cutoff fixed across continuations.
    resolutionAfter.current = resolved || storefront ? undefined : Math.floor(Date.now() / 300_000) * 300;
    const cached = cachedSportsPage(sportsCacheKey);
    if (cached) {
      setPage({ ...cached, queryKey, pending: false, error: '' });
    } else {
      const controller = new AbortController();
      request.current = controller;
      setPage({ ...emptyPage, queryKey });
      loadCatalog({ resolved, category, q, limit, sort, sport, league, tag, group, geo, resolutionAfter: resolutionAfter.current, lang,
        signal: controller.signal }).then(data => {
        if (request.current !== controller) return;
        rememberSportsPage(sportsCacheKey, data);
        setPage({ ...data, queryKey, pending: false, error: '' });
      }).catch(error => {
        if (request.current === controller) setPage({ ...emptyPage, queryKey, pending: false, error: error.message });
      }).finally(() => {
        if (request.current === controller) request.current = null;
      });
    }
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [category, q, limit, sort, sport, league, tag, group, geo, lang, loadCatalog, enabled, queryKey, resolved, sportsCacheKey]);

  const cached = cachedSportsPage(sportsCacheKey);
  const current = !enabled ? { ...emptyPage, pending: false }
    : page.queryKey === queryKey ? page
      : cached ? { ...cached, pending: false, error: '' } : emptyPage;

  async function loadMore() {
    const cursor = current.nextCursor;
    if (!cursor || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPage(previous => ({ ...previous, pending: true, error: '' }));
    try {
      const data = await loadCatalog({ resolved, category, q, limit, sort, sport, league, tag, group, geo, resolutionAfter: resolutionAfter.current,
        lang, cursor, signal: controller.signal });
      if (request.current !== controller) return;
      consumedCursors.current.add(cursor);
      const nextCursor = consumedCursors.current.has(data.nextCursor) ? null : data.nextCursor;
      setPage(previous => {
        const byId = new Map(previous.markets.map(market => [market.id, market]));
        for (const market of data.markets) byId.set(market.id, market);
        const archiveWinners = [...(previous.archiveWinners ?? []), ...(data.archiveWinners ?? [])];
        const observedAt = [previous.observedAt, data.observedAt].filter(Boolean).sort()[0];
        return { ...data, markets: [...byId.values()], observedAt, ...(archiveWinners.length ? { archiveWinners } : {}),
          queryKey, nextCursor, pending: false, error: '' };
      });
    } catch (error) {
      if (request.current === controller) setPage(previous => ({ ...previous, pending: false, error: error.message }));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  function retryPage() {
    sportsFirstPages.delete(sportsCacheKey);
    setRetry(value => value + 1);
  }

  return { ...current, loadMore, retry: retryPage };
}

import { useEffect, useRef, useState } from 'react';
import { createWormPreviewClient } from '@app/lib/wormPreview.js';

export const wormClient = createWormPreviewClient();
const emptyPage = { markets: [], nextCursor: null, pending: true, error: '' };
const storefront = import.meta.env?.BASE_URL === '/worm-storefront/';

export function useWormCatalog({ category, q, limit = 24, sort, sport, league, tag, group, geo, lang,
  resolved = false, sportsEvents = false, weatherEvents = false, enabled = true } = {}) {
  const [page, setPage] = useState(emptyPage);
  const [retry, setRetry] = useState(0);
  const request = useRef(null);
  const resolutionAfter = useRef();
  const consumedCursors = useRef(new Set());
  const loadCatalog = sportsEvents ? wormClient.sportsEvents : weatherEvents ? wormClient.weatherEvents : wormClient.markets;
  const queryKey = JSON.stringify([category, q, limit, sort, sport, league, tag, group, geo, lang, resolved, sportsEvents, weatherEvents, enabled, retry]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    request.current = controller;
    consumedCursors.current.clear();
    // The storefront applies a current cutoff server-side while keeping a stable cache key.
    // Legacy callers keep their five-minute cutoff fixed across continuations.
    resolutionAfter.current = resolved || storefront ? undefined : Math.floor(Date.now() / 300_000) * 300;
    setPage({ ...emptyPage, queryKey });
    loadCatalog({ resolved, category, q, limit, sort, sport, league, tag, group, geo, resolutionAfter: resolutionAfter.current, lang,
      signal: controller.signal }).then(data => {
      if (request.current !== controller) return;
      setPage({ ...data, queryKey, pending: false, error: '' });
    }).catch(error => {
      if (request.current === controller) setPage({ ...emptyPage, queryKey, pending: false, error: error.message });
    }).finally(() => {
      if (request.current === controller) request.current = null;
    });
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [category, q, limit, sort, sport, league, tag, group, geo, lang, loadCatalog, enabled, queryKey, resolved]);

  const current = !enabled ? { ...emptyPage, pending: false } : page.queryKey === queryKey ? page : emptyPage;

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

  return { ...current, loadMore, retry: () => setRetry(value => value + 1) };
}

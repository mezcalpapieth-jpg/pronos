import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { createWormPreviewClient } from '@app/lib/wormPreview.js';
import { WORM_CATALOG_PATH, wormMarketPath } from '@app/lib/wormRoutes.js';
import { MARKET_CATEGORY_IMAGE_PLACEHOLDERS } from '../lib/marketImages.js';
import { toWormPronosCard } from '../lib/wormDiscovery.js';
import '../pages/PointsExternalMarkets.css';
import '../pages/PointsWormCatalog.css';

export const wormClient = createWormPreviewClient();
const emptyPage = { markets: [], nextCursor: null, pending: true, error: '' };

export function useWormCatalog({ category, q, limit = 24, sort, enabled = true } = {}) {
  const [page, setPage] = useState(emptyPage);
  const [retry, setRetry] = useState(0);
  const request = useRef(null);
  const consumedCursors = useRef(new Set());
  const queryKey = JSON.stringify([category, q, limit, sort, enabled, retry]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    request.current = controller;
    consumedCursors.current.clear();
    setPage({ ...emptyPage, queryKey });
    wormClient.markets({ category, q, limit, sort, signal: controller.signal }).then(data => {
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
  }, [category, q, limit, sort, enabled, queryKey]);

  const current = !enabled ? { ...emptyPage, pending: false } : page.queryKey === queryKey ? page : emptyPage;

  async function loadMore() {
    const cursor = current.nextCursor;
    if (!cursor || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPage(previous => ({ ...previous, pending: true, error: '' }));
    try {
      const data = await wormClient.markets({ category, q, limit, sort, cursor, signal: controller.signal });
      if (request.current !== controller) return;
      consumedCursors.current.add(cursor);
      const nextCursor = consumedCursors.current.has(data.nextCursor) ? null : data.nextCursor;
      setPage(previous => {
        const byId = new Map(previous.markets.map(market => [market.id, market]));
        for (const market of data.markets) byId.set(market.id, market);
        return { ...data, markets: [...byId.values()], queryKey, nextCursor, pending: false, error: '' };
      });
    } catch (error) {
      if (request.current === controller) setPage(previous => ({ ...previous, pending: false, error: error.message }));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return { ...current, loadMore, retry: () => setRetry(value => value + 1) };
}

function artwork(category) {
  return pointsPublicAssetSrc(MARKET_CATEGORY_IMAGE_PLACEHOLDERS[category] || MARKET_CATEGORY_IMAGE_PLACEHOLDERS.general);
}

export function WormDiscoveryCard({ market, search = '' }) {
  const lang = useLang();
  const en = lang === 'en';
  const card = toWormPronosCard(market, { lang });
  if (!card) return null;
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 1 });
  const location = card.geoLocations[0];
  return (
    <Link
      className="points-market-card mock-card external-market-card worm-discovery-card"
      to={{ pathname: wormMarketPath(card.id), search }}
    >
      <div className="mock-card-header points-card-badges">
        <span className="points-card-category">{card.categoryLabel}</span>
      </div>
      <div className="mock-card-body">
        <div className="external-card-heading">
          <img src={artwork(card.category)} alt="" width="46" height="46" loading="lazy" />
          <div className="worm-card-titles">
            {market.eventTitle && market.eventTitle !== card.title && <p className="worm-card-event">{market.eventTitle}</p>}
            <h2 className="mock-card-title">{card.title}</h2>
          </div>
        </div>
        {card.lastTradePrice != null && (
          <p className="worm-last-trade">
            {en ? 'Last trade price' : 'Último precio negociado'}
            <strong>{percent.format(Number(card.lastTradePrice))}</strong>
          </p>
        )}
      </div>
      <div className="mock-card-footer">
        <span className="mock-card-deadline">
          {location && `${location.approximate ? '≈ ' : ''}${location.name}`}
        </span>
        <span className="external-card-open">{en ? 'View market' : 'Ver mercado'} <span aria-hidden="true">→</span></span>
      </div>
    </Link>
  );
}

export function WormMarketShelf({ category, query = '' }) {
  const lang = useLang();
  const en = lang === 'en';
  const q = query.trim().replace(/\s+/g, ' ');
  const supportedQuery = q.length === 0 || (q.length >= 2 && q.length <= 120);
  const { markets } = useWormCatalog({ category, q: q || undefined, limit: 6, sort: q ? undefined : 'trending', enabled: supportedQuery });
  if (!markets.length) return null;
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (q) params.set('q', q);
  const search = params.toString();
  return (
    <section className="worm-discovery-shelf" aria-label={en ? 'More markets' : 'Más mercados'}>
      <div className="worm-discovery-shelf-heading">
        <h2>{en ? 'More markets' : 'Más mercados'}</h2>
        <Link to={{ pathname: WORM_CATALOG_PATH, search }}>{en ? 'Browse all' : 'Ver todos'} →</Link>
      </div>
      <div className="external-market-grid">
        {markets.map(market => <WormDiscoveryCard key={market.id} market={market} search={search} />)}
      </div>
    </section>
  );
}

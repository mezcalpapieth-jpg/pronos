import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import NewsMapView from '@app/components/NewsMapView.jsx';
import { BookPreview, MarketHistory, MarketRules, odds } from '@app/components/WormMarketReadout.jsx';
import { WORM_CATALOG_PATH } from '@app/lib/wormRoutes.js';
import { useWormCatalog, wormClient, WormDiscoveryCard } from '../components/WormDiscoveryCards.jsx';
import { toWormPronosCard, WORM_CATEGORIES } from '../lib/wormDiscovery.js';
import '@app/pages/WormPreviewPage.css';

function CatalogSearch({ q, en, onSubmit }) {
  const [draft, setDraft] = useState(q);
  return (
    <form className="worm-catalog-search" role="search" onSubmit={event => {
      event.preventDefault();
      onSubmit(draft.trim().replace(/\s+/g, ' '));
    }}>
      <label className="worm-catalog-search-label" htmlFor="worm-catalog-search">{en ? 'Search markets' : 'Buscar mercados'}</label>
      <div>
        <input id="worm-catalog-search" type="search" value={draft} minLength={2} maxLength={120}
          onChange={event => setDraft(event.target.value)} />
        <button className="btn-primary" type="submit">{en ? 'Search' : 'Buscar'}</button>
      </div>
    </form>
  );
}

function WormCatalog({ lang }) {
  const en = lang === 'en';
  const [params, setParams] = useSearchParams();
  const category = WORM_CATEGORIES.find(entry => entry.providerCategory === params.get('category'))?.providerCategory;
  const q = (params.get('q') || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const isSearching = q.length >= 2;
  const showMap = params.get('view') === 'map';
  const [region, setRegion] = useState('all');
  const { markets, pending, error, nextCursor, loadMore, retry } = useWormCatalog({ category, q: isSearching ? q : undefined });
  const allMapMarkets = useWormCatalog({ category: 'weather', limit: 100, enabled: showMap && !category && !isSearching });
  const geoMarkets = useMemo(() => {
    if (!showMap) return [];
    const unique = new Map([...markets, ...(allMapMarkets.pending ? [] : allMapMarkets.markets)].map(market => [market.id, market]));
    return [...unique.values()].map(market => toWormPronosCard(market, { lang })).filter(market => market?.geoLocations.length);
  }, [showMap, markets, allMapMarkets.pending, allMapMarkets.markets, lang]);

  function select(key, value) {
    if (key !== 'view') setRegion('all');
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  return (
    <main className="external-markets worm-catalog" aria-labelledby="worm-catalog-title">
      <header className="external-page-header worm-catalog-heading">
        <div>
          <h1 id="worm-catalog-title">{en ? 'More markets' : 'Más mercados'}</h1>
          <p>{en ? 'Browse open markets and view odds and rules.' : 'Explora mercados abiertos y consulta sus probabilidades y reglas.'}</p>
        </div>
        <div className="external-market-filters worm-catalog-views" aria-label={en ? 'View' : 'Vista'}>
          <button type="button" aria-pressed={!showMap} onClick={() => select('view', null)}>{en ? 'Markets' : 'Mercados'}</button>
          <button type="button" aria-pressed={showMap} onClick={() => select('view', 'map')}>{en ? 'Map' : 'Mapa'}</button>
        </div>
      </header>
      <CatalogSearch key={q} q={q} en={en} onSubmit={value => select('q', value.length >= 2 ? value : null)} />
      <div className="external-market-filters" role="group" aria-label={en ? 'Filter by category' : 'Filtrar por categoría'}>
        <button type="button" aria-pressed={!category} onClick={() => select('category', null)}>{en ? 'All' : 'Todos'}</button>
        {WORM_CATEGORIES.map(entry => (
          <button key={entry.providerCategory} type="button" aria-pressed={category === entry.providerCategory}
            onClick={() => select('category', entry.providerCategory)}>{entry.label[en ? 'en' : 'es']}</button>
        ))}
      </div>
      {error && <p className="external-empty" role="alert">{error}</p>}
      {pending && !markets.length && <p className="external-empty" role="status">{en ? 'Loading markets…' : 'Cargando mercados…'}</p>}
      {!pending && !error && !markets.length && !nextCursor && <p className="external-empty">{en ? 'No markets match.' : 'Sin coincidencias.'}</p>}
      {showMap ? (
        <div className="worm-catalog-map">
          <p className="external-empty">{en ? 'Pins show approximate locations for markets with a known place.' : 'El mapa muestra ubicaciones aproximadas de mercados con un lugar identificado.'}</p>
          {geoMarkets.length > 0 ? (
            <NewsMapView key={JSON.stringify([category, q])} markets={geoMarkets} activeRegion={region} onRegionChange={setRegion} showNewsPanel={false} />
          ) : !pending && !allMapMarkets.pending && (
            <p className="external-empty">{en ? 'No locations in these results.' : 'Sin ubicaciones en estos resultados.'}</p>
          )}
        </div>
      ) : (
        <div className="external-market-grid" aria-busy={pending}>
          {markets.map(market => <WormDiscoveryCard key={market.id} market={market} search={params.toString()} />)}
        </div>
      )}
      {nextCursor && (
        <button className="filter-btn worm-catalog-more" type="button" onClick={loadMore} disabled={pending}>
          {pending ? (en ? 'Loading…' : 'Cargando…') : (en ? 'Load more' : 'Cargar más')}
        </button>
      )}
      {error && !nextCursor && (
        <button className="filter-btn worm-catalog-more" type="button" onClick={retry}>{en ? 'Retry' : 'Reintentar'}</button>
      )}
    </main>
  );
}

function OrderBook({ market, lang }) {
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState('yes');
  const [state, setState] = useState({});
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    wormClient.book({ marketId: market.id, outcome }, { signal: controller.signal }).then(book => {
      if (!controller.signal.aborted) setState({ outcome, book });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ outcome, error: error.message });
    });
    return () => controller.abort();
  }, [market.id, outcome, open]);
  return (
    <details className="worm-rules" onToggle={event => {
      if (event.currentTarget.open) setState({});
      setOpen(event.currentTarget.open);
    }}>
      <summary>{en ? 'Order book' : 'Libro de órdenes'}</summary>
      {open && (
        <>
          <div className="external-market-filters worm-book-outcomes" role="group" aria-label={en ? 'Select outcome' : 'Seleccionar resultado'}>
            {market.outcomes.map(option => {
              const value = option.is_yes ? 'yes' : 'no';
              return <button key={value} type="button" aria-pressed={outcome === value}
                onClick={() => {
                  if (outcome === value) return;
                  setState({});
                  setOutcome(value);
                }}>{option.text || (option.is_yes ? (en ? 'Yes' : 'Sí') : 'No')}</button>;
            })}
          </div>
          <BookPreview book={state.book} error={state.error} pending={state.outcome !== outcome} lang={lang} />
        </>
      )}
    </details>
  );
}

function WormMarketDetail({ id, lang }) {
  const en = lang === 'en';
  const [params] = useSearchParams();
  const [market, setMarket] = useState(null);
  const [error, setError] = useState('');
  const titleRef = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    window.scrollTo({ top: 0, behavior: 'instant' });
    wormClient.market(id, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setMarket(data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [id]);
  useEffect(() => {
    if (market) titleRef.current?.focus({ preventScroll: true });
  }, [market]);
  const card = market && toWormPronosCard(market, { lang });
  const geo = card?.geoLocations[0];
  return (
    <main className="external-markets external-market-detail worm-catalog-detail">
      <Link className="external-market-back" to={{ pathname: WORM_CATALOG_PATH, search: params.toString() }}>
        ← {en ? 'Back to markets' : 'Volver a mercados'}
      </Link>
      {error && <p className="external-empty" role="alert">{error}</p>}
      {!market && !error && <p className="external-empty" role="status">{en ? 'Loading market…' : 'Cargando mercado…'}</p>}
      {market && !card && <p className="external-empty" role="alert">{en ? 'Market details are unavailable.' : 'La información de este mercado no está disponible.'}</p>}
      {card && (
        <>
          <header className="external-detail-header">
            <div className="external-venue-label">
              <span>{en ? 'Third-party market' : 'Mercado de terceros'}</span><strong>Worm</strong>
            </div>
            <h1 tabIndex={-1} ref={titleRef}>{card.displayTitle || card.title}</h1>
            <p className="external-original-title">{card.categoryLabel}{geo && ` · ${geo.approximate ? '≈ ' : ''}${geo.name}`}</p>
          </header>
          {card.lastTradePrice != null && (
            <p className="worm-last-trade">
              {en ? 'Last trade price' : 'Último precio negociado'}
              <strong>{odds(card.lastTradePrice)}</strong>
            </p>
          )}
          <div className="worm-catalog-readouts">
            <MarketRules market={market} lang={lang} />
            <MarketHistory market={market} client={wormClient} lang={lang} />
            {market.state === 'open' && <OrderBook market={market} lang={lang} />}
          </div>
        </>
      )}
    </main>
  );
}

export default function PointsWormCatalog() {
  const { id } = useParams();
  const lang = useLang();
  return id ? <WormMarketDetail key={id} id={id} lang={lang} /> : <WormCatalog lang={lang} />;
}

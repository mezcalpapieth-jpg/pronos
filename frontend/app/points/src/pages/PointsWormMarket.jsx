import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { BookPreview, MarketHistory, MarketRules, odds } from '@app/components/WormMarketReadout.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket, toWormPronosCard, WORM_CATEGORIES } from '../lib/wormDiscovery.js';
import '@app/pages/WormPreviewPage.css';
import './PointsExternalMarkets.css';
import './PointsWormMarket.css';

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
  const location = useLocation();
  const [params] = useSearchParams();
  const previous = location.state?.from;
  const back = typeof previous === 'string' && /^\/(?![\/\\])/.test(previous)
    ? previous : params.get('view') === 'map' ? '/?view=map' : '/';
  const [market, setMarket] = useState(null);
  const [error, setError] = useState('');
  const titleRef = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    window.scrollTo({ top: 0, behavior: 'instant' });
    wormClient.market(id, { signal: controller.signal, lang }).then(data => {
      if (!controller.signal.aborted) {
        setMarket(data);
        setError('');
      }
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [id, lang]);
  useEffect(() => {
    if (market) titleRef.current?.focus({ preventScroll: true });
  }, [market]);
  const card = market && toWormPronosCard(market, { lang });
  const geo = card?.geoLocations[0];
  const localized = market && localizeWormMarket(market, lang);
  return (
    <main className="external-markets external-market-detail worm-catalog-detail">
      <Link className="external-market-back" to={back}>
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
            <MarketRules market={localized} lang={lang} />
            <MarketHistory market={localized} client={wormClient} lang={lang} />
            {market.state === 'open' && <OrderBook market={localized} lang={lang} />}
          </div>
        </>
      )}
    </main>
  );
}

export default function PointsWormMarket() {
  const { id } = useParams();
  const lang = useLang();
  const [params] = useSearchParams();
  if (id) return <WormMarketDetail key={id} id={id} lang={lang} />;
  const map = params.get('view') === 'map';
  const category = WORM_CATEGORIES.find(entry => entry.providerCategory === params.get('category'))?.category;
  const path = map || !category || category === 'other' ? '/' : '/c/' + category;
  const search = new URLSearchParams();
  if (map) search.set('view', 'map');
  if (params.get('q')) search.set('q', params.get('q'));
  return <Navigate to={{ pathname: path, search: search.toString() }} replace />;
}

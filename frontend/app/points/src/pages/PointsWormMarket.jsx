import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import { MarketRules, odds, time } from '@app/components/WormMarketReadout.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket, toWormPronosCard, WORM_CATEGORIES } from '../lib/wormDiscovery.js';
import '@app/pages/WormPreviewPage.css';
import './PointsExternalMarkets.css';
import './PointsWormMarket.css';

const HISTORY_RANGES = [{ value: '24h', en: '24h', es: '24 h' }, { value: '7d', en: '7d', es: '7 días' },
  { value: '30d', en: '30d', es: '30 días' }];

function outcomeLabel(market, outcome, lang) {
  const isYes = outcome === 'yes';
  return market?.outcomes.find(option => option.is_yes === isYes)?.text || (isYes ? (lang === 'en' ? 'Yes' : 'Sí') : 'No');
}

function MarketChart({ id, market, lang }) {
  const en = lang === 'en';
  const [range, setRange] = useState('7d');
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    wormClient.history(id, { range, signal: controller.signal }).then(series => {
      if (!controller.signal.aborted) setResult({ range, series });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ range, error: true });
    });
    return () => controller.abort();
  }, [id, range]);
  const active = result?.range === range ? result : null;
  const series = active?.series?.filter(line => line.data.length > 0).map(line => ({
    ...line, label: outcomeLabel(market, line.key, lang), color: line.key === 'yes' ? 'var(--yes)' : 'var(--no)',
  }));
  return (
    <section className="external-panel worm-chart" aria-labelledby="worm-chart-heading" aria-busy={!active}>
      <header className="worm-panel-heading">
        <h2 id="worm-chart-heading">{en ? 'Odds history' : 'Historial de probabilidades'}</h2>
        <div className="external-market-filters worm-history-ranges" role="group" aria-label={en ? 'Time range' : 'Periodo'}>
          {HISTORY_RANGES.map(period => (
            <button type="button" key={period.value} aria-pressed={range === period.value} onClick={() => setRange(period.value)}>
              {en ? period.en : period.es}
            </button>
          ))}
        </div>
      </header>
      {series?.length ? (
        <>
          <MultiSparkline
            series={series} height={260} domainMin={0} domainMax={100} showActivity={false}
            timeZone="America/Mexico_City" maxGapSeconds={3600}
          />
          {series.some(line => line.derived) && <p className="external-panel-note">
            {en ? 'Worm derives the NO history from the YES price.' : 'Worm deriva el historial de No del precio de Sí.'}
          </p>}
        </>
      ) : (
        <p className="worm-chart-status" role={active?.error ? 'alert' : 'status'}>
          {!active ? (en ? 'Loading odds history…' : 'Cargando historial…')
            : active.error ? (en ? 'Worm history is temporarily unavailable.' : 'El historial de Worm no está disponible por ahora.')
              : (en ? 'Worm has no price history for this period.' : 'Worm no publicó historial de precios para este periodo.')}
        </p>
      )}
    </section>
  );
}

function BookDepth({ books, market, lang }) {
  const en = lang === 'en';
  const [outcome, setOutcome] = useState('yes');
  const book = books[outcome]?.book;
  const levels = Math.max(book?.asks.length ?? 0, book?.bids.length ?? 0);
  const shares = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  return (
    <details className="worm-depth">
      <summary>{en ? 'Market depth' : 'Profundidad del libro'}</summary>
      <div className="external-market-filters worm-history-ranges" role="group" aria-label={en ? 'Outcome' : 'Resultado'}>
        {['yes', 'no'].map(side => (
          <button type="button" key={side} aria-pressed={outcome === side} onClick={() => setOutcome(side)}>
            {outcomeLabel(market, side, lang)}
          </button>
        ))}
      </div>
      {levels > 0 ? (
        <table>
          <thead><tr>
            <th scope="col">{en ? 'Buy' : 'Compra'}</th><th scope="col">{en ? 'Shares' : 'Títulos'}</th>
            <th scope="col">{en ? 'Sell' : 'Venta'}</th><th scope="col">{en ? 'Shares' : 'Títulos'}</th>
          </tr></thead>
          <tbody>
            {Array.from({ length: levels }, (_, index) => {
              const ask = book.asks[index];
              const bid = book.bids[index];
              return (
                <tr key={index}>
                  <td>{odds(ask?.price, lang)}</td><td>{ask ? shares.format(ask.shares) : '—'}</td>
                  <td>{odds(bid?.price, lang)}</td><td>{bid ? shares.format(bid.shares) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p>{en ? 'No orders shown for this outcome.' : 'No hay órdenes visibles para este resultado.'}</p>}
    </details>
  );
}

function OrderBook({ id, market, lang }) {
  const en = lang === 'en';
  const [refresh, setRefresh] = useState(0);
  const [books, setBooks] = useState({});
  const isClosed = market != null && market.state !== 'open';
  useEffect(() => {
    if (isClosed) return undefined;
    const controller = new AbortController();
    for (const outcome of ['yes', 'no']) {
      wormClient.book({ marketId: id, outcome }, { signal: controller.signal, depth: 5 }).then(book => {
        if (!controller.signal.aborted) setBooks(previous => ({ ...previous, [outcome]: { book } }));
      }).catch(() => {
        if (!controller.signal.aborted) setBooks(previous => ({ ...previous, [outcome]: { error: true } }));
      });
    }
    return () => controller.abort();
  }, [id, isClosed, refresh]);
  const loading = !books.yes || !books.no;
  const observedAt = [books.yes?.book?.observedAt, books.no?.book?.observedAt].filter(Boolean).sort()[0];
  const hasQuote = [books.yes, books.no].some(item => item?.book?.bestAsk != null || item?.book?.bestBid != null);
  return (
    <section className="external-panel worm-quotes" aria-labelledby="worm-quotes-heading" aria-busy={!isClosed && loading}>
      <header className="worm-panel-heading">
        <h2 id="worm-quotes-heading">{en ? 'Order book' : 'Libro de órdenes'}</h2>
        {!isClosed && <button className="filter-btn" type="button" disabled={loading} onClick={() => {
          setBooks({});
          setRefresh(value => value + 1);
        }}>{en ? 'Refresh' : 'Actualizar'}</button>}
      </header>
      {isClosed ? <p>{en ? 'Trading has ended.' : 'El mercado está cerrado.'}</p> : (
        <>
          <table>
            <thead>
              <tr><th scope="col">{en ? 'Outcome' : 'Resultado'}</th><th scope="col">{en ? 'Buy' : 'Compra'}</th>
                <th scope="col">{en ? 'Sell' : 'Venta'}</th></tr>
            </thead>
            <tbody>
              {['yes', 'no'].map(outcome => {
                const book = books[outcome]?.book;
                return (
                  <tr key={outcome} data-outcome={outcome}>
                    <th scope="row">{outcomeLabel(market, outcome, lang)}</th>
                    <td>{odds(book?.bestAsk, lang)}</td>
                    <td>{odds(book?.bestBid, lang)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loading && <p role="status">{en ? 'Loading quotes…' : 'Cargando precios…'}</p>}
          {!loading && !hasQuote && !books.yes.error && !books.no.error && <p role="status">{en
            ? 'Worm has no bid or ask for this market right now.' : 'Worm no muestra precios de compra o venta para este mercado.'}</p>}
          {!loading && (books.yes.error || books.no.error) && <p role="status">{en
            ? 'Some book data could not be loaded.' : 'Parte del libro no se pudo consultar.'}</p>}
          {hasQuote && <p className="external-panel-note">
            {en ? 'Best prices shown by Worm. Snapshot only.' : 'Mejores precios visibles en Worm. Pueden cambiar.'}
            {observedAt && <> {en ? 'Fetched' : 'Consulta'} {time(observedAt, lang)}.</>}
          </p>}
          {!loading && hasQuote && <BookDepth books={books} market={market} lang={lang} />}
        </>
      )}
    </section>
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
      <Link className="external-market-back" to={back} state={location.state?.returnState}>
        ← {en ? 'Back to markets' : 'Volver a mercados'}
      </Link>
      {error && <p className="external-empty" role="alert">{error}</p>}
      {!market && !error && <p className="external-empty" role="status">{en ? 'Loading market…' : 'Cargando mercado…'}</p>}
      {market && !card && <p className="external-empty" role="alert">{en ? 'Market details are unavailable.' : 'La información de este mercado no está disponible.'}</p>}
      {card && (
        <header className="external-detail-header">
          <div className="external-venue-label">
            <span>{en ? 'Third-party market' : 'Mercado de terceros'}</span><strong>Worm</strong>
          </div>
          <h1 tabIndex={-1} ref={titleRef}>{card.displayTitle || card.title}</h1>
          <p className="external-original-title">
            {card.categoryLabel}{geo && ` · ${geo.approximate ? '≈ ' : ''}${geo.name}`}
          </p>
        </header>
      )}
      {!error && (
        <div className="external-detail-grid worm-catalog-readouts">
          <MarketChart id={id} market={localized} lang={lang} />
          <OrderBook id={id} market={localized} lang={lang} />
          {card && (
            <>
              <MarketRules market={localized} lang={lang} inline />
              <section className="external-panel worm-market-facts" aria-labelledby="worm-facts-heading">
                <h2 id="worm-facts-heading">{en ? 'Market details' : 'Datos del mercado'}</h2>
                <dl>
                  {market.startAt && <div><dt>{en ? 'Starts' : 'Inicio'}</dt><dd>{time(market.startAt, lang)}</dd></div>}
                  <div><dt>{en ? 'Trading closes' : 'Cierre de operaciones'}</dt>
                    <dd>{time(market.endAt, lang)}</dd></div>
                  <div><dt>{en ? 'Expected resolution' : 'Resolución prevista'}</dt>
                    <dd>{time(market.resolutionAt, lang)}</dd></div>
                  {card.lastTradePrice != null && (
                    <div><dt>{en ? 'Last trade price' : 'Último precio negociado'}</dt>
                      <dd>{odds(card.lastTradePrice, lang)}</dd></div>
                  )}
                  {market.provider && <div><dt>{en ? 'Default venue' : 'Plataforma predeterminada'}</dt>
                    <dd>{market.provider}</dd></div>}
                </dl>
              </section>
            </>
          )}
        </div>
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

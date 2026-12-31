import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { useIsMobile } from '@app/lib/useIsMobile.js';
import { loadWormHistoryWithFallback, WORM_HISTORY_RANGES, wormHistoryFallbackMessage } from '../../../../shared/worm-history.js';
import { validWormEventId, wormEventPath } from '@app/lib/wormRoutes.js';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import { MarketRules, WormMarketSchedule, odds, time } from '@app/components/WormMarketReadout.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { useWormQuoteView } from '../lib/useWormQuoteView.js';
import { wormDisplayedQuote, wormQuoteCache } from '../lib/wormQuoteCache.js';
import { localizeWormMarket, toWormPronosCard, WORM_CATEGORIES } from '../lib/wormDiscovery.js';
import { wormLastYesTrade } from '../lib/wormMarketDisplay.js';
import { wormOutcomeOptions } from '../lib/wormOutcomePreview.js';
import { Button, Card, Tabs } from '../ui/index.jsx';
import { solanaRecordingDemoEnabled } from '../lib/solanaRecordingDemo.js';
import '@app/pages/WormPreviewPage.css';
import './PointsExternalMarkets.css';
import { WormMarketTeams } from '../components/WormSoccerRows.jsx';
import WormFeeEstimate from '../components/WormFeeEstimate.jsx';
import MobileMarketBuyBar from '../components/MobileMarketBuyBar.jsx';
import WormMarketVolume from '../components/WormMarketVolume.jsx';
import WormResolvedResult from '../components/WormResolvedResult.jsx';
import WormTradeTicker from '../components/WormTradeTicker.jsx';
import './PointsWormMarket.css';

const WormSolanaPilot = import.meta.env.BASE_URL === '/worm-storefront/'
  ? null : lazy(() => import('../components/WormSolanaPilot.jsx'));

function outcomeLabel(market, outcome, lang) {
  const isYes = outcome === 'yes';
  return market?.outcomes.find(option => option.is_yes === isYes)?.text || (isYes ? (lang === 'en' ? 'Yes' : 'Sí') : 'No');
}

const CHART_TIME_ZONE = 'America/Mexico_City';

function MarketChart({ id, market, lang, initialOutcome }) {
  const en = lang === 'en';
  const [selection, setSelection] = useState({ range: '7d' });
  const [outcome, setOutcome] = useState(initialOutcome || 'yes');
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = range => {
      controller.signal.throwIfAborted();
      return wormClient.history(id, { range, includeWindow: true, signal: controller.signal });
    };
    loadWormHistoryWithFallback(selection.range, load).then(value => {
      if (!controller.signal.aborted) setResult({ id, selection, ...value });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ id, selection, error: true });
    });
    return () => controller.abort();
  }, [id, selection]);
  const active = result?.id === id && result.selection === selection ? result : null;
  const history = active?.history;
  const range = history?.range ?? selection.range;
  const selectedSeries = history?.series.find(line => line.key === outcome);
  const label = outcomeLabel(market, outcome, lang);
  const color = outcome === 'yes' ? 'var(--yes)' : 'var(--red)';
  const intervalSeconds = WORM_HISTORY_RANGES[range].intervalSeconds;
  // Worm timestamps buckets at their start. Plot each close when the bucket ends.
  const points = selectedSeries?.data.map(point => ({ ...point, t: point.t + intervalSeconds }));
  const latest = points?.at(-1);
  const locale = en ? 'en-US' : 'es-MX';
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const formatPrice = value => percent.format(value / 100);
  const closedAt = latest && new Date(latest.t * 1000);

  return (
    <Card className="worm-chart" aria-labelledby="worm-chart-heading" aria-busy={!active}>
      <header className="points-market-chart-header worm-chart-header">
        <div>
          <h2 id="worm-chart-heading">{en ? 'Odds history' : 'Historial de probabilidades'}</h2>
          {closedAt && (
            <p className="worm-chart-close">
              {en ? 'Last candle close' : 'Último cierre'} ·{' '}
              <time dateTime={closedAt.toISOString()}>{closedAt.toLocaleString(locale, {
                timeZone: CHART_TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
              })}</time>
            </p>
          )}
        </div>
        <Tabs label={en ? 'Outcome' : 'Resultado'} value={outcome} onChange={setOutcome}
          options={['yes', 'no'].map(value => ({ value, label: outcomeLabel(market, value, lang) }))} />
      </header>
      <div className="worm-chart-body">
        {latest ? (
          <div className="worm-chart-plot">
            {market?.state === 'open' && <WormTradeTicker series={[{ key: outcome, color }]} seed={id} />}
            <MultiSparkline
              key={outcome} series={[{ key: outcome, label, color, data: points }]}
              height={240} strokeWidth={1.5} domainMin={0} domainMax={100}
              showActivity={false} showLegend={false} showEndValue formatValue={formatPrice}
              inspectionLabel={en ? 'Price history. Use the arrow keys to inspect prices.' : 'Historial de precios. Usa las flechas para consultar los precios.'}
              timeZone={CHART_TIME_ZONE} timeMin={history.startTime} timeMax={history.endTime}
            />
          </div>
        ) : (
          <p className="worm-chart-status" role={active?.error ? 'alert' : 'status'}>
            {!active ? (en ? 'Loading odds history…' : 'Cargando historial…')
              : active.error ? (en ? 'Worm history is temporarily unavailable.' : 'El historial de Worm no está disponible por ahora.')
                : (en ? 'Worm has no price history for this period.' : 'Worm no publicó historial de precios para este periodo.')}
          </p>
        )}
        <footer className="worm-chart-footer">
          {latest && (selectedSeries.derived || active.usedFallback) && (
            <div className="worm-chart-notes">
              {active.usedFallback && <small role="status">{wormHistoryFallbackMessage(selection.range, lang)}</small>}
              {selectedSeries.derived && <small>{label} = 100% − {outcomeLabel(market, 'yes', lang)}</small>}
            </div>
          )}
          <Tabs label={en ? 'Time range' : 'Periodo'} value={range}
            onChange={next => { if (next !== range) setSelection({ range: next }); }}
            options={Object.entries(WORM_HISTORY_RANGES).map(([value, { label }]) => ({ value, label: en ? label.en : label.es }))} />
        </footer>
      </div>
    </Card>
  );
}

function BookDepth({ books, market, lang, initialOutcome }) {
  const en = lang === 'en';
  const [outcome, setOutcome] = useState(initialOutcome || 'yes');
  const book = books[outcome]?.book;
  const levels = Math.max(book?.asks.length ?? 0, book?.bids.length ?? 0);
  const shares = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  return (
    <details className="worm-depth" open={initialOutcome ? true : undefined}>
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

function SnapshotPanel({ id, market, lang }) {
  const en = lang === 'en';
  const [snapshot, setSnapshot] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    wormClient.snapshot(id, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSnapshot(data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [id]);

  const number = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const points = (value, formatter = number) => value == null ? '—' : `${formatter.format(value)} pp`;
  const depth = value => value == null ? '—' : `${number.format(value)} USDC`;
  const { price, liquidity, movement } = snapshot ?? {};
  const status = price?.quality === 'ok'
    ? (liquidity.sufficient ? null : en ? 'Low liquidity' : 'Poca liquidez')
    : en ? 'Insufficient liquidity' : 'Sin liquidez suficiente';

  return (
    <section className="external-panel worm-market-facts worm-snapshot" aria-labelledby="worm-snapshot-heading" aria-busy={!snapshot && !failed}>
      <header className="worm-panel-heading">
        <h2 id="worm-snapshot-heading">{en ? 'Liquidity snapshot' : 'Resumen de liquidez'}</h2>
        {snapshot && status && <small>{status}</small>}
      </header>
      {snapshot ? (
        <>
          <dl>
            <div><dt>{outcomeLabel(market, 'yes', lang)} · {en ? 'Midpoint' : 'Punto medio'}</dt>
              <dd>{odds(price.quality === 'ok' ? price.mid : null, lang)}</dd></div>
            <div><dt>{en ? 'Spread' : 'Diferencial'}</dt><dd>{points(price.spread == null ? null : price.spread * 100)}</dd></div>
            <div><dt>{en ? 'Bid depth' : 'Profundidad de compra'}</dt><dd>{depth(liquidity.bidUsdc)}</dd></div>
            <div><dt>{en ? 'Ask depth' : 'Profundidad de venta'}</dt><dd>{depth(liquidity.askUsdc)}</dd></div>
            <div><dt>{en ? 'Change · 24 h' : 'Cambio · 24 h'}</dt><dd>{points(movement.change24hPoints, signed)}</dd></div>
            <div><dt>{en ? 'Change · 7 days' : 'Cambio · 7 días'}</dt><dd>{points(movement.change7dPoints, signed)}</dd></div>
            <div><dt>{en ? 'Shares traded · 24 h' : 'Títulos negociados · 24 h'}</dt>
              <dd>{movement.volume24hShares == null ? '—' : number.format(Math.round(movement.volume24hShares))}</dd></div>
          </dl>
          {liquidity.bidUsdc != null && <p className="external-panel-note">
            {liquidity.scope === 'primary_venue' && (en ? 'Primary venue order book. ' : 'Libro de la plataforma principal. ')}
            {liquidity.scope === 'worm' && (en ? 'Worm order book. ' : 'Libro de Worm. ')}
            {en ? `Visible depth within ±${liquidity.bandPoints} pp of the midpoint.`
              : `Profundidad visible a ±${liquidity.bandPoints} pp del punto medio.`}
            {liquidity.depthLimited && (en ? ' The source may have more levels.' : ' La fuente puede tener más niveles.')}
          </p>}
        </>
      ) : <p role="status">{failed
        ? (en ? 'Liquidity data is temporarily unavailable.' : 'Los datos de liquidez no están disponibles por ahora.')
        : (en ? 'Loading liquidity…' : 'Cargando liquidez…')}</p>}
    </section>
  );
}

function QuoteCell({ quote, side, lang }) {
  const en = lang === 'en';
  return (
    <td>
      {odds(quote?.price, lang)}
      {quote?.reference && <small className="worm-book-reference" title={time(quote.observedAt, lang)}>
        {side === 'buy' ? (en ? 'Last buy quote' : 'Última compra observada') : (en ? 'Last sell quote' : 'Última venta observada')}
      </small>}
    </td>
  );
}

function OrderBook({ id, market, lang, initialOutcome }) {
  const en = lang === 'en';
  const [refresh, setRefresh] = useState(0);
  const [books, setBooks] = useState({});
  const isClosed = market != null && market.state !== 'open';
  const view = useWormQuoteView(isClosed ? null : id);
  const outcomes = ['yes', 'no'];
  useEffect(() => {
    if (isClosed) return undefined;
    const controller = new AbortController();
    for (const outcome of ['yes', 'no']) {
      wormClient.book({ marketId: id, outcome }, { signal: controller.signal, depth: 5 }).then(book => {
        if (controller.signal.aborted) return;
        wormQuoteCache.record([{ marketId: id, outcomes: { [outcome]: book } }]);
        setBooks(previous => ({ ...previous, [outcome]: { book, refresh } }));
      }).catch(() => {
        if (controller.signal.aborted) return;
        setBooks(previous => ({ ...previous, [outcome]: { ...previous[outcome], error: true, refresh } }));
      });
    }
    return () => controller.abort();
  }, [id, isClosed, refresh]);
  const loading = outcomes.some(outcome => books[outcome]?.refresh !== refresh);
  const error = outcomes.some(outcome => books[outcome]?.error);
  const depthBooks = Object.fromEntries(outcomes.map(outcome => [outcome,
    view?.outcomes[outcome]?.observedAt === books[outcome]?.book?.observedAt && !books[outcome]?.error ? books[outcome] : null,
  ]));
  const hasDepth = outcomes.some(outcome => depthBooks[outcome]?.book?.asks.length || depthBooks[outcome]?.book?.bids.length);
  return (
    <section className="external-panel worm-quotes" aria-labelledby="worm-quotes-heading" aria-busy={!isClosed && loading}>
      <header className="worm-panel-heading">
        <h2 id="worm-quotes-heading">{en ? 'Order book' : 'Libro de órdenes'}</h2>
        {!isClosed && <button className="filter-btn" type="button" disabled={loading} onClick={() => {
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
              {outcomes.map(outcome => (
                <tr key={outcome} data-outcome={outcome}>
                  <th scope="row">{outcomeLabel(market, outcome, lang)}</th>
                  <QuoteCell quote={wormDisplayedQuote(view, outcome, 'bestAsk')} side="buy" lang={lang} />
                  <QuoteCell quote={wormDisplayedQuote(view, outcome, 'bestBid')} side="sell" lang={lang} />
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <p role="status">{en ? 'Loading quotes…' : 'Cargando precios…'}</p>}
          {!loading && !view?.observedAt && !error && <p role="status">{en
            ? 'Worm has no recent bid or ask for this market.' : 'Worm no muestra precios recientes de compra o venta para este mercado.'}</p>}
          {!loading && error && <p role="status">{en
            ? 'Some book data could not be loaded.' : 'Parte del libro no se pudo consultar.'}</p>}
          {view?.observedAt && <p className="external-panel-note">
            {en ? 'Best prices shown by Worm. Snapshot only.' : 'Mejores precios visibles en Worm. Pueden cambiar.'}
            {' '}{en ? 'Fetched' : 'Consulta'} {time(view.observedAt, lang)}.
          </p>}
          {hasDepth && <BookDepth key={initialOutcome} books={depthBooks} market={market} lang={lang} initialOutcome={initialOutcome} />}
        </>
      )}
    </section>
  );
}

function WormMarketDetail({ id, lang, onOpenLogin, storefront }) {
  const en = lang === 'en';
  const location = useLocation();
  const [params] = useSearchParams();
  const selectedOutcome = ['yes', 'no'].includes(params.get('outcome')) ? params.get('outcome') : undefined;
  const previous = location.state?.from;
  const isMobile = useIsMobile(741);
  const [market, setMarket] = useState(null);
  const [error, setError] = useState('');
  const [tradeSide, setTradeSide] = useState('buy');
  const [tradeSelection, setTradeSelection] = useState(null);
  const [demoBuyRequest, setDemoBuyRequest] = useState(null);
  const titleRef = useRef(null);
  const tradePanelRef = useRef(null);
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
  const parent = validWormEventId(card?.eventId) ? wormEventPath(card.eventId) : null;
  const back = typeof previous === 'string' && /^\/(?![\/\\])/.test(previous)
    ? previous : params.get('view') === 'map' ? '/?view=map' : parent || '/';
  const backToEvent = back === parent;
  const geo = card?.geoLocations[0];
  const localized = market && localizeWormMarket(market, lang);
  const lastYes = wormLastYesTrade(card);
  const open = card && market.state === 'open';
  const isDemo = WormSolanaPilot && !storefront && market?.solanaDemo?.marketId === id;
  const isRecording = isDemo && solanaRecordingDemoEnabled;
  const showMobileBuyBar = isMobile && open && !error;
  const tradeOutcome = tradeSelection && tradeSelection.routeOutcome === selectedOutcome
    ? tradeSelection.outcome : selectedOutcome ?? 'yes';
  const quotes = useWormQuoteView(open ? id : null);
  const tradeOutcomes = open ? wormOutcomeOptions(localized, lang).map(option => ({
    ...option,
    buyPrice: quotes?.outcomes[option.side]?.bestAsk,
    sellPrice: quotes?.outcomes[option.side]?.bestBid,
  })) : [];
  const tradeLabel = isRecording ? (en ? 'Simulate purchase' : 'Simular compra') : (en ? 'Trade' : 'Operar');

  function chooseTradeOutcome(outcome) {
    setTradeSelection({ routeOutcome: selectedOutcome, outcome });
  }

  function openBuyEstimate(outcome) {
    setTradeSide('buy');
    chooseTradeOutcome(outcome);
    tradePanelRef.current?.focus({ preventScroll: true });
    tradePanelRef.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <main className={`external-markets external-market-detail worm-catalog-detail${showMobileBuyBar ? ' points-mobile-buy-clearance' : ''}`}>
      <Link className="external-market-back" to={back} state={location.state?.returnState}>
        ← {backToEvent ? (en ? 'Back to event' : 'Volver al evento') : (en ? 'Back to markets' : 'Volver a mercados')}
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
          {['deportes', 'esports'].includes(card.category) && (
            <WormMarketTeams market={market} eventId={parent ? card.eventId : undefined} lang={lang} />
          )}
          {card.status === 'resolved' && (
            <WormResolvedResult market={card} lang={lang} className="external-original-title" showStatus />
          )}
          <WormMarketVolume marketId={id} lang={lang} detail />
          {parent && !backToEvent && <Link className="external-market-back worm-detail-parent" to={parent}>
            {en ? 'View all event markets' : 'Ver mercados del evento'} →
          </Link>}
        </header>
      )}
      {!error && (
        <div className="external-detail-grid worm-catalog-readouts">
          <div className="external-detail-primary">
            <MarketChart key={id} id={id} market={localized} lang={lang} initialOutcome={selectedOutcome} />
            {card && (
              <div className="worm-market-information">
                {market.state === 'open' && <SnapshotPanel id={id} market={localized} lang={lang} />}
                <section className="external-panel worm-market-facts" aria-labelledby="worm-facts-heading">
                  <h2 id="worm-facts-heading">{en ? 'Market details' : 'Datos del mercado'}</h2>
                  <dl>
                    <WormMarketSchedule market={market} lang={lang} />
                    {lastYes != null && (
                      <div><dt>{en ? 'Last-trade reference' : 'Referencia de la última operación'}</dt>
                        <dd>{outcomeLabel(localized, 'yes', lang)} {odds(lastYes, lang)}</dd></div>
                    )}
                    {market.provider && <div><dt>{en ? 'Default venue' : 'Plataforma predeterminada'}</dt>
                      <dd>{market.provider}</dd></div>}
                  </dl>
                </section>
              </div>
            )}
          </div>
          <aside className="external-detail-secondary worm-market-sidebar" aria-label={en ? 'Market actions and rules' : 'Operaciones y reglas del mercado'}>
            {(open || isDemo) && (
              <section className="external-panel worm-trade-rail" ref={tradePanelRef} tabIndex={-1} aria-label={tradeLabel}>
                {open && !isDemo && <WormFeeEstimate marketId={id} lang={lang}
                  side={tradeSide} onSideChange={setTradeSide} outcome={tradeOutcome} onOutcomeChange={chooseTradeOutcome}
                  outcomes={tradeOutcomes} />}
                {isRecording && <Button variant="primary" onClick={() => onOpenLogin?.({ recordingSide: tradeOutcome })}>
                  {tradeLabel}
                </Button>}
                {isDemo && !isRecording && (
                  <Suspense fallback={null}>
                    <WormSolanaPilot marketId={id} lang={lang} onOpenLogin={onOpenLogin}
                      side={tradeOutcome} onSideChange={chooseTradeOutcome} outcomes={tradeOutcomes}
                      title={card?.displayTitle || card?.title} buyRequest={demoBuyRequest} />
                  </Suspense>
                )}
              </section>
            )}
            <div className="worm-market-information worm-sidebar-information">
              <OrderBook id={id} market={localized} lang={lang} initialOutcome={selectedOutcome} />
              {card && <MarketRules market={localized} lang={lang} inline />}
            </div>
          </aside>
        </div>
      )}
      {showMobileBuyBar && (
        <MobileMarketBuyBar tradePanelRef={tradePanelRef}
          label={isRecording ? tradeLabel : isDemo ? (en ? 'Buy' : 'Comprar') : (en ? 'Estimate a purchase' : 'Estimar una compra')}
          outcomes={tradeOutcomes.map(option => ({
            label: option.label,
            percent: option.buyPrice == null ? null : Math.round(option.buyPrice * 100),
            onBuy: () => {
              if (isRecording) onOpenLogin?.({ recordingSide: option.side });
              else if (isDemo) setDemoBuyRequest({ side: option.side });
              else openBuyEstimate(option.side);
            },
          }))} />
      )}
    </main>
  );
}

export default function PointsWormMarket({ onOpenLogin, storefront = false }) {
  const { id } = useParams();
  const lang = useLang();
  const [params] = useSearchParams();
  if (id) return <WormMarketDetail key={id} id={id} lang={lang} onOpenLogin={onOpenLogin} storefront={storefront} />;
  const map = params.get('view') === 'map';
  const category = WORM_CATEGORIES.find(entry => entry.providerCategory === params.get('category'))?.category;
  const path = map || !category || category === 'other' ? '/' : '/c/' + category;
  const search = new URLSearchParams();
  if (map) search.set('view', 'map');
  if (params.get('q')) search.set('q', params.get('q'));
  return <Navigate to={{ pathname: path, search: search.toString() }} replace />;
}

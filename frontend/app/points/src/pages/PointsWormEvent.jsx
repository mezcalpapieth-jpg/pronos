import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { validWormEventId } from '@app/lib/wormRoutes.js';
import WormEventChart from '../components/WormEventChart.jsx';
import WormEventContract from '../components/WormEventContract.jsx';
import WormEventRow from '../components/WormEventRow.jsx';
import WormEventSort, { useWormEventSort } from '../components/WormEventSort.jsx';
import WormFeeEstimate from '../components/WormFeeEstimate.jsx';
import { WormEventPageVolume } from '../components/WormPageVolume.jsx';
import WormSoccerRows, { WormMarketTeams } from '../components/WormSoccerRows.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { useWormChildMarketQuotes } from '../lib/useWormChildMarketQuotes.js';
import { useCachedWormEventVolumes, useWormEventVolumes } from '../lib/useWormEventVolumes.js';
import { orderWormChildMarkets } from '../lib/wormChildMarketOrdering.js';
import { classifyWormMarket, localizeWormMarket } from '../lib/wormDiscovery.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import { wormOutcomeOptions, wormPrimaryTeamMarket, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { wormDisplayedQuote } from '../lib/wormQuoteCache.js';
import './PointsExternalMarkets.css';
import './PointsWormMarket.css';
import './PointsWormEvent.css';

const EMPTY_MARKETS = [];

function binaryOutcomes(market) {
  return wormOutcomeOptions(market).every(option => !option.named);
}

function WormEventDetail({ eventId }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const [order, setOrder] = useWormEventSort();
  const titleRef = useRef(null);
  const tradePanelRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(order !== 'in-order');
  const [picked, setPicked] = useState(null);
  const [tradeSide, setTradeSide] = useState('buy');
  useEffect(() => {
    const controller = new AbortController();
    window.scrollTo({ top: 0, behavior: 'instant' });
    wormClient.event(eventId, { lang, signal: controller.signal }).then(event => {
      if (!controller.signal.aborted) setDetail({ lang, retry, event });
    }).catch(() => {
      if (!controller.signal.aborted) setDetail({ lang, retry, error: true });
    });
    return () => controller.abort();
  }, [eventId, lang, retry]);

  const active = detail?.lang === lang && detail.retry === retry ? detail : null;
  const event = active?.event;
  useEffect(() => {
    if (event) titleRef.current?.focus({ preventScroll: true });
  }, [event]);

  const category = event ? classifyWormMarket(event, { lang }) : null;
  const from = location.state?.from;
  const back = typeof from === 'string' && /^\/(?![\/\\])/.test(from)
    ? from : category && category.category !== 'other' ? `/c/${category.category}` : '/';
  const returnState = { from: location.pathname + location.search, returnState: location.state };
  const sports = ['deportes', 'esports'].includes(category?.category);
  const { startAt: childStart, startAtSource } = wormEventSchedule(event?.markets ?? []);
  const kickoff = sports ? event.startAt || childStart : null;
  const kickoffLabel = (event?.startAt ? event.startAtSource : startAtSource) === 'original_schedule'
    ? (en ? 'Original start' : 'Inicio original') : (en ? 'Scheduled start' : 'Inicio previsto');
  const title = lang === 'es'
    ? event?.localizedTitle || event?.markets.find(market => market.translations?.es?.eventTitle)?.translations.es.eventTitle || event?.title
    : event?.title;
  const markets = event?.markets ?? EMPTY_MARKETS;
  const sport = wormTeamScope(event ?? undefined).sport;
  const primaryRows = useMemo(() => sports && (!sport || sport === 'soccer')
    ? wormSoccerMatchRows(event?.matchOutcomes) : [], [event?.matchOutcomes, sport, sports]);
  const sortable = useMemo(() => {
    if (primaryRows.length === 0) return markets;
    const primaryIds = new Set(primaryRows.map(row => row.marketId));
    return markets.filter(market => !primaryIds.has(market.id));
  }, [markets, primaryRows]);
  const matchWinner = sports && primaryRows.length === 0 ? wormPrimaryTeamMarket(markets, event?.title) : null;
  const primaryMarket = order === 'in-order' && matchWinner === markets[0] ? matchWinner : null;
  const { quotes, now } = useWormChildMarketQuotes(sortable, order === 'percentage' && sortable.length > 1);
  const sortByVolume = order === 'volume' && sortable.length > 1;
  const cachedVolumes = useCachedWormEventVolumes(markets, !sortByVolume);
  const volumeDetail = useWormEventVolumes(eventId, sortByVolume);
  const volumes = useMemo(() => volumeDetail?.rows
    ? new Map([...(cachedVolumes ?? []), ...volumeDetail.rows]) : cachedVolumes, [cachedVolumes, volumeDetail?.rows]);
  const chartVolumes = useMemo(() => volumes && new Map([...volumes].map(([id, row]) => [id, row.totalVolume])), [volumes]);
  const otherMarkets = orderWormChildMarkets(sortable, order, { quotes, volumes: volumeDetail?.volumes, now })
    .filter(market => market !== primaryMarket);
  const canExpand = (primaryRows.length > 0 || primaryMarket) && otherMarkets.length > 0;
  const pickedMarket = !sports && markets.find(market => market.id === picked?.id && market.state === 'open' && binaryOutcomes(market));
  const estimateMarket = pickedMarket || (!sports && markets.find(market => market.state === 'open' && binaryOutcomes(market)));
  const estimateOutcome = pickedMarket ? picked.outcome : 'yes';
  const { book: estimateBook } = useWormCardBook(estimateMarket?.id ?? null, tradePanelRef);
  const estimateOptions = estimateMarket ? wormOutcomeOptions(localizeWormMarket(estimateMarket, lang), lang).map(option => ({
    ...option,
    buyQuote: wormDisplayedQuote(estimateBook, option.side, 'bestAsk'),
    sellQuote: wormDisplayedQuote(estimateBook, option.side, 'bestBid'),
  })) : [];

  function chooseEstimate(id, outcome) {
    setPicked({ id, outcome });
    setTradeSide('buy');
    tradePanelRef.current?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 920px)').matches) tradePanelRef.current?.scrollIntoView({ block: 'start' });
  }

  const renderContract = market => !sports && binaryOutcomes(market) ? (
    <WormEventRow key={market.id} market={market} lang={lang} returnState={returnState} cachedVolume={volumes?.get(market.id)}
      selectedOutcome={estimateMarket?.id === market.id ? estimateOutcome : null} onPick={chooseEstimate} />
  ) : (
    <WormEventContract key={market.id} market={{ ...market, sport: market.sport ?? event.sport, league: market.league ?? event.league,
      eventLogo: market.eventLogo ?? event.logo }} lang={lang} returnState={returnState} cachedVolume={volumes?.get(market.id)} />
  );

  return (
    <main className="external-markets external-market-detail worm-event-page" data-worm-event={eventId}>
      <Link className="external-market-back" to={back} state={location.state?.returnState}>
        ← {en ? 'Back to markets' : 'Volver a mercados'}
      </Link>
      <header className="external-detail-header">
        <div className="external-venue-label">
          <span>{en ? 'Source' : 'Fuente'}</span><strong>Worm</strong>
        </div>
        <h1 tabIndex={-1} ref={titleRef}>{title || (en ? 'Event markets' : 'Mercados del evento')}</h1>
        {category && (
          <p className="external-original-title">
            {category.categoryLabel}
            {kickoff && <> · {kickoffLabel} · <time dateTime={kickoff}>{formatWormEventDate(kickoff, lang)}</time> CDMX</>}
          </p>
        )}
        <WormEventPageVolume markets={markets} volumes={volumes} lang={lang} />
        {sports && primaryRows.length === 0 && <WormMarketTeams market={event} lang={lang} />}
      </header>
      {!active && <p className="external-empty" role="status">{en ? 'Loading markets…' : 'Cargando mercados…'}</p>}
      {active?.error && (
        <>
          <p className="external-empty" role="alert">{en ? 'Could not load this event.' : 'No se pudo cargar este evento.'}</p>
          <button type="button" className="filter-btn" onClick={() => setRetry(value => value + 1)}>
            {en ? 'Retry' : 'Reintentar'}
          </button>
        </>
      )}
      {event?.markets.length === 0 && (
        <p className="external-empty">{en ? 'No markets are available in this event.' : 'Este evento no tiene mercados disponibles.'}</p>
      )}
      {event?.markets.length > 0 && (
        <div className={`worm-event-layout${estimateMarket ? ' has-estimate' : ''}`}>
          <div className="worm-event-main">
            {markets.length > 1 && <section className="external-panel worm-event-history" aria-label={en ? 'Event odds history' : 'Historial de probabilidades del evento'}>
              <WormEventChart markets={markets} volumes={chartVolumes} lang={lang} />
            </section>}
            {primaryRows.length > 0 && <WormSoccerRows rows={primaryRows} lang={lang} league={event.league}
              eventLogo={event.logo} returnState={returnState} volumes={volumes} />}
            {primaryMarket && <ul className="worm-event-contracts" aria-label={en ? 'Match winner' : 'Ganador del partido'}>
              {renderContract(primaryMarket)}
            </ul>}
            {sortable.length > 1 && <WormEventSort lang={lang} order={order} controls="worm-event-contracts"
              setOrder={next => { if (next !== order) setExpanded(true); setOrder(next); }} />}
            {order === 'volume' && sortable.length > 1 && !volumeDetail && (
              <p className="worm-event-contract-meta" role="status">{en ? 'Loading volume…' : 'Cargando volumen…'}</p>
            )}
            {volumeDetail?.error && (
              <p className="worm-event-contract-meta" role="status">{en ? 'Volume is unavailable.' : 'Volumen no disponible.'}</p>
            )}
            {canExpand && <button type="button" className="filter-btn worm-event-more" aria-expanded={expanded}
              aria-controls="worm-event-contracts" onClick={() => setExpanded(value => !value)}>
              {expanded ? (en ? 'Show fewer markets' : 'Ver menos mercados')
                : (en ? `Show all ${markets.length} markets` : `Ver los ${markets.length} mercados`)}
            </button>}
            {otherMarkets.length > 0 && <ul id="worm-event-contracts" className="worm-event-contracts"
              hidden={canExpand && !expanded} aria-label={canExpand
                ? (en ? 'Other markets' : 'Otros mercados') : (en ? 'Markets in this event' : 'Mercados de este evento')}>
              {(!canExpand || expanded) && otherMarkets.map(renderContract)}
            </ul>}
          </div>
          {estimateMarket && (
            <aside className="external-panel worm-event-estimate worm-trade-rail" ref={tradePanelRef} tabIndex={-1}
              aria-label={en ? 'Selected market estimate' : 'Estimación del mercado seleccionado'}>
              <p className="worm-event-estimate-title">{localizeWormMarket(estimateMarket, lang).title}</p>
              <WormFeeEstimate key={estimateMarket.id} marketId={estimateMarket.id} lang={lang} side={tradeSide} onSideChange={setTradeSide}
                outcome={estimateOutcome} onOutcomeChange={outcome => setPicked({ id: estimateMarket.id, outcome })} outcomes={estimateOptions} />
            </aside>
          )}
        </div>
      )}
    </main>
  );
}

export default function PointsWormEvent() {
  const { eventId } = useParams();
  return validWormEventId(eventId) ? <WormEventDetail key={eventId} eventId={eventId} /> : <Navigate to="/" replace />;
}

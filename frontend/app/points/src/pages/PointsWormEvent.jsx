import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { validWormEventId, wormMarketPath } from '@app/lib/wormRoutes.js';
import WormEventChart from '../components/WormEventChart.jsx';
import WormEventContract from '../components/WormEventContract.jsx';
import WormEventRow from '../components/WormEventRow.jsx';
import WormEventTradePanel from '../components/WormEventTradePanel.jsx';
import WormRecordingTrade from '../components/WormRecordingTrade.jsx';
import WormEventSort, { useWormEventSort } from '../components/WormEventSort.jsx';
import { WormEventVolume } from '../components/WormMarketVolume.jsx';
import WormSoccerRows, { WormMarketTeams } from '../components/WormSoccerRows.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { useWormChildMarketQuotes } from '../lib/useWormChildMarketQuotes.js';
import { useWormEventVolumes } from '../lib/useWormEventVolumes.js';
import { orderWormChildMarkets } from '../lib/wormChildMarketOrdering.js';
import { solanaRecordingDemoEnabled } from '../lib/solanaRecordingDemo.js';
import { classifyWormMarket, localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormOutcomeOptions } from '../lib/wormOutcomePreview.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import { wormPrimaryTeamMarket, wormTeamScope } from '../lib/wormOutcomePreview.js';
import './PointsExternalMarkets.css';
import './PointsWormEvent.css';

const EMPTY_MARKETS = [];
const WormSolanaPilot = lazy(() => import('../components/WormSolanaPilot.jsx'));

function WormEventDetail({ eventId, onOpenLogin }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const [order, setOrder] = useWormEventSort();
  const titleRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(order !== 'in-order');
  const [sheet, setSheet] = useState(null);
  const [picked, setPicked] = useState(null);
  const [recordingTradeSide, setRecordingTradeSide] = useState('buy');
  const panelRef = useRef(null);
  const navigate = useNavigate();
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
  const tradable = new Set([...(event?.solanaDemo?.marketIds ?? []), event?.solanaDemo?.marketId].filter(Boolean));
  const openBuy = (market, side, amount = 0) => {
    setSheet({ market, side, request: { side, amount } });
  };
  const defaultPick = useMemo(() => {
    const open = markets.filter(market => market.state === 'open');
    const market = open.find(item => tradable.has(item.id)) ?? open[0] ?? null;
    return market ? { market, side: 'yes' } : null;
    // tradable is rebuilt each render from the event; the event identity is enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markets, event]);
  // Rows hand back a copy of the market, so match the pick by id.
  const pickedMarket = picked && markets.find(market => market.id === picked.market.id);
  const selection = pickedMarket ? { market: pickedMarket, side: picked.side } : defaultPick;
  const pick = (market, side) => {
    setPicked({ market, side });
    if (solanaRecordingDemoEnabled) setRecordingTradeSide('buy');
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };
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
  const { quotes, now } = useWormChildMarketQuotes(sortable, order === 'contested' && sortable.length > 1);
  const volumeDetail = useWormEventVolumes(eventId, markets.length > 0);
  const otherMarkets = orderWormChildMarkets(sortable, order, { quotes, volumes: volumeDetail?.volumes, now })
    .filter(market => market !== primaryMarket);
  const canExpand = (primaryRows.length > 0 || primaryMarket) && otherMarkets.length > 0;

  const binaryRows = !sports;
  const renderRow = market => (
    <WormEventRow key={market.id} market={{ ...market, tradable: tradable.has(market.id) }} lang={lang}
      volume={volumeDetail?.rows?.get(market.id) ?? null} returnState={returnState}
      selected={selection?.market.id === market.id ? selection : null} onPick={pick} />
  );
  const renderContract = market => binaryRows ? renderRow(market) : (
    <WormEventContract key={market.id} market={{ ...market, sport: market.sport ?? event.sport, league: market.league ?? event.league,
      eventLogo: market.eventLogo ?? event.logo }} lang={lang} returnState={returnState}
      volume={volumeDetail?.rows?.get(market.id) ?? null} onBuy={!solanaRecordingDemoEnabled && tradable.has(market.id) ? openBuy : undefined} />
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
        <WormEventVolume markets={markets} volumes={volumeDetail?.rows} lang={lang} />
        {sports && primaryRows.length === 0 && <WormMarketTeams market={event} lang={lang} />}
      </header>
      <div className={binaryRows && selection ? 'worm-event-layout' : undefined}>
      <div className="worm-event-main">
      {markets.length > 0 && (
        <section className="external-panel worm-event-chart-panel" aria-label={en ? 'Odds history' : 'Historial de probabilidades'}>
          <WormEventChart markets={markets} volumes={volumeDetail?.volumes} lang={lang} seed={eventId} />
        </section>
      )}
      {sheet && (
        <Suspense fallback={null}>
          <WormSolanaPilot key={sheet.market.id + sheet.side} sheetOnly marketId={sheet.market.id} lang={lang}
            onOpenLogin={onOpenLogin} side={sheet.side} onSideChange={side => setSheet(value => value && { ...value, side })}
            outcomes={wormOutcomeOptions(localizeWormMarket(sheet.market, lang), lang)}
            title={`${title} · ${localizeWormMarket(sheet.market, lang).title}`} buyRequest={sheet.request}
            onClose={() => setSheet(null)}
            onUnavailable={() => { setSheet(null); navigate(wormMarketPath(sheet.market.id), { state: returnState }); }} />
        </Suspense>
      )}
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
        <>
          {primaryRows.length > 0 && <WormSoccerRows rows={primaryRows} lang={lang} league={event.league}
            eventLogo={event.logo} returnState={returnState} volumes={volumeDetail?.rows ?? null} />}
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
          {otherMarkets.length > 0 && <ul id="worm-event-contracts" className={`worm-event-contracts${binaryRows ? " worm-event-rows" : ""}`}
            hidden={canExpand && !expanded} aria-label={canExpand
              ? (en ? 'Other markets' : 'Otros mercados') : (en ? 'Markets in this event' : 'Mercados de este evento')}>
            {(!canExpand || expanded) && otherMarkets.map(renderContract)}
          </ul>}
        </>
      )}
      </div>
      {binaryRows && selection && (
        <div className="worm-event-side" ref={panelRef}>
          {solanaRecordingDemoEnabled ? (
            <div className="worm-event-trade">
              <WormRecordingTrade key={selection.market.id} market={localizeWormMarket(selection.market, lang)} lang={lang}
                side={recordingTradeSide} onSide={setRecordingTradeSide} outcome={selection.side} showMarketTitle
                onOutcome={side => setPicked({ market: selection.market, side })} onOpenLogin={onOpenLogin} />
            </div>
          ) : (
            <WormEventTradePanel eventTitle={title} logo={event?.logo ?? selection.market.eventLogo} selection={selection} lang={lang}
              tradable={tradable.has(selection.market.id)}
              onSide={side => setPicked({ market: selection.market, side })}
              onTrade={({ market, side, amount }) => openBuy(market, side, amount)} />
          )}
        </div>
      )}
      </div>
    </main>
  );
}

export default function PointsWormEvent({ onOpenLogin }) {
  const { eventId } = useParams();
  return validWormEventId(eventId)
    ? <WormEventDetail key={eventId} eventId={eventId} onOpenLogin={onOpenLogin} /> : <Navigate to="/" replace />;
}

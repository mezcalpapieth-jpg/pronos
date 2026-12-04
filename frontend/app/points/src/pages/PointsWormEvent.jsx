import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { validWormEventId, wormMarketPath } from '@app/lib/wormRoutes.js';
import { odds } from '@app/components/WormMarketReadout.jsx';
import WormCardBook from '../components/WormCardBook.jsx';
import WormSoccerRows, { WormMarketTeams } from '../components/WormSoccerRows.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { classifyWormMarket, localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormCardDateLabel } from '../lib/wormCardDate.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import { wormPrimaryTeamMarket, wormTeamScope } from '../lib/wormOutcomePreview.js';
import './PointsExternalMarkets.css';
import './PointsWormEvent.css';

const STATES = {
  closed: { en: 'Closed', es: 'Cerrado' },
  resolved: { en: 'Resolved', es: 'Resuelto' },
  canceled: { en: 'Canceled', es: 'Cancelado' },
  cancelled: { en: 'Canceled', es: 'Cancelado' },
};

function EventContract({ market, lang, returnState }) {
  const ref = useRef(null);
  const en = lang === 'en';
  const localized = localizeWormMarket(market, lang);
  const state = STATES[market.state]?.[lang];
  const date = wormCardDateLabel({ ...market, source: 'worm' }, lang);
  const lastTrade = Number(market.lastTradePrice);
  const lastTradeLabel = market.lastTradePrice != null && lastTrade >= 0 && lastTrade <= 1 ? odds(lastTrade, lang) : null;

  return (
    <li ref={ref} data-worm-event-market={market.id}>
      <div className="worm-event-contract">
        <div className="worm-event-contract-summary">
          <Link className="worm-event-child-link" to={wormMarketPath(market.id)} state={returnState}>
            <strong>{localized.title}</strong><span aria-hidden="true">→</span>
          </Link>
          {(state || date) && <span className="worm-event-contract-meta">{[state, date].filter(Boolean).join(' · ')}</span>}
          <WormCardBook marketId={market.id} cardRef={ref} lang={lang} market={localized}
            live={market.state === 'open'} returnState={returnState} linkOutcomes />
          {lastTradeLabel && (
            <span className="worm-event-contract-meta">
              {en ? 'Last trade' : 'Último precio negociado'} · {lastTradeLabel}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function WormEventDetail({ eventId }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const titleRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(false);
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
  const markets = event?.markets ?? [];
  const sport = wormTeamScope(event ?? undefined).sport;
  const primaryRows = sports && (!sport || sport === 'soccer') ? wormSoccerMatchRows(event?.matchOutcomes) : [];
  const primaryMarket = sports && primaryRows.length === 0 ? wormPrimaryTeamMarket(markets, event?.title) : null;
  const primaryIds = new Set(primaryRows.map(row => row.marketId));
  const otherMarkets = markets.filter(market => !primaryIds.has(market.id) && market !== primaryMarket);
  const canExpand = (primaryRows.length > 0 || primaryMarket) && otherMarkets.length > 0;

  const renderContract = market => (
    <EventContract key={market.id} market={{ ...market, sport: market.sport ?? event.sport, league: market.league ?? event.league,
      eventLogo: market.eventLogo ?? event.logo }} lang={lang} returnState={returnState} />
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
        <>
          {primaryRows.length > 0 && <WormSoccerRows rows={primaryRows} lang={lang} league={event.league}
            eventLogo={event.logo} returnState={returnState} />}
          {primaryMarket && <ul className="worm-event-contracts" aria-label={en ? 'Match winner' : 'Ganador del partido'}>
            {renderContract(primaryMarket)}
          </ul>}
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
        </>
      )}
    </main>
  );
}

export default function PointsWormEvent() {
  const { eventId } = useParams();
  return validWormEventId(eventId) ? <WormEventDetail key={eventId} eventId={eventId} /> : <Navigate to="/" replace />;
}

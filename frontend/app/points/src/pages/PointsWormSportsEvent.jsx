import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { orderPointsMarkets } from '@app/lib/pointsMarketOrdering.js';
import { validWormEventId } from '@app/lib/wormRoutes.js';
import PointsMarketCard from '../components/PointsMarketCard.jsx';
import { WormEventVolume } from '../components/WormMarketVolume.jsx';
import { useWormEventVolumes } from '../lib/useWormEventVolumes.js';
import { WormMarketTeams } from '../components/WormSoccerRows.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { toWormPronosCard } from '../lib/wormDiscovery.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import './PointsExternalMarkets.css';

const VENUE_LABELS = { polymarket: 'Polymarket', kalshi: 'Kalshi', betdex: 'BetDEX', hyperliquid: 'Hyperliquid' };

function SportsEvent({ eventId }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const from = location.state?.from;
  const back = typeof from === 'string' && /^\/(?![\/\\])/.test(from) ? from : '/c/deportes';
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const key = `${lang}/${retry}`;
  useEffect(() => {
    const controller = new AbortController();
    wormClient.sportsEvent(eventId, { lang, signal: controller.signal }).then(rows => {
      if (controller.signal.aborted) return;
      const cards = rows.map(row => toWormPronosCard(row, { lang })).filter(Boolean);
      const venues = [...new Set(rows.flatMap(row => (row.venues ?? []).map(venue => VENUE_LABELS[venue.venue]).filter(Boolean)))];
      setDetail({ key, venues, cards: orderPointsMarkets(cards, 'closing') });
    }).catch(() => {
      if (!controller.signal.aborted) setDetail({ key, error: true });
    });
    return () => controller.abort();
  }, [eventId, key, lang]);

  const active = detail?.key === key ? detail : null;
  const cards = active?.cards ?? [];
  const volumes = useWormEventVolumes(eventId, cards.length > 0)?.rows;
  const { startAt, startAtSource } = wormEventSchedule(cards);
  const startLabel = startAtSource === 'original_schedule' ? (en ? 'Original start' : 'Inicio original')
    : (en ? 'Scheduled start' : 'Inicio previsto');
  const title = cards[0]?.eventLabel || cards[0]?.eventTitle || (en ? 'Sports markets' : 'Mercados deportivos');
  return (
    <main className="external-markets external-market-detail" data-worm-sports-event={eventId}>
      <Link className="external-market-back" to={back}>
        ← {en ? 'Back to markets' : 'Volver a mercados'}
      </Link>
      <header className="external-detail-header">
        <div className="external-venue-label">
          <span>{en ? 'Source' : 'Fuente'}</span><strong>Worm</strong>
          {active?.venues?.length > 0 && <span>· {active.venues.join(' / ')}</span>}
        </div>
        <h1>{title}</h1>
        <WormEventVolume markets={cards} volumes={volumes} lang={lang} openOnly />
        {cards.length > 0 && <WormMarketTeams market={cards[0]} lang={lang} />}
        {startAt && (
          <p className="external-original-title">
            {startLabel} · <time dateTime={startAt}>{formatWormEventDate(startAt, lang)}</time> CDMX
          </p>
        )}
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
      {active?.cards?.length === 0 && (
        <p className="external-empty">{en ? 'This event has no open markets.' : 'Este evento no tiene mercados abiertos.'}</p>
      )}
      {cards.length > 0 && (
        <div className="markets-grid">
          {cards.map(market => (
            <PointsMarketCard key={market.id} market={{ ...market, displayTitle: market.contractTitle }} returnState={location.state}
              wormVolume={volumes?.get(market.id) ?? null} />
          ))}
        </div>
      )}
    </main>
  );
}

export default function PointsWormSportsEvent() {
  const { eventId } = useParams();
  return validWormEventId(eventId)
    ? <SportsEvent key={eventId} eventId={eventId} />
    : <Navigate to="/c/deportes" replace />;
}

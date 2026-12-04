import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { wormEventPath } from '@app/lib/wormRoutes.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import WormCardBook from './WormCardBook.jsx';
import WormMarketArtwork from './WormMarketArtwork.jsx';
import WormSoccerRows from './WormSoccerRows.jsx';

function useSoccerCard(eventId, cardRef, enabled) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!enabled || !cardRef.current) return undefined;
    const controller = new AbortController();
    const load = () => {
      wormClient.soccerCard(eventId, { signal: controller.signal }).then(card => {
        if (!controller.signal.aborted) setDetail({ eventId, card });
      }).catch(() => {
        if (!controller.signal.aborted) setDetail({ eventId });
      });
    };
    let observer;
    if (typeof IntersectionObserver === 'undefined') load();
    else {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        load();
      });
      observer.observe(cardRef.current);
    }
    return () => {
      observer?.disconnect();
      controller.abort();
    };
  }, [eventId, cardRef, enabled]);
  return detail?.eventId === eventId ? detail : null;
}

export default function WormEventCard({ market, leagueName }) {
  const location = useLocation();
  const lang = useLang();
  const en = lang === 'en';
  const t = useT();
  const cardRef = useRef(null);
  const [bookSample, secondSample] = market.contracts;
  const soccer = market.sport === 'soccer';
  const detail = useSoccerCard(market.wormEventId, cardRef, soccer);
  const primaryRows = wormSoccerMatchRows(detail?.card?.outcomes);
  const eventPath = wormEventPath(market.wormEventId);
  const eventState = { from: location.pathname + location.search };
  const childState = { from: eventPath, returnState: eventState };
  const { startAt, startAtSource, endAt } = wormEventSchedule(market.contracts);
  const startLabel = startAtSource === 'original_schedule' ? (en ? 'Original start' : 'Inicio original')
    : (en ? 'Scheduled start' : 'Inicio previsto');
  const label = market.displayTitle;
  const title = (
    <div className="points-card-title-row" style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
      <WormMarketArtwork market={market} lang={lang} leagueName={leagueName} />
      <div>
        <p className="mock-card-title" style={{ margin: 0 }}>{label}</p>
        {startAt && (
          <p className="points-card-subtitle">
            {startLabel} · <time dateTime={startAt}>{formatWormEventDate(startAt, lang)}</time> CDMX
          </p>
        )}
        {endAt && (
          <p className="points-card-subtitle">
            {en ? 'Next close' : 'Próximo cierre'} · <time dateTime={endAt}>{formatWormEventDate(endAt, lang)}</time> CDMX
          </p>
        )}
      </div>
    </div>
  );
  const Card = soccer ? 'article' : Link;
  const footer = <span className="mock-card-deadline">{en ? 'View markets' : 'Ver mercados'} →</span>;

  return (
    <Card
      ref={cardRef}
      className="mock-card points-market-card points-ui-card"
      data-market-source="worm"
      data-worm-event={market.wormEventId}
      style={{ color: 'inherit', textDecoration: 'none' }}
      {...(soccer ? {} : { to: eventPath, state: eventState })}
    >
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{soccer ? t('points.sport.soccer') : market.categoryLabel}</span>
        </div>
      </div>
      <div className="mock-card-body">
        {soccer ? <Link className="worm-event-card-link" to={eventPath} state={eventState}>{title}</Link> : title}
        {primaryRows.length > 0 && (
          <WormSoccerRows rows={primaryRows} lang={lang} league={detail.card.league || bookSample.league}
            eventLogo={detail.card.logo || bookSample.logo} returnState={childState} />
        )}
        {soccer && detail && primaryRows.length === 0 && (
          <p className="worm-soccer-odds-caption">
            {en ? 'Match result odds are unavailable. Open the event to see its markets.'
              : 'No hay probabilidades del resultado. Abre el evento para ver sus mercados.'}
          </p>
        )}
      </div>
      <WormCardBook
        marketId={primaryRows[0]?.marketId || bookSample.id}
        cardRef={cardRef}
        lang={lang}
        label={primaryRows[0]?.title || bookSample.contractTitle}
        outcomeLabel={primaryRows.length > 0 ? (en ? 'Yes' : 'Sí') : bookSample.yesOutcome}
      />
      {!soccer && secondSample && <span className="points-worm-event-option">{secondSample.contractTitle}</span>}
      <div className="mock-card-footer">
        {soccer ? <Link className="worm-event-card-link" to={eventPath} state={eventState} aria-label={`${en ? 'View markets' : 'Ver mercados'} · ${label}`}>{footer}</Link> : footer}
      </div>
    </Card>
  );
}

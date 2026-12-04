import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { wormEventPath } from '@app/lib/wormRoutes.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormPrimaryTeamMarket, wormTeamMatch, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import WormCardBook from './WormCardBook.jsx';
import WormMarketArtwork from './WormMarketArtwork.jsx';
import WormSoccerRows, { WormMarketTeams } from './WormSoccerRows.jsx';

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
  const [bookSample] = market.contracts;
  const { sport } = wormTeamScope(bookSample);
  const soccer = sport === 'soccer';
  const detail = useSoccerCard(market.wormEventId, cardRef, soccer);
  const primaryRows = wormSoccerMatchRows(detail?.card?.outcomes);
  const eventPath = wormEventPath(market.wormEventId);
  const eventState = { from: location.pathname + location.search };
  const childState = { from: eventPath, returnState: eventState };
  const { startAt, startAtSource, endAt } = wormEventSchedule(market.contracts);
  const nextResolution = market.contracts.map(contract => contract.resolutionAt)
    .filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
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
        {(endAt || nextResolution) && (
          <p className="points-card-subtitle">
            {endAt ? (en ? 'Next close' : 'Próximo cierre') : (en ? 'Expected resolution' : 'Resolución prevista')}
            {' · '}<time dateTime={endAt || nextResolution}>{formatWormEventDate(endAt || nextResolution, lang)}</time> CDMX
          </p>
        )}
      </div>
    </div>
  );
  const sports = market.category === 'deportes' || market.category === 'esports';
  const matchWinner = sports && wormPrimaryTeamMarket(market.contracts, bookSample.eventTitle);
  const previews = matchWinner ? [matchWinner] : market.contracts.slice(0, 2);
  const winnerNamesAppearInRows = matchWinner && wormTeamMatch(matchWinner).length === 2
    && matchWinner.outcomeOptions?.length === 2
    && matchWinner.outcomeOptions.every(option => option?.text && !/^(?:yes|no|sí)$/i.test(option.text));
  const footer = <span className="mock-card-deadline">{en ? 'View markets' : 'Ver mercados'} →</span>;

  return (
    <article
      ref={cardRef}
      className="mock-card points-market-card points-ui-card"
      data-market-source="worm"
      data-worm-event={market.wormEventId}
      style={{ color: 'inherit', textDecoration: 'none' }}
    >
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{soccer ? t('points.sport.soccer') : market.categoryLabel}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <Link className="worm-event-card-link" to={eventPath} state={eventState}>{title}</Link>
        {sports && !soccer && !winnerNamesAppearInRows && (
          <WormMarketTeams market={bookSample} lang={lang} />
        )}
        {primaryRows.length > 0 && (
          <WormSoccerRows rows={primaryRows} lang={lang} league={detail.card.league || bookSample.league}
            eventLogo={detail.card.logo || bookSample.logo} returnState={childState} />
        )}
        {primaryRows.length === 0 && previews.map(contract => (
          <WormCardBook key={contract.id} marketId={contract.id} cardRef={cardRef} lang={lang} market={contract}
            live={contract.state === 'open'} label={contract === matchWinner ? undefined : contract.contractTitle}
            returnState={childState} linkOutcomes />
        ))}
      </div>
      {primaryRows.length > 0 && <WormCardBook marketId={primaryRows[0].marketId} cardRef={cardRef} lang={lang}
        live={primaryRows[0].state === 'open'} label={primaryRows[0].title} returnState={childState} linkOutcomes />}
      <div className="mock-card-footer">
        <Link className="worm-event-card-link" to={eventPath} state={eventState} aria-label={`${en ? 'View markets' : 'Ver mercados'} · ${label}`}>{footer}</Link>
      </div>
    </article>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { wormEventPath, wormMarketPath, wormOscarsPath } from '@app/lib/wormRoutes.js';
import { wormSoccerFixtureNames } from '../../../../shared/worm-soccer-artwork.js';
import { useRankedWormEvent } from '../lib/useRankedWormEvent.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { useWormChildMarketQuotes } from '../lib/useWormChildMarketQuotes.js';
import { isOpenWormChild, orderWormChildMarkets } from '../lib/wormChildMarketOrdering.js';
import { toWormPronosCard } from '../lib/wormDiscovery.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import { wormOutcomeOptions, wormPrimaryTeamMarket, wormTeamMatch, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { wormSoccerCatalogRows, wormSoccerMatchRows } from '../lib/wormSoccerMatch.js';
import { wormOscarsTitle } from '../lib/wormOscars.js';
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
  return enabled && detail?.eventId === eventId ? detail : null;
}

export default function WormEventCard({ market, leagueName }) {
  const location = useLocation();
  const lang = useLang();
  const en = lang === 'en';
  const t = useT();
  const cardRef = useRef(null);
  const [bookSample] = market.contracts;
  const sports = market.category === 'deportes' || market.category === 'esports';
  // The unfiltered Sports and Trending feeds can omit sport and league.
  const soccerContract = market.category === 'deportes' && market.contracts.find(contract =>
    wormSoccerFixtureNames(contract.eventTitle).length === 2
      && (wormTeamScope(contract).sport ?? wormTeamMatch(contract)[0]?.sport) === 'soccer');
  const soccer = Boolean(soccerContract);
  const catalogRows = soccer ? wormSoccerCatalogRows(market.contracts, wormSoccerFixtureNames(soccerContract.eventTitle)) : [];
  const matchWinner = sports && wormPrimaryTeamMarket(market.contracts, bookSample?.eventTitle);
  const namedWinner = matchWinner && wormOutcomeOptions(matchWinner, lang).every(row => row.named);
  const namedSoccer = soccer && namedWinner && catalogRows.every(row => !row.marketId);
  const showSoccerRows = soccer && !namedSoccer;
  const detail = useSoccerCard(market.wormEventId, cardRef,
    showSoccerRows && !wormSoccerMatchRows(catalogRows).length)?.card;
  const confirmedRows = wormSoccerMatchRows(detail?.outcomes);
  const primaryRows = confirmedRows.length ? confirmedRows : catalogRows;
  const rankedMarkets = useRankedWormEvent(market.wormEventId, lang, cardRef, !soccer && !market.oscarsYear);
  const listedMarkets = useMemo(() => rankedMarkets !== null
    ? rankedMarkets.map(contract => toWormPronosCard(contract, { lang })).filter(Boolean)
    : market.contracts, [rankedMarkets, lang, market.contracts]);
  const { quotes, now } = useWormChildMarketQuotes(listedMarkets, !soccer && listedMarkets.length > 1, { requestBooks: false });
  const eventPath = market.oscarsYear ? wormOscarsPath(market.oscarsYear) : wormEventPath(market.wormEventId);
  const eventState = { from: location.pathname + location.search };
  const childState = { from: eventPath, returnState: eventState };
  const { startAt, startAtSource, endAt } = wormEventSchedule(market.contracts);
  const nextResolution = market.contracts.map(contract => contract.resolutionAt)
    .filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const startLabel = startAtSource === 'original_schedule' ? (en ? 'Original start' : 'Inicio original')
    : (en ? 'Scheduled start' : 'Inicio previsto');
  const label = market.oscarsYear ? wormOscarsTitle(market.oscarsYear, lang) : market.displayTitle;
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
  const eligible = listedMarkets.filter(contract => isOpenWormChild(contract, now));
  const previews = namedSoccer && isOpenWormChild(matchWinner, now) ? [matchWinner]
    : orderWormChildMarkets(eligible, 'contested', { quotes, now }).slice(0, 2);
  const directContract = !market.linkToEvent && !soccer && !market.oscarsYear && listedMarkets.length === 1 ? eligible[0] : null;
  const cardPath = directContract ? wormMarketPath(directContract.id) : eventPath;
  const footerLabel = directContract ? (en ? 'View market' : 'Ver mercado') : (en ? 'View markets' : 'Ver mercados');
  const winnerNamesAppearInRows = previews.some(contract => contract.id === matchWinner?.id) && wormTeamMatch(matchWinner).length === 2
    && wormOutcomeOptions(matchWinner, lang).every(row => row.named);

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
        <Link className="worm-event-card-link" to={cardPath} state={eventState}>{title}</Link>
        {sports && !soccer && !winnerNamesAppearInRows && (
          <WormMarketTeams market={bookSample} lang={lang} />
        )}
        {showSoccerRows && (
          <WormSoccerRows rows={primaryRows} lang={lang} league={detail?.league || soccerContract.league}
            eventLogo={detail?.logo || soccerContract.eventLogo} returnState={childState} />
        )}
        {!showSoccerRows && previews.map(contract => (
          <WormCardBook key={contract.id} marketId={contract.id} cardRef={cardRef} lang={lang} market={contract}
            live={contract.state === 'open'}
            label={market.oscarsYear ? contract.displayTitle
              : contract.id === matchWinner?.id || label === contract.contractTitle ? undefined : contract.contractTitle}
            returnState={directContract ? eventState : childState} linkOutcomes />
        ))}
      </div>
      <div className="mock-card-footer">
        <Link className="worm-event-card-link" to={cardPath} state={eventState} aria-label={`${footerLabel} · ${label}`}>
          <span className="mock-card-deadline">{footerLabel} →</span>
        </Link>
      </div>
    </article>
  );
}

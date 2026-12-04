import React, { useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { wormEventPath } from '@app/lib/wormRoutes.js';
import { marketPlaceholderImageSrc } from '../lib/marketImages.js';
import { formatWormEventDate, wormEventSchedule } from '../lib/wormEvents.js';
import WormCardBook from './WormCardBook.jsx';

export default function WormEventCard({ market }) {
  const location = useLocation();
  const lang = useLang();
  const en = lang === 'en';
  const t = useT();
  const cardRef = useRef(null);
  const [bookSample, secondSample] = market.contracts;
  const { startAt, startAtSource, endAt } = wormEventSchedule(market.contracts);
  const startLabel = startAtSource === 'original_schedule' ? (en ? 'Original start' : 'Inicio original')
    : (en ? 'Scheduled start' : 'Inicio previsto');
  return (
    <Link
      ref={cardRef}
      className="mock-card points-market-card points-ui-card"
      data-market-source="worm"
      data-worm-event={market.wormEventId}
      style={{ color: 'inherit', textDecoration: 'none' }}
      to={wormEventPath(market.wormEventId)}
      state={{ from: location.pathname + location.search }}
    >
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{market.sport === 'soccer' ? t('points.sport.soccer') : market.categoryLabel}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <div className="points-card-title-row" style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <img
            style={{ borderRadius: 'var(--points-radius-sm)', objectFit: 'cover', flexShrink: 0 }}
            src={pointsPublicAssetSrc(marketPlaceholderImageSrc(market))}
            width="46"
            height="46"
            loading="lazy"
            alt=""
          />
          <div>
            <p className="mock-card-title" style={{ margin: 0 }}>{market.displayTitle}</p>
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
      </div>
      <WormCardBook
        marketId={bookSample.id}
        cardRef={cardRef}
        lang={lang}
        label={bookSample.contractTitle}
        outcomeLabel={bookSample.yesOutcome}
      />
      {secondSample && <span className="points-worm-event-option">{secondSample.contractTitle}</span>}
      <div className="mock-card-footer">
        <span className="mock-card-deadline">{en ? 'View markets' : 'Ver mercados'} →</span>
      </div>
    </Link>
  );
}

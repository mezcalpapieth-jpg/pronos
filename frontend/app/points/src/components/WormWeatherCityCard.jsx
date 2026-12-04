import React, { useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { wormWeatherCityPath } from '@app/lib/wormRoutes.js';
import { MARKET_CATEGORY_IMAGE_PLACEHOLDERS } from '../lib/marketImages.js';
import WormCardBook from './WormCardBook.jsx';

export default function WormWeatherCityCard({ market }) {
  const location = useLocation();
  const lang = useLang();
  const t = useT();
  const cardRef = useRef(null);
  const cityPath = wormWeatherCityPath(market.weatherCity);
  const cityState = { from: location.pathname + location.search };
  const count = market.marketCount;
  const label = lang === 'en'
    ? (count === 1 ? '1 market' : `${count} markets`)
    : (count === 1 ? '1 mercado' : `${count} mercados`);
  return (
    <article ref={cardRef} className="mock-card points-market-card points-ui-card"
      data-market-source="worm" data-weather-city={market.weatherCity}>
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{t('points.topic.weather')}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <Link className="worm-event-card-link points-card-title-row" to={cityPath} state={cityState} style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <img
            style={{ borderRadius: 'var(--points-radius-sm)', objectFit: 'cover', flexShrink: 0 }}
            src={pointsPublicAssetSrc(MARKET_CATEGORY_IMAGE_PLACEHOLDERS.weather)}
            width="46"
            height="46"
            loading="lazy"
            alt=""
          />
          <div>
            <p className="mock-card-title" style={{ margin: 0 }}>{market.displayTitle}</p>
            <p className="points-card-subtitle">{label}</p>
          </div>
        </Link>
        {market.sample && (
          <WormCardBook marketId={market.sample.id} cardRef={cardRef} lang={lang} market={market.sample}
            label={market.sample.displayTitle || market.sample.contractTitle}
            returnState={{ from: cityPath, returnState: cityState }} linkOutcomes />
        )}
      </div>
      <div className="mock-card-footer">
        <Link className="worm-event-card-link mock-card-deadline" to={cityPath} state={cityState}>
          {lang === 'en' ? 'View markets' : 'Ver mercados'} →
        </Link>
      </div>
    </article>
  );
}

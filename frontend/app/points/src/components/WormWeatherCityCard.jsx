import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { wormWeatherCityPath } from '@app/lib/wormRoutes.js';
import { MARKET_CATEGORY_IMAGE_PLACEHOLDERS } from '../lib/marketImages.js';

export default function WormWeatherCityCard({ market }) {
  const location = useLocation();
  const lang = useLang();
  const t = useT();
  const count = market.marketCount;
  const label = lang === 'en'
    ? (count === 1 ? '1 market' : `${count} markets`)
    : (count === 1 ? '1 mercado' : `${count} mercados`);
  return (
    <Link
      className="mock-card points-market-card points-ui-card"
      data-market-source="worm"
      data-weather-city={market.weatherCity}
      style={{ color: 'inherit', textDecoration: 'none' }}
      to={wormWeatherCityPath(market.weatherCity)}
      state={{ from: location.pathname + location.search }}
    >
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{t('points.topic.weather')}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <div className="points-card-title-row" style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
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
        </div>
      </div>
    </Link>
  );
}

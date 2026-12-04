import React, { useState } from 'react';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { marketArtworkHidden, marketPlaceholderImageSrc } from '../lib/marketImages.js';
import { wormCardArtwork } from '../lib/wormCardArtwork.js';
import './WormMarketArtwork.css';

export default function WormMarketArtwork({ market, lang, leagueName }) {
  const { league, images, price, priceContract } = wormCardArtwork(market, leagueName);
  const [unavailable, setUnavailable] = useState([]);
  const image = images.find(src => !unavailable.includes(src));
  const en = lang === 'en';
  if (marketArtworkHidden()) return null;

  if (league) {
    return (
      <span className="worm-card-artwork worm-card-artwork--league" title={league.name}
        role="img" aria-label={league.name} data-artwork="league">
        <strong>{league.badge}</strong>
      </span>
    );
  }
  if (image) {
    return <img className="worm-card-artwork" src={image} alt="" width="46" height="46"
      loading="lazy" decoding="async" referrerPolicy="no-referrer" data-artwork="provider"
      onError={() => setUnavailable(previous => [...previous, image])} />;
  }
  if (price != null) {
    const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 2 }).format(price);
    const label = [en ? 'Last trade price' : 'Último precio negociado', priceContract, percent].filter(Boolean).join(' · ');
    return (
      <span className="worm-card-artwork worm-card-artwork--snapshot" title={label}
        role="img" aria-label={label} data-artwork="snapshot">
        <small>{en ? 'Last trade' : 'Último'}</small>
        <strong>{percent}</strong>
      </span>
    );
  }
  return <img className="worm-card-artwork" src={pointsPublicAssetSrc(marketPlaceholderImageSrc(market))}
    alt="" width="46" height="46" loading="lazy" data-artwork="category" />;
}

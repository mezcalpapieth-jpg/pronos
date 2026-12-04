import { WORM_SOCCER_LEAGUES, wormSoccerArtworkScope } from '../../../../shared/worm-soccer-artwork.js';

const GENERIC_SPORTS_IMAGES = new Set(['soccer', 'sports', 'football', 'basketball', 'baseball']);

function providerImage(ref) {
  if (typeof ref !== 'string' || ref.length > 2000) return null;
  try {
    const url = new URL(ref);
    if (url.origin !== 'https://cdn.worm.wtf' || url.username || url.password
      || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

function sportsImageKey(url) {
  return url?.pathname.match(/^\/events\/logos\/sports\/([a-z0-9_-]+)\.[a-z]+$/i)?.[1]?.toLowerCase();
}

export function wormCardArtwork(market, leagueName) {
  const parent = market.contracts?.length > 0;
  const sample = parent ? market.contracts[0] : market;
  const eventLogo = parent
    ? market.contracts.map(row => providerImage(row.eventLogo)).find(Boolean)
    : providerImage(sample.eventLogo);
  const ownLogo = parent ? null : providerImage(sample.logo);
  const eventThumbnail = parent
    ? market.contracts.map(row => providerImage(row.eventThumbnail)).find(Boolean)
    : providerImage(sample.eventThumbnail);
  const images = [ownLogo, eventLogo, eventThumbnail];
  const league = sample.league || market.league || wormSoccerArtworkScope((eventLogo || ownLogo)?.href)?.league;
  const sports = market.category === 'deportes';
  const known = sports && WORM_SOCCER_LEAGUES.find(([slug]) => slug === league);
  // An explicit league from a scoped feed takes precedence over its artwork.
  const label = sports ? leagueName || known?.[2] : null;
  const rawPrice = sample.lastTradePrice;
  const price = typeof rawPrice === 'string' && /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(rawPrice)
    ? Number(rawPrice) : rawPrice;
  return {
    league: label ? { name: label, badge: known?.[3] || label } : null,
    images: [...new Set(images.filter(url => url && !GENERIC_SPORTS_IMAGES.has(sportsImageKey(url))).map(url => url.href))],
    // This is the provider's recorded last trade, whose side may be unknown.
    price: Number.isFinite(price) && price >= 0 && price <= 1 ? price : null,
    priceContract: parent && sample.contractTitle !== market.displayTitle ? sample.contractTitle : null,
  };
}

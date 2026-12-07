export function wormEsportsArtworkLeague(market) {
  for (const value of [market.logo, market.eventLogo, market.event?.logo]) {
    if (typeof value !== 'string') continue;
    try {
      const url = new URL(value);
      if (url.origin !== 'https://cdn.worm.wtf' || url.username || url.password) continue;
      const league = /^\/events\/logos\/esports\/([a-z0-9-]+)\.png$/i.exec(url.pathname)?.[1];
      if (league) return league.toLowerCase();
    } catch {
      // Some rows omit the artwork or supply an invalid URL.
    }
  }
  return null;
}

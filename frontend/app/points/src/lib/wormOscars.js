const AWARD_NAME = /\b(?:oscars|academy awards|premios (?:de la academia|[óo]scar))\b/iu;
const OSCAR_CONTRACT = /\boscar (?:awards?|nominations?|winners?|wins?)\b/iu;
const CEREMONY_YEAR = /\b(20\d{2})\s+(?:oscars?|academy awards)\b|\b(?:oscars?|academy awards|premios (?:de la academia|[óo]scar))\s+(20\d{2})\b/iu;

function awardTitles(market) {
  return [market.eventTitle, market.eventLabel, market.title].filter(value => typeof value === 'string');
}

export function isWormOscarsMarket(market) {
  return market.catalogTag === 'oscars' || awardTitles(market).some(title => AWARD_NAME.test(title) || OSCAR_CONTRACT.test(title));
}

export function wormOscarsYear(market, fallbackYear = null) {
  if (!isWormOscarsMarket(market)) return null;
  for (const title of awardTitles(market)) {
    const match = title.match(CEREMONY_YEAR);
    if (match) return Number(match[1] ?? match[2]);
  }
  const resolvedYear = typeof market.resolutionAt === 'string' && market.resolutionAt.match(/^(20\d{2})-/);
  return resolvedYear ? Number(resolvedYear[1]) : fallbackYear;
}

export function wormOscarsCatalogYear(markets) {
  const years = new Set(markets.map(market => wormOscarsYear(market)).filter(Boolean));
  return years.size === 1 ? [...years][0] : null;
}

export function wormOscarsTitle(year, lang) {
  return lang === 'en' ? `${year} Oscars` : `Premios Óscar ${year}`;
}

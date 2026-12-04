import { findTeamByName } from '../../../src/lib/teamProfiles.js';
import { wormMarketPath } from '../../../src/lib/wormRoutes.js';
import { wormSoccerArtworkScope } from '../../../../shared/worm-soccer-artwork.js';

const badgeScopes = new Map([
  ['nba', ['basketball', 'nba']], ['nfl', ['football', 'nfl']], ['nhl', ['hockey', 'nhl']],
  ['mlb', ['baseball', 'mlb']], ['ncaaf', ['football', 'college-football']], ['ncaam', ['basketball', 'mens-college-basketball']],
]);
const teamSports = ['soccer', 'basketball', 'nfl', 'baseball', 'hockey', 'ncaaf', 'ncaab'];

export function wormTeamScope(market = {}) {
  const badge = /^https:\/\/cdn\.worm\.wtf\/events\/logos\/sports\/([a-z0-9-]+)\.[a-z0-9]+$/i;
  const logo = market.eventLogo ?? market.logo;
  const soccer = wormSoccerArtworkScope(logo);
  const code = badge.exec(logo)?.[1]?.toLowerCase();
  const [inferredSport, inferredLeague] = soccer ? [soccer.sport, soccer.league] : badgeScopes.get(code) ?? [];
  const sport = market.sport || inferredSport;
  return { sport, league: market.league || (sport === inferredSport ? inferredLeague : undefined) };
}

export function wormTeamMatch(market = {}) {
  const matchTitle = market.eventTitle || market.title;
  if (typeof matchTitle !== 'string') return [];
  const names = matchTitle.replace(/\s+\([A-Za-z]{3,9}\s+\d{1,2},\s+\d{4}\)$/, '').split(/\s+v(?:s)?\.?\s+/iu);
  if (names.length !== 2 || names.some(name => !name.trim())) return [];
  const { sport, league } = wormTeamScope(market);
  const candidateSports = sport ? [sport] : teamSports;
  const matches = new Map();
  for (const candidate of candidateSports) {
    const teams = names.map(name => findTeamByName(candidate, name, league));
    if (teams.every(Boolean) && teams[0].slug !== teams[1].slug) {
      matches.set(teams.map(team => `${team.sport}/${team.slug}`).join(':'), teams);
    }
  }
  return matches.size === 1 ? [...matches.values()][0] : [];
}

export function wormPrimaryTeamMarket(markets, eventTitle) {
  const matchup = /\s+v(?:s)?\.?\s+/iu.test(eventTitle ?? '');
  return markets.find(market => market.title === eventTitle)
    ?? (matchup ? markets.find(market => /^match winner$/i.test(market.title)) : undefined);
}

export function wormOutcomeOptions(market = {}, lang = 'es') {
  const options = market.outcomeOptions ?? market.outcomes;
  const supplied = Array.isArray(options) ? options : [];
  return [true, false].map(isYes => {
    const side = isYes ? 'yes' : 'no';
    const text = supplied.find(option => option?.is_yes === isYes)?.text;
    const providerLabel = typeof text === 'string' ? text.trim() : '';
    const named = Boolean(providerLabel) && !/^(?:yes|s[ií]|no)$/i.test(providerLabel);
    const label = named ? providerLabel : (isYes ? (lang === 'en' ? 'Yes' : 'Sí') : 'No');
    return { side, label, named };
  });
}

export function wormOutcomeBuyPrice(quote) {
  const ask = quote?.bestAsk;
  const price = (typeof ask === 'number' || typeof ask === 'string' && /^\d+(?:\.\d+)?$/.test(ask)) ? Number(ask) : NaN;
  return Number.isFinite(price) && price >= 0 && price <= 1 ? price : null;
}

export function wormOutcomePath(marketId, side) {
  return `${wormMarketPath(marketId)}?outcome=${side === 'no' ? 'no' : 'yes'}`;
}

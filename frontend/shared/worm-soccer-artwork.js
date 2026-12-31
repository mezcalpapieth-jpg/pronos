export const WORM_SOCCER_LEAGUES = [
  ['eng.1', 'epl', 'Premier League', 'Premier League'],
  ['esp.1', 'lal', 'LaLiga', 'LALIGA'],
  ['ita.1', 'sea', 'Serie A', 'SERIE A'],
  ['fra.1', 'fl1', 'Ligue 1', 'LIGUE 1'],
  ['ger.1', 'bun', 'Bundesliga', 'BUND'],
  ['mex.1', 'ligamx', 'Liga MX', 'LIGA MX'],
  ['usa.1', 'mls', 'MLS', 'MLS'],
  ['uefa.champions', 'ucl', 'Champions League', 'UCL'],
  ['uefa.europa', 'uel', 'Europa League', 'UEL'],
  ['por.1', null, 'Primeira Liga', 'LIGA PT'],
  ['aus.1', null, 'A-League', 'A-LEAGUE'],
  ['ned.1', 'ere', 'Eredivisie', 'ERE'],
  ['ksa.1', 'spl', 'Saudi Pro League', 'SPL'],
  ['eng.2', 'elc', 'EFL Championship', 'EFL'],
  ['eng.fa', 'efa', 'FA Cup', 'FA CUP'],
  ['ger.2', 'bl2', '2. Bundesliga', '2. BUND'],
  ['fra.2', 'fr2', 'Ligue 2', 'LIGUE 2'],
  ['esp.2', 'es2', 'LaLiga 2', 'LALIGA 2'],
  ['ita.2', 'itsb', 'Serie B', 'SERIE B'],
];

const leagueByArtwork = new Map(WORM_SOCCER_LEAGUES
  .filter(([, key]) => key)
  .map(([league, key]) => [key, league]));
for (const [key, league] of Object.entries({
  soccer: null, laliga: 'esp.1', 'serie-a': 'ita.1', 'ligue-1': 'fra.1',
  bundesliga: 'ger.1', 'liga-mx': 'mex.1', mex: 'mex.1', col1: 'col.1',
})) leagueByArtwork.set(key, league);

export function wormSoccerArtworkScope(logo) {
  const key = /^https:\/\/cdn\.worm\.wtf\/events\/logos\/sports\/([a-z0-9-]+)\.png$/i.exec(logo)?.[1]?.toLowerCase();
  return leagueByArtwork.has(key) ? { sport: 'soccer', league: leagueByArtwork.get(key) } : null;
}

export function wormSoccerFixtureNames(title) {
  if (typeof title !== 'string') return [];
  const names = title.split(/\s+v(?:s)?\.?\s+/iu).map(name => name.trim());
  return names.length === 2 && names.every(Boolean) && names[0].toLowerCase() !== names[1].toLowerCase() ? names : [];
}

const fixtureName = value => typeof value === 'string'
  ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';

export function wormSoccerFixtureRole(names, title, labels) {
  const [home, away] = names.map(fixtureName);
  if (!home || !away || home === away || !Array.isArray(labels) || labels.length !== 2
    || !labels.some(item => item?.is_yes === true && fixtureName(item.text) === 'yes')
    || !labels.some(item => item?.is_yes === false && fixtureName(item.text) === 'no')) return null;
  const name = fixtureName(title);
  if (name === home) return 'home';
  if (name === away) return 'away';
  return name === 'draw' || name === 'tie' ? 'draw' : null;
}

export function wormSoccerFixtureIsFullTime(rules) {
  return !rules.some(rule => typeof rule === 'string'
    && /\b(?:first half|second half|first 45 minutes|second 45 minutes|double chance)\b/i.test(rule));
}

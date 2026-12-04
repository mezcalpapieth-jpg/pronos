import { writeFile } from 'node:fs/promises';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const LEAGUES = [
  ['soccer/eng.1', 'soccer', 'Premier League', 'Inglaterra'],
  ['soccer/esp.1', 'soccer', 'La Liga', 'España'],
  ['soccer/ita.1', 'soccer', 'Serie A', 'Italia'],
  ['soccer/ger.1', 'soccer', 'Bundesliga', 'Alemania'],
  ['soccer/fra.1', 'soccer', 'Ligue 1', 'Francia'],
  ['soccer/mex.1', 'soccer', 'Liga MX', 'México'],
  ['soccer/usa.1', 'soccer', 'MLS'],
  ['soccer/eng.2', 'soccer', 'Championship', 'Inglaterra'],
  ['soccer/esp.2', 'soccer', 'LaLiga Hypermotion', 'España'],
  ['soccer/ger.2', 'soccer', '2. Bundesliga', 'Alemania'],
  ['soccer/ita.2', 'soccer', 'Serie B', 'Italia'],
  ['soccer/fra.2', 'soccer', 'Ligue 2', 'Francia'],
  ['soccer/ned.1', 'soccer', 'Eredivisie', 'Países Bajos'],
  ['soccer/por.1', 'soccer', 'Primeira Liga', 'Portugal'],
  ['soccer/bel.1', 'soccer', 'Belgian Pro League', 'Bélgica'],
  ['soccer/tur.1', 'soccer', 'Süper Lig', 'Turquía'],
  ['soccer/sco.1', 'soccer', 'Scottish Premiership', 'Escocia'],
  ['soccer/aus.1', 'soccer', 'A-League Men', 'Australia'],
  ['soccer/arg.1', 'soccer', 'Liga Profesional Argentina', 'Argentina'],
  ['soccer/bra.1', 'soccer', 'Brasileiro Série A', 'Brasil'],
  ['soccer/ksa.1', 'soccer', 'Saudi Pro League', 'Arabia Saudita'],
  ['soccer/aut.1', 'soccer', 'Austrian Bundesliga', 'Austria'],
  ['soccer/den.1', 'soccer', 'Danish Superliga', 'Dinamarca'],
  ['soccer/nor.1', 'soccer', 'Eliteserien', 'Noruega'],
  ['soccer/swe.1', 'soccer', 'Allsvenskan', 'Suecia'],
  ['soccer/sui.1', 'soccer', 'Swiss Super League', 'Suiza'],
  ['soccer/gre.1', 'soccer', 'Greek Super League', 'Grecia'],
  ['soccer/rou.1', 'soccer', 'Romania Superliga', 'Rumania'],
  ['soccer/jpn.1', 'soccer', 'J.League', 'Japón'],
  ['soccer/ind.1', 'soccer', 'Indian Super League', 'India'],
  ['soccer/col.1', 'soccer', 'Primera A Colombia', 'Colombia'],
  ['soccer/chi.1', 'soccer', 'Primera División de Chile', 'Chile'],
  ['soccer/uru.1', 'soccer', 'Liga AUF Uruguaya', 'Uruguay'],
  ['soccer/ecu.1', 'soccer', 'LigaPro Ecuador', 'Ecuador'],
  ['soccer/per.1', 'soccer', 'Liga 1 Perú', 'Perú'],
  ['soccer/par.1', 'soccer', 'Primera División de Paraguay', 'Paraguay'],
  ['soccer/mex.2', 'soccer', 'Liga de Expansión MX', 'México'],
  ['soccer/arg.2', 'soccer', 'Primera Nacional', 'Argentina'],
  ['soccer/bra.2', 'soccer', 'Brasileiro Série B', 'Brasil'],
  ['soccer/eng.3', 'soccer', 'English League One', 'Inglaterra'],
  ['soccer/eng.4', 'soccer', 'English League Two', 'Inglaterra'],
  ['soccer/eng.5', 'soccer', 'English National League', 'Inglaterra'],
  ['soccer/ned.2', 'soccer', 'Eerste Divisie', 'Países Bajos'],
  ['soccer/usa.usl.1', 'soccer', 'USL Championship', 'Estados Unidos'],
  ['basketball/nba', 'basketball', 'NBA'],
  ['basketball/wnba', 'wnba', 'WNBA'],
  ['basketball/mens-college-basketball', 'ncaab', 'NCAAB'],
  ['basketball/womens-college-basketball', 'ncaaw', 'NCAAW'],
  ['football/nfl', 'nfl', 'NFL'],
  ['football/college-football', 'ncaaf', 'NCAAF'],
  ['baseball/mlb', 'baseball', 'MLB'],
  ['hockey/nhl', 'nhl', 'NHL'],
];
const CUPS = [
  ['uefa.champions', 'uefa-cl', 'UEFA Champions League'],
  ['uefa.europa', 'uefa-europa-league', 'UEFA Europa League'],
  ['uefa.europa.conf', 'uefa-conference-league', 'UEFA Conference League'],
  ['conmebol.libertadores', 'copa-libertadores', 'Copa Libertadores'],
  ['uefa.champions_qual', 'champions-qualifying', 'UEFA Champions League Qualifying'],
  ['uefa.wchampions', 'women-champions-league', "UEFA Women's Champions League"],
  ['uefa.wchampions_qual', 'women-champions-qualifying', "UEFA Women's Champions League Qualifying"],
  ['concacaf.leagues.cup', 'leagues-cup', 'Leagues Cup'],
  ['conmebol.sudamericana', 'copa-sudamericana', 'Copa Sudamericana'],
  ['eng.fa', 'fa-cup', 'English FA Cup'],
  ['eng.league_cup', 'carabao-cup', 'English Carabao Cup'],
  ['esp.copa_del_rey', 'copa-del-rey', 'Copa del Rey'],
  ['ger.dfb_pokal', 'dfb-pokal', 'DFB-Pokal'],
  ['bra.copa_do_brazil', 'copa-do-brasil', 'Copa do Brasil'],
  ['afc.champions', 'afc-champions', 'AFC Champions League Elite'],
  ['afc.cup', 'afc-cup', 'AFC Champions League Two'],
];

async function leagueTeams(path) {
  const response = await fetch(`${ESPN}/${path}/teams?limit=1000`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${path}: ESPN returned ${response.status}`);
  const data = await response.json();
  const teams = data?.sports?.flatMap(sport => sport.leagues.flatMap(league => league.teams.map(item => item.team)));
  if (!teams?.length || teams.length >= 1000) throw new Error(`${path}: empty or incomplete team directory`);
  return teams;
}

function safeLogo(team) {
  const available = team.logos?.filter(({ href }) => /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/[\w/.-]+\.(?:png|svg)$/i.test(href));
  const url = available?.find(logo => logo.rel?.includes('default'))?.href ?? available?.[0]?.href;
  return url?.replace('https://a.espncdn.com/i/teamlogos/', '') ?? null;
}

function teamRow(team) {
  if (!/^\d+$/.test(team.id) || !team.displayName || team.isActive === false) return null;
  const name = team.displayName;
  const aliases = [...new Set([team.shortDisplayName, team.name, team.abbreviation, team.slug])]
    .filter(alias => alias && alias.toLowerCase() !== name.toLowerCase());
  return [team.id, name, safeLogo(team), ...aliases];
}

async function readBatches(items, action) {
  const result = [];
  for (let offset = 0; offset < items.length; offset += 6) {
    result.push(...await Promise.all(items.slice(offset, offset + 6).map(action)));
  }
  return result;
}

const leagues = await readBatches(LEAGUES, async ([path, sport, league, country = null]) => {
  const rows = (await leagueTeams(path)).map(teamRow).filter(Boolean);
  console.log(`${path} ${rows.length} teams, ${rows.filter(row => row[2]).length} crests`);
  return { path, sport, league, country, rows };
});

const cups = await readBatches(CUPS, async ([path, slug, name]) => {
  const rows = (await leagueTeams(`soccer/${path}`)).map(teamRow).filter(Boolean);
  return { path: `soccer/${path}`, slug, name, rows };
});

const soccerIds = new Set(leagues.filter(group => group.sport === 'soccer').flatMap(group => group.rows.map(([id]) => id)));
const compactCups = cups.map(cup => ({
  ...cup,
  teamIds: cup.rows.map(([id]) => id),
  rows: cup.rows.filter(([id]) => {
    if (soccerIds.has(id)) return false;
    soccerIds.add(id);
    return true;
  }),
}));

function fieldLines(groups) {
  return groups.map(({ rows, ...info }) => {
    const fields = JSON.stringify(info).slice(1, -1);
    const teams = rows.length ? `[\n${rows.map(row => `    ${JSON.stringify(row)},`).join('\n')}\n  ]` : '[]';
    return `  { ${fields}, rows: ${teams} },`;
  }).join('\n');
}

await writeFile(new URL('../app/src/lib/espnTeamCatalog.js', import.meta.url),
  `// Generated from public ESPN league team directories on ${new Date().toISOString().slice(0, 10)}.\n`
  + '// Refresh with node frontend/ops/update-team-catalog.mjs.\n'
  + `export const ESPN_LEAGUE_TEAMS = [\n${fieldLines(leagues)}\n];\n`
  + `export const ESPN_SOCCER_CUP_ROSTERS = [\n${fieldLines(compactCups)}\n];\n`);

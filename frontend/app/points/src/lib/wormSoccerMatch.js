import { findTeamByName, findTeamProfile, normalizeTeamName } from '../../../src/lib/teamProfiles.js';
import { teamDirectoryKey } from '../../../src/lib/teamDirectory.js';

// Full club names observed in Worm fixtures, keyed to existing Pronos team
// profiles. Match aliases exactly so reserve, youth, and women's teams remain distinct.
const aliases = new Map([
  ['Abha Saudi Club', 'abha'],
  ['AC Monza', 'monza'],
  ['Al Fateh Saudi Club', 'al-fateh'],
  ['Al Fayha Saudi Club', 'al-fayha'],
  ['Al Kholood Saudi Club', 'al-kholood'],
  ['Amed Sportif', 'amed-sfk'],
  ['Angers SCO', 'angers'],
  ['AS Monaco FC', 'as-monaco'],
  ['Ascoli Calcio 1898 FC', 'ascoli'],
  ['Atletico Nacional Medellin', 'atletico-nacional'],
  ['Birmingham City FC', 'birmingham-city'],
  ['Blackburn Rovers FC', 'blackburn-rovers'],
  ['Bolton Wanderers FC', 'bolton-wanderers'],
  ['Brighton & Hove Albion FC', 'brighton'],
  ['Bristol City FC', 'bristol-city'],
  ['CA Bucaramanga', 'atletico-bucaramanga'],
  ['Carrarese Calcio', 'carrarese'],
  ['CD Once Caldas', 'once-caldas'],
  ['Cesena FC', 'cesena'],
  ['Charlton Athletic FC', 'charlton-athletic'],
  ['Coventry City FC', 'coventry-city'],
  ['Derby County FC', 'derby-county'],
  ['Eastleigh FC', 'eastleigh'],
  ['FC Alverca', 'alverca'],
  ['FC Lorient', 'lorient'],
  ['Frosinone Calcio', 'frosinone'],
  ['Gateshead FC', 'gateshead'],
  ['Grazer AK 1902', 'grazer-ak'],
  ['Hertha BSC', 'hertha-berlin'],
  ['Kyōto Sanga FC', 'kyoto-sanga'],
  ['Le Mans FC', 'le-mans'],
  ['Lille OSC', 'lille'],
  ['Málaga CF', 'malaga'],
  ['Mantova 1911', 'mantova'],
  ['Middlesbrough FC', 'middlesbrough'],
  ['Millonarios FC', 'millonarios'],
  ['Millwall FC', 'millwall'],
  ['Modena FC 2018', 'modena'],
  ['Moreirense FC', 'moreirense'],
  ['Paris Saint-Germain FC', 'psg'],
  ['Parma Calcio 1907', 'parma'],
  ['Queens Park Rangers FC', 'queens-park-rangers'],
  ['Racing Club de Lens', 'lens'],
  ['RC Celta de Vigo', 'celta-vigo'],
  ['RC Deportivo A Coruña', 'deportivo'],
  ['RC Strasbourg Alsace', 'strasbourg'],
  ['Real Racing Club', 'racing-santander'],
  ['Real Sociedad de Fútbol', 'real-sociedad'],
  ['Salford City FC', 'salford-city'],
  ['SK Rapid', 'rapid-vienna'],
  ['Solihull Moors FC', 'solihull-moors'],
  ['SS Arezzo', 'arezzo'],
  ['Stoke City FC', 'stoke-city'],
  ['SV Ried', 'sv-josko-ried'],
  ['Swansea City AFC', 'swansea-city'],
  ['Tranmere Rovers FC', 'tranmere-rovers'],
  ['US Sassuolo Calcio', 'sassuolo'],
  ['Venezia FC', 'venezia'],
  ['Watford FC', 'watford'],
  ['Wellington Phoenix FC', 'wellington-phoenix'],
  ['Wolfsberger AC', 'wolfsberger'],
  ['WSG Tirol', 'wsg-swarovski-tirol'],
].map(([label, slug]) => [normalizeTeamName(label), slug]));

const roles = ['home', 'draw', 'away'];
const womensCompetitions = new Set([
  'women-champions-league', 'women-champions-qualifying',
]);

function domesticAssociation(league) {
  return /^(?:soccer\/)?([a-z]+)\.\d+$/i.exec(league ?? '')?.[1]?.toLowerCase();
}

export function findWormTeamProfile(sport, label, league) {
  const team = findTeamByName(sport, label, league);
  if (sport !== 'soccer') return team;
  const competition = league?.split('/').pop();
  if (competition === 'uefa.wchampions' || competition === 'uefa.wchampions_qual'
    || womensCompetitions.has(competition)) {
    return team?.competitions.some(cup => womensCompetitions.has(cup)) ? team : null;
  }
  const alias = aliases.get(normalizeTeamName(label));
  const profile = team ?? (alias ? findTeamProfile('soccer', alias) : null);
  const association = domesticAssociation(league);
  // The catalog and the fixture can list different divisions after promotion or relegation.
  return association && domesticAssociation(profile?.espnLeaguePath) !== association ? null : profile;
}

export function wormSoccerMatchRows(outcomes) {
  if (!Array.isArray(outcomes) || outcomes.length !== roles.length) return [];
  const rows = roles.map(role => outcomes.find(outcome => outcome.role === role));
  return rows.every(row => row?.marketId && row.title) && new Set(rows.map(row => row.marketId)).size === roles.length ? rows : [];
}

export function wormSoccerCatalogRows(contracts, [home, away]) {
  const titles = { home, draw: 'Draw', away };
  return roles.map(role => {
    const candidates = contracts.filter(contract => contract.soccerFixtureRole === role);
    const market = candidates.length === 1 ? candidates[0] : null;
    return { role, title: market?.title ?? titles[role], marketId: market?.id,
      logo: market?.logo, state: market?.state,
      yesPrice: market?.lastTradePrice == null ? null : Number(market.lastTradePrice) };
  });
}

export function wormSoccerTeamProfile(row, league) {
  return row.role === 'draw' ? null : findWormTeamProfile('soccer', row.title, league);
}

export function wormSoccerCrest(row, team, directoryLogos, eventLogo) {
  const localLogo = team?.logoUrl || (team && directoryLogos[teamDirectoryKey(team)]);
  if (localLogo) return localLogo;
  if (row.role === 'draw' || !row.logo || row.logo === eventLogo) return null;
  try {
    const url = new URL(row.logo);
    // Worm's sporting event logos are competition artwork, not team crests.
    return url.protocol === 'https:' && !url.pathname.startsWith('/events/logos/sports/') ? url.href : null;
  } catch {
    return null;
  }
}

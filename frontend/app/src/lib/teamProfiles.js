import { ESPN_LEAGUE_TEAMS, ESPN_SOCCER_CUP_ROSTERS } from './espnTeamCatalog.js';

export function normalizeTeamName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/ł/g, 'l')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const normalizeKey = normalizeTeamName;

function slugify(value) {
  return normalizeKey(value).replace(/\s+/g, '-');
}

function espnLogo(kind, id) {
  if (!kind || !id) return null;
  return `https://a.espncdn.com/i/teamlogos/${kind}/500/${id}.png`;
}

const LMB_LOGO_BASE = 'https://d11rb39sj794dg.cloudfront.net/public';
const LMB_LOGOS_BY_SLUG = {
  'acereros-de-monclova': `${LMB_LOGO_BASE}/2024-04/Acereros.png`,
  'algodoneros-union-laguna': `${LMB_LOGO_BASE}/2024-04/Algodoneros.png`,
  'bravos-de-leon': `${LMB_LOGO_BASE}/2024-04/Bravos.png`,
  'caliente-de-durango': `${LMB_LOGO_BASE}/2025-03/caliente.png`,
  'charros-de-jalisco-lmb': `${LMB_LOGO_BASE}/2024-04/Charros.png`,
  'conspiradores-de-queretaro': `${LMB_LOGO_BASE}/2024-04/Conspiradores.png`,
  'diablos-rojos-del-mexico': `${LMB_LOGO_BASE}/2024-04/Diablos.png`,
  'dorados-de-chihuahua': `${LMB_LOGO_BASE}/2024-04/Dorados1.png`,
  'el-aguila-de-veracruz': `${LMB_LOGO_BASE}/2025-05/veracruz.png`,
  'guerreros-de-oaxaca': `${LMB_LOGO_BASE}/2024-04/Guerreros.png`,
  'leones-de-yucatan': `${LMB_LOGO_BASE}/2024-04/Leones.png`,
  'olmecas-de-tabasco': `${LMB_LOGO_BASE}/2026-03/olmecas_azul.png`,
  'pericos-de-puebla': `${LMB_LOGO_BASE}/2024-04/Pericos.png`,
  'piratas-de-campeche': `${LMB_LOGO_BASE}/2024-04/Piratas.png`,
  'rieleros-de-aguascalientes': `${LMB_LOGO_BASE}/2026-01/rieleros_azul.png`,
  'saraperos-de-saltillo': `${LMB_LOGO_BASE}/2024-04/Saraperos.png`,
  'sultanes-de-monterrey-lmb': `${LMB_LOGO_BASE}/2024-04/Sultanes.png`,
  'tecolotes-de-los-dos-laredos': `${LMB_LOGO_BASE}/2024-04/Tecolotes.png`,
  'tigres-de-quintana-roo': `${LMB_LOGO_BASE}/2025-04/Tigres_2025.png`,
  'toros-de-tijuana': `${LMB_LOGO_BASE}/2024-04/Toros.png`,
};

const LMP_LOGOS_BY_SLUG = {
  'aguilas-de-mexicali': 'https://www.mlbstatic.com/team-logos/673.svg',
  'algodoneros-de-guasave': 'https://www.mlbstatic.com/team-logos/5482.svg',
  'caneros-de-los-mochis': 'https://www.mlbstatic.com/team-logos/675.svg',
  'charros-de-jalisco-lmp': 'https://www.mlbstatic.com/team-logos/674.svg',
  'jaguares-de-nayarit': 'https://www.mlbstatic.com/team-logos/6483.svg',
  'mayos-de-navojoa': 'https://www.mlbstatic.com/team-logos/676.svg',
  'naranjeros-de-hermosillo': 'https://www.mlbstatic.com/team-logos/677.svg',
  'tomateros-de-culiacan': 'https://www.mlbstatic.com/team-logos/678.svg',
  'venados-de-mazatlan': 'https://www.mlbstatic.com/team-logos/679.svg',
  'yaquis-de-ciudad-obregon': 'https://www.mlbstatic.com/team-logos/680.svg',
};

const SOCCER_ESPN_LEAGUE_PATH = {
  'Premier League': 'soccer/eng.1',
  'La Liga': 'soccer/esp.1',
  'Serie A': 'soccer/ita.1',
  Bundesliga: 'soccer/ger.1',
  'Liga MX': 'soccer/mex.1',
  'Ligue 1': 'soccer/fra.1',
  MLS: 'soccer/usa.1',
};

function makeSoccerTeam([slug, name, league, country, aliases = [], extra = {}]) {
  const espnTeamId = extra.espnTeamId || null;
  return {
    slug,
    name,
    sport: 'soccer',
    league,
    country,
    aliases,
    espnTeamId,
    espnLeaguePath: extra.espnLeaguePath || SOCCER_ESPN_LEAGUE_PATH[league] || null,
    espnLogoKind: 'soccer',
    logoUrl: extra.logoUrl || espnLogo('soccer', espnTeamId),
    ...extra,
  };
}

const SOCCER_TEAMS = [
  // Premier League
  ['arsenal', 'Arsenal', 'Premier League', 'Inglaterra', ['Arsenal FC', 'Arsenal London'], { competitions: ['uefa-cl'], footballDataId: 57, espnTeamId: 359, logoUrl: espnLogo('soccer', 359) }],
  ['aston-villa', 'Aston Villa', 'Premier League', 'Inglaterra', ['Aston Villa FC', 'Villa', 'AVL'], { competitions: ['uefa-europa-league'], footballDataId: 58, espnTeamId: 362, logoUrl: espnLogo('soccer', 362) }],
  ['bournemouth', 'Bournemouth', 'Premier League', 'Inglaterra', ['AFC Bournemouth', 'Cherries']],
  ['brentford', 'Brentford', 'Premier League', 'Inglaterra', ['Brentford FC']],
  ['brighton', 'Brighton & Hove Albion', 'Premier League', 'Inglaterra', ['Brighton', 'Brighton and Hove Albion', 'BHA']],
  ['burnley', 'Burnley', 'Premier League', 'Inglaterra', ['Burnley FC']],
  ['chelsea', 'Chelsea', 'Premier League', 'Inglaterra', ['Chelsea FC'], { footballDataId: 61, espnTeamId: 363, logoUrl: espnLogo('soccer', 363) }],
  ['crystal-palace', 'Crystal Palace', 'Premier League', 'Inglaterra', ['Crystal Palace FC', 'Palace', 'CRY'], { competitions: ['uefa-conference-league'], footballDataId: 354, espnTeamId: 384, logoUrl: espnLogo('soccer', 384) }],
  ['everton', 'Everton', 'Premier League', 'Inglaterra', ['Everton FC']],
  ['fulham', 'Fulham', 'Premier League', 'Inglaterra', ['Fulham FC']],
  ['leeds-united', 'Leeds United', 'Premier League', 'Inglaterra', ['Leeds', 'Leeds United FC']],
  ['liverpool', 'Liverpool', 'Premier League', 'Inglaterra', ['Liverpool FC']],
  ['manchester-city', 'Manchester City', 'Premier League', 'Inglaterra', ['Man City', 'Manchester City FC'], { footballDataId: 65, espnTeamId: 382, logoUrl: espnLogo('soccer', 382) }],
  ['manchester-united', 'Manchester United', 'Premier League', 'Inglaterra', ['Man United', 'Man Utd', 'Manchester United FC'], { footballDataId: 66, espnTeamId: 360, logoUrl: espnLogo('soccer', 360) }],
  ['newcastle-united', 'Newcastle United', 'Premier League', 'Inglaterra', ['Newcastle', 'NUFC']],
  ['nottingham-forest', 'Nottingham Forest', 'Premier League', 'Inglaterra', ['Forest', 'Nottingham Forest FC']],
  ['sunderland', 'Sunderland', 'Premier League', 'Inglaterra', ['Sunderland AFC']],
  ['tottenham-hotspur', 'Tottenham Hotspur', 'Premier League', 'Inglaterra', ['Tottenham', 'Spurs', 'Tottenham Hotspur FC']],
  ['west-ham-united', 'West Ham United', 'Premier League', 'Inglaterra', ['West Ham', 'West Ham United FC']],
  ['wolverhampton-wanderers', 'Wolverhampton Wanderers', 'Premier League', 'Inglaterra', ['Wolves', 'Wolverhampton']],

  // La Liga
  ['athletic-club', 'Athletic Club', 'La Liga', 'España', ['Athletic Bilbao']],
  ['atletico-madrid', 'Atlético Madrid', 'La Liga', 'España', ['Atletico Madrid', 'Atlético de Madrid'], { footballDataId: 78, espnTeamId: 1068, logoUrl: espnLogo('soccer', 1068) }],
  ['osasuna', 'Osasuna', 'La Liga', 'España', ['CA Osasuna']],
  ['celta-vigo', 'Celta Vigo', 'La Liga', 'España', ['Celta', 'RC Celta', 'Celta de Vigo']],
  ['deportivo-alaves', 'Deportivo Alavés', 'La Liga', 'España', ['Alaves', 'Alavés']],
  ['elche', 'Elche', 'La Liga', 'España', ['Elche CF']],
  ['barcelona', 'Barcelona', 'La Liga', 'España', ['FC Barcelona', 'Barça', 'Barca'], { footballDataId: 81, espnTeamId: 83, logoUrl: espnLogo('soccer', 83) }],
  ['getafe', 'Getafe', 'La Liga', 'España', ['Getafe CF']],
  ['girona', 'Girona', 'La Liga', 'España', ['Girona FC']],
  ['levante', 'Levante', 'La Liga', 'España', ['Levante UD']],
  ['mallorca', 'Mallorca', 'La Liga', 'España', ['RCD Mallorca']],
  ['rayo-vallecano', 'Rayo Vallecano', 'La Liga', 'España', ['Rayo Vallecano de Madrid', 'Rayo', 'RAY'], { competitions: ['uefa-conference-league'], footballDataId: 87, espnTeamId: 101, logoUrl: espnLogo('soccer', 101) }],
  ['real-betis', 'Real Betis', 'La Liga', 'España', ['Betis', 'Real Betis Balompié', 'Real Betis Balompie']],
  ['real-madrid', 'Real Madrid', 'La Liga', 'España', ['Real Madrid CF'], { footballDataId: 86, espnTeamId: 86, logoUrl: espnLogo('soccer', 86) }],
  ['real-oviedo', 'Real Oviedo', 'La Liga', 'España', ['Oviedo']],
  ['real-sociedad', 'Real Sociedad', 'La Liga', 'España', ['La Real']],
  ['sevilla', 'Sevilla', 'La Liga', 'España', ['Sevilla FC']],
  ['valencia', 'Valencia', 'La Liga', 'España', ['Valencia CF']],
  ['villarreal', 'Villarreal', 'La Liga', 'España', ['Villarreal CF']],
  ['espanyol', 'Espanyol', 'La Liga', 'España', ['RCD Espanyol']],

  // Serie A
  ['atalanta', 'Atalanta', 'Serie A', 'Italia', ['Atalanta BC']],
  ['bologna', 'Bologna', 'Serie A', 'Italia', ['Bologna FC']],
  ['cagliari', 'Cagliari', 'Serie A', 'Italia', ['Cagliari Calcio']],
  ['como', 'Como', 'Serie A', 'Italia', ['Como 1907']],
  ['cremonese', 'Cremonese', 'Serie A', 'Italia', ['US Cremonese']],
  ['fiorentina', 'Fiorentina', 'Serie A', 'Italia', ['ACF Fiorentina']],
  ['genoa', 'Genoa', 'Serie A', 'Italia', ['Genoa CFC']],
  ['hellas-verona', 'Hellas Verona', 'Serie A', 'Italia', ['Verona']],
  ['inter-milan', 'Inter Milan', 'Serie A', 'Italia', ['Inter', 'Internazionale', 'FC Internazionale Milano']],
  ['juventus', 'Juventus', 'Serie A', 'Italia', ['Juventus FC', 'Juve'], { footballDataId: 109, espnTeamId: 111, logoUrl: espnLogo('soccer', 111) }],
  ['lazio', 'Lazio', 'Serie A', 'Italia', ['SS Lazio']],
  ['lecce', 'Lecce', 'Serie A', 'Italia', ['US Lecce']],
  ['ac-milan', 'AC Milan', 'Serie A', 'Italia', ['Milan', 'AC Milan'], { footballDataId: 98, espnTeamId: 103, logoUrl: espnLogo('soccer', 103) }],
  ['napoli', 'Napoli', 'Serie A', 'Italia', ['SSC Napoli']],
  ['parma', 'Parma', 'Serie A', 'Italia', ['Parma Calcio']],
  ['pisa', 'Pisa', 'Serie A', 'Italia', ['Pisa SC']],
  ['roma', 'Roma', 'Serie A', 'Italia', ['AS Roma']],
  ['sassuolo', 'Sassuolo', 'Serie A', 'Italia', ['US Sassuolo']],
  ['torino', 'Torino', 'Serie A', 'Italia', ['Torino FC']],
  ['udinese', 'Udinese', 'Serie A', 'Italia', ['Udinese Calcio']],

  // Bundesliga
  ['augsburg', 'Augsburg', 'Bundesliga', 'Alemania', ['FC Augsburg']],
  ['bayer-leverkusen', 'Bayer Leverkusen', 'Bundesliga', 'Alemania', ['Leverkusen', 'Bayer 04 Leverkusen'], { footballDataId: 3, espnTeamId: 131, logoUrl: espnLogo('soccer', 131) }],
  ['bayern-munich', 'Bayern Munich', 'Bundesliga', 'Alemania', ['Bayern München', 'FC Bayern München', 'Bayern'], { footballDataId: 5, espnTeamId: 132, logoUrl: espnLogo('soccer', 132) }],
  ['borussia-dortmund', 'Borussia Dortmund', 'Bundesliga', 'Alemania', ['Dortmund', 'BVB'], { footballDataId: 4, espnTeamId: 124, logoUrl: espnLogo('soccer', 124) }],
  ['borussia-monchengladbach', 'Borussia Mönchengladbach', 'Bundesliga', 'Alemania', ['Borussia Monchengladbach', 'Gladbach']],
  ['eintracht-frankfurt', 'Eintracht Frankfurt', 'Bundesliga', 'Alemania', ['Frankfurt']],
  ['freiburg', 'Freiburg', 'Bundesliga', 'Alemania', ['SC Freiburg', 'Sport-Club Freiburg', 'Freiburg FC', 'SCF'], { competitions: ['uefa-europa-league'], footballDataId: 17, espnTeamId: 126, logoUrl: espnLogo('soccer', 126) }],
  ['hamburg', 'Hamburg', 'Bundesliga', 'Alemania', ['Hamburger SV', 'HSV']],
  ['heidenheim', 'Heidenheim', 'Bundesliga', 'Alemania', ['1. FC Heidenheim', 'FC Heidenheim']],
  ['hoffenheim', 'Hoffenheim', 'Bundesliga', 'Alemania', ['TSG Hoffenheim']],
  ['koln', 'Köln', 'Bundesliga', 'Alemania', ['Koln', 'FC Köln', '1. FC Koln', '1. FC Köln', 'FC Cologne']],
  ['mainz', 'Mainz', 'Bundesliga', 'Alemania', ['Mainz 05', '1. FSV Mainz 05']],
  ['rb-leipzig', 'RB Leipzig', 'Bundesliga', 'Alemania', ['Leipzig', 'RasenBallsport Leipzig']],
  ['st-pauli', 'St. Pauli', 'Bundesliga', 'Alemania', ['FC St. Pauli', 'St Pauli']],
  ['stuttgart', 'Stuttgart', 'Bundesliga', 'Alemania', ['VfB Stuttgart']],
  ['union-berlin', 'Union Berlin', 'Bundesliga', 'Alemania', ['1. FC Union Berlin']],
  ['werder-bremen', 'Werder Bremen', 'Bundesliga', 'Alemania', ['SV Werder Bremen', 'Bremen']],
  ['wolfsburg', 'Wolfsburg', 'Bundesliga', 'Alemania', ['VfL Wolfsburg']],

  // Liga MX
  ['america', 'América', 'Liga MX', 'México', ['America', 'Club América', 'Club America'], { espnTeamId: 227 }],
  ['atlas', 'Atlas', 'Liga MX', 'México', ['Atlas FC'], { espnTeamId: 216 }],
  ['atletico-san-luis', 'Atlético San Luis', 'Liga MX', 'México', ['Atletico San Luis', 'Atlético de San Luis'], { espnTeamId: 15720 }],
  ['cruz-azul', 'Cruz Azul', 'Liga MX', 'México', ['Cruz Azul FC', 'CF Cruz Azul'], { espnTeamId: 218 }],
  ['guadalajara', 'Guadalajara', 'Liga MX', 'México', ['Chivas', 'Chivas Guadalajara', 'CD Guadalajara'], { espnTeamId: 219 }],
  ['juarez', 'Juárez', 'Liga MX', 'México', ['Juarez', 'FC Juárez', 'FC Juarez'], { espnTeamId: 17851 }],
  ['leon', 'León', 'Liga MX', 'México', ['Leon', 'Club León', 'Club Leon'], { espnTeamId: 228 }],
  ['mazatlan', 'Mazatlán', 'Liga MX', 'México', ['Mazatlan', 'Mazatlán FC', 'Mazatlan FC'], { espnTeamId: 20702 }],
  ['monterrey', 'Monterrey', 'Liga MX', 'México', ['Rayados', 'CF Monterrey'], { espnTeamId: 220 }],
  ['necaxa', 'Necaxa', 'Liga MX', 'México', ['Club Necaxa'], { espnTeamId: 229 }],
  ['pachuca', 'Pachuca', 'Liga MX', 'México', ['CF Pachuca'], { espnTeamId: 234 }],
  ['puebla', 'Puebla', 'Liga MX', 'México', ['Club Puebla'], { espnTeamId: 231 }],
  ['pumas-unam', 'Pumas UNAM', 'Liga MX', 'México', ['Pumas', 'UNAM'], { espnTeamId: 233 }],
  ['queretaro', 'Querétaro', 'Liga MX', 'México', ['Queretaro', 'Querétaro FC', 'Queretaro FC'], { espnTeamId: 222 }],
  ['santos-laguna', 'Santos Laguna', 'Liga MX', 'México', ['Santos'], { espnTeamId: 225 }],
  ['tigres-uanl', 'Tigres UANL', 'Liga MX', 'México', ['Tigres', 'UANL'], { espnTeamId: 232 }],
  ['tijuana', 'Tijuana', 'Liga MX', 'México', ['Club Tijuana', 'Xolos'], { espnTeamId: 10125 }],
  ['toluca', 'Toluca', 'Liga MX', 'México', ['Deportivo Toluca', 'Deportivo Toluca FC'], { espnTeamId: 223 }],

  // MLS
  ['atlanta-united-fc', 'Atlanta United FC', 'MLS', 'Estados Unidos', ['Atlanta United', 'ATL UTD']],
  ['austin-fc', 'Austin FC', 'MLS', 'Estados Unidos', ['Austin']],
  ['cf-montreal', 'CF Montréal', 'MLS', 'Canadá', ['CF Montreal', 'Montréal', 'Montreal', 'Montreal Impact']],
  ['charlotte-fc', 'Charlotte FC', 'MLS', 'Estados Unidos', ['Charlotte']],
  ['chicago-fire-fc', 'Chicago Fire FC', 'MLS', 'Estados Unidos', ['Chicago Fire', 'Fire']],
  ['fc-cincinnati', 'FC Cincinnati', 'MLS', 'Estados Unidos', ['Cincinnati']],
  ['colorado-rapids', 'Colorado Rapids', 'MLS', 'Estados Unidos', ['Rapids']],
  ['columbus-crew', 'Columbus Crew', 'MLS', 'Estados Unidos', ['Crew']],
  ['dc-united', 'D.C. United', 'MLS', 'Estados Unidos', ['DC United', 'D C United', 'Washington DC United']],
  ['fc-dallas', 'FC Dallas', 'MLS', 'Estados Unidos', ['Dallas']],
  ['houston-dynamo-fc', 'Houston Dynamo FC', 'MLS', 'Estados Unidos', ['Houston Dynamo', 'Dynamo']],
  ['inter-miami-cf', 'Inter Miami CF', 'MLS', 'Estados Unidos', ['Inter Miami', 'Miami']],
  ['sporting-kansas-city', 'Sporting Kansas City', 'MLS', 'Estados Unidos', ['Sporting KC', 'Kansas City', 'SKC']],
  ['la-galaxy', 'LA Galaxy', 'MLS', 'Estados Unidos', ['Los Angeles Galaxy', 'Galaxy']],
  ['los-angeles-fc', 'Los Angeles FC', 'MLS', 'Estados Unidos', ['Los Angeles Football Club', 'LAFC', 'LA FC']],
  ['minnesota-united-fc', 'Minnesota United FC', 'MLS', 'Estados Unidos', ['Minnesota United', 'Minnesota']],
  ['nashville-sc', 'Nashville SC', 'MLS', 'Estados Unidos', ['Nashville']],
  ['new-england-revolution', 'New England Revolution', 'MLS', 'Estados Unidos', ['New England', 'Revolution']],
  ['new-york-city-fc', 'New York City FC', 'MLS', 'Estados Unidos', ['NYCFC', 'NYC FC']],
  ['new-york-red-bulls', 'New York Red Bulls', 'MLS', 'Estados Unidos', ['Red Bull New York', 'NY Red Bulls', 'Red Bulls']],
  ['orlando-city-sc', 'Orlando City SC', 'MLS', 'Estados Unidos', ['Orlando City', 'Orlando']],
  ['philadelphia-union', 'Philadelphia Union', 'MLS', 'Estados Unidos', ['Union']],
  ['portland-timbers', 'Portland Timbers', 'MLS', 'Estados Unidos', ['Timbers']],
  ['real-salt-lake', 'Real Salt Lake', 'MLS', 'Estados Unidos', ['RSL']],
  ['san-diego-fc', 'San Diego FC', 'MLS', 'Estados Unidos', ['San Diego']],
  ['san-jose-earthquakes', 'San Jose Earthquakes', 'MLS', 'Estados Unidos', ['San José Earthquakes', 'San Jose', 'Earthquakes']],
  ['seattle-sounders-fc', 'Seattle Sounders FC', 'MLS', 'Estados Unidos', ['Seattle Sounders', 'Sounders']],
  ['st-louis-city-sc', 'St. Louis CITY SC', 'MLS', 'Estados Unidos', ['St Louis CITY SC', 'St. Louis City', 'St Louis City', 'STL City']],
  ['toronto-fc', 'Toronto FC', 'MLS', 'Canadá', ['Toronto']],
  ['vancouver-whitecaps-fc', 'Vancouver Whitecaps FC', 'MLS', 'Canadá', ['Vancouver Whitecaps', 'Whitecaps']],

  // Extra teams used by imported continental markets.
  ['psg', 'PSG', 'Ligue 1', 'Francia', ['Paris Saint-Germain', 'Paris Saint Germain', 'Paris SG'], { competitions: ['uefa-cl'], footballDataId: 524, espnTeamId: 160, logoUrl: espnLogo('soccer', 160) }],
].map(makeSoccerTeam);

const NBA_TEAMS = [
  ['atlanta-hawks', 'Atlanta Hawks', 1, ['Hawks']],
  ['boston-celtics', 'Boston Celtics', 2, ['Celtics']],
  ['brooklyn-nets', 'Brooklyn Nets', 17, ['Nets']],
  ['charlotte-hornets', 'Charlotte Hornets', 30, ['Hornets']],
  ['chicago-bulls', 'Chicago Bulls', 4, ['Bulls']],
  ['cleveland-cavaliers', 'Cleveland Cavaliers', 5, ['Cavaliers', 'Cavs']],
  ['dallas-mavericks', 'Dallas Mavericks', 6, ['Mavericks', 'Mavs']],
  ['denver-nuggets', 'Denver Nuggets', 7, ['Nuggets']],
  ['detroit-pistons', 'Detroit Pistons', 8, ['Pistons']],
  ['golden-state-warriors', 'Golden State Warriors', 9, ['Warriors']],
  ['houston-rockets', 'Houston Rockets', 10, ['Rockets']],
  ['indiana-pacers', 'Indiana Pacers', 11, ['Pacers']],
  ['los-angeles-clippers', 'LA Clippers', 12, ['Los Angeles Clippers', 'Clippers']],
  ['los-angeles-lakers', 'Los Angeles Lakers', 13, ['Lakers']],
  ['memphis-grizzlies', 'Memphis Grizzlies', 29, ['Grizzlies']],
  ['miami-heat', 'Miami Heat', 14, ['Heat']],
  ['milwaukee-bucks', 'Milwaukee Bucks', 15, ['Bucks']],
  ['minnesota-timberwolves', 'Minnesota Timberwolves', 16, ['Timberwolves', 'Wolves']],
  ['new-orleans-pelicans', 'New Orleans Pelicans', 3, ['Pelicans']],
  ['new-york-knicks', 'New York Knicks', 18, ['Knicks']],
  ['oklahoma-city-thunder', 'Oklahoma City Thunder', 25, ['Thunder', 'OKC Thunder']],
  ['orlando-magic', 'Orlando Magic', 19, ['Magic']],
  ['philadelphia-76ers', 'Philadelphia 76ers', 20, ['76ers', 'Sixers']],
  ['phoenix-suns', 'Phoenix Suns', 21, ['Suns']],
  ['portland-trail-blazers', 'Portland Trail Blazers', 22, ['Trail Blazers', 'Blazers']],
  ['sacramento-kings', 'Sacramento Kings', 23, ['Kings']],
  ['san-antonio-spurs', 'San Antonio Spurs', 24, ['Spurs']],
  ['toronto-raptors', 'Toronto Raptors', 28, ['Raptors']],
  ['utah-jazz', 'Utah Jazz', 26, ['Jazz']],
  ['washington-wizards', 'Washington Wizards', 27, ['Wizards']],
].map(([slug, name, espnTeamId, aliases]) => ({
  slug,
  name,
  sport: 'basketball',
  league: 'NBA',
  country: 'Estados Unidos',
  aliases,
  espnTeamId,
  espnLeaguePath: 'basketball/nba',
  espnLogoKind: 'nba',
  logoUrl: espnLogo('nba', espnTeamId),
}));

const MLB_TEAMS = [
  ['arizona-diamondbacks', 'Arizona Diamondbacks', 29, ['Diamondbacks', 'D-backs']],
  ['atlanta-braves', 'Atlanta Braves', 15, ['Braves']],
  ['baltimore-orioles', 'Baltimore Orioles', 1, ['Orioles']],
  ['boston-red-sox', 'Boston Red Sox', 2, ['Red Sox']],
  ['chicago-cubs', 'Chicago Cubs', 16, ['Cubs']],
  ['chicago-white-sox', 'Chicago White Sox', 4, ['White Sox']],
  ['cincinnati-reds', 'Cincinnati Reds', 17, ['Reds']],
  ['cleveland-guardians', 'Cleveland Guardians', 5, ['Guardians']],
  ['colorado-rockies', 'Colorado Rockies', 27, ['Rockies']],
  ['detroit-tigers', 'Detroit Tigers', 6, ['Tigers']],
  ['houston-astros', 'Houston Astros', 18, ['Astros']],
  ['kansas-city-royals', 'Kansas City Royals', 7, ['Royals']],
  ['los-angeles-angels', 'Los Angeles Angels', 3, ['Angels']],
  ['los-angeles-dodgers', 'Los Angeles Dodgers', 19, ['Dodgers', 'LA Dodgers']],
  ['miami-marlins', 'Miami Marlins', 28, ['Marlins']],
  ['milwaukee-brewers', 'Milwaukee Brewers', 8, ['Brewers']],
  ['minnesota-twins', 'Minnesota Twins', 9, ['Twins']],
  ['new-york-mets', 'New York Mets', 21, ['Mets']],
  ['new-york-yankees', 'New York Yankees', 10, ['Yankees']],
  ['philadelphia-phillies', 'Philadelphia Phillies', 22, ['Phillies']],
  ['pittsburgh-pirates', 'Pittsburgh Pirates', 23, ['Pirates']],
  ['san-diego-padres', 'San Diego Padres', 25, ['Padres']],
  ['san-francisco-giants', 'San Francisco Giants', 26, ['Giants']],
  ['seattle-mariners', 'Seattle Mariners', 12, ['Mariners']],
  ['st-louis-cardinals', 'St. Louis Cardinals', 24, ['Cardinals', 'Saint Louis Cardinals']],
  ['tampa-bay-rays', 'Tampa Bay Rays', 30, ['Rays']],
  ['texas-rangers', 'Texas Rangers', 13, ['Rangers']],
  ['toronto-blue-jays', 'Toronto Blue Jays', 14, ['Blue Jays']],
  ['washington-nationals', 'Washington Nationals', 20, ['Nationals']],
].map(([slug, name, espnTeamId, aliases]) => ({
  slug,
  name,
  sport: 'baseball',
  league: 'MLB',
  country: 'Estados Unidos',
  aliases,
  espnTeamId,
  espnLeaguePath: 'baseball/mlb',
  espnLogoKind: 'mlb',
  logoUrl: espnLogo('mlb', espnTeamId),
}));

function makeMexicanBaseballTeam([slug, name, league, aliases = [], extra = {}]) {
  return {
    slug,
    name,
    sport: 'baseball',
    league,
    country: 'México',
    aliases,
    logoUrl: extra.logoUrl || LMB_LOGOS_BY_SLUG[slug] || LMP_LOGOS_BY_SLUG[slug] || null,
    ...extra,
  };
}

const LMB_TEAMS = [
  ['acereros-de-monclova', 'Acereros de Monclova', 'LMB', ['Acereros']],
  ['algodoneros-union-laguna', 'Algodoneros Unión Laguna', 'LMB', ['Algodoneros Union Laguna', 'Algodoneros de Unión Laguna', 'Algodoneros de Union Laguna']],
  ['bravos-de-leon', 'Bravos de León', 'LMB', ['Bravos de Leon']],
  ['caliente-de-durango', 'Caliente de Durango', 'LMB', ['Caliente Durango']],
  ['charros-de-jalisco-lmb', 'Charros de Jalisco', 'LMB', ['Charros LMB']],
  ['conspiradores-de-queretaro', 'Conspiradores de Querétaro', 'LMB', ['Conspiradores de Queretaro']],
  ['diablos-rojos-del-mexico', 'Diablos Rojos del México', 'LMB', ['Diablos Rojos', 'Diablos Rojos del Mexico']],
  ['dorados-de-chihuahua', 'Dorados de Chihuahua', 'LMB', ['Dorados']],
  ['el-aguila-de-veracruz', 'El Águila de Veracruz', 'LMB', ['El Aguila de Veracruz', 'Águila de Veracruz', 'Aguila de Veracruz']],
  ['guerreros-de-oaxaca', 'Guerreros de Oaxaca', 'LMB', ['Guerreros']],
  ['leones-de-yucatan', 'Leones de Yucatán', 'LMB', ['Leones de Yucatan']],
  ['olmecas-de-tabasco', 'Olmecas de Tabasco', 'LMB', ['Olmecas']],
  ['pericos-de-puebla', 'Pericos de Puebla', 'LMB', ['Pericos']],
  ['piratas-de-campeche', 'Piratas de Campeche', 'LMB', ['Piratas']],
  ['rieleros-de-aguascalientes', 'Rieleros de Aguascalientes', 'LMB', ['Rieleros']],
  ['saraperos-de-saltillo', 'Saraperos de Saltillo', 'LMB', ['Saraperos']],
  ['sultanes-de-monterrey-lmb', 'Sultanes de Monterrey', 'LMB', ['Sultanes LMB']],
  ['tecolotes-de-los-dos-laredos', 'Tecolotes de los Dos Laredos', 'LMB', ['Tecolotes Dos Laredos', 'Tecos']],
  ['tigres-de-quintana-roo', 'Tigres de Quintana Roo', 'LMB', ['Tigres QR']],
  ['toros-de-tijuana', 'Toros de Tijuana', 'LMB', ['Toros']],
].map(makeMexicanBaseballTeam);

const LMP_TEAMS = [
  ['aguilas-de-mexicali', 'Águilas de Mexicali', 'LMP', ['Aguilas de Mexicali', 'Águilas']],
  ['algodoneros-de-guasave', 'Algodoneros de Guasave', 'LMP', ['Algodoneros Guasave']],
  ['caneros-de-los-mochis', 'Cañeros de Los Mochis', 'LMP', ['Caneros de Los Mochis', 'Cañeros']],
  ['charros-de-jalisco-lmp', 'Charros de Jalisco', 'LMP', ['Charros LMP']],
  ['jaguares-de-nayarit', 'Jaguares de Nayarit', 'LMP', ['Jaguares']],
  ['mayos-de-navojoa', 'Mayos de Navojoa', 'LMP', ['Mayos']],
  ['naranjeros-de-hermosillo', 'Naranjeros de Hermosillo', 'LMP', ['Naranjeros']],
  ['tomateros-de-culiacan', 'Tomateros de Culiacán', 'LMP', ['Tomateros de Culiacan', 'Tomateros']],
  ['venados-de-mazatlan', 'Venados de Mazatlán', 'LMP', ['Venados de Mazatlan', 'Venados']],
  ['yaquis-de-ciudad-obregon', 'Yaquis de Ciudad Obregón', 'LMP', ['Yaquis de Obregón', 'Yaquis de Obregon', 'Yaquis']],
].map(makeMexicanBaseballTeam);

const NFL_TEAMS = [
  ['arizona-cardinals', 'Arizona Cardinals', 22, ['Cardinals']],
  ['atlanta-falcons', 'Atlanta Falcons', 1, ['Falcons']],
  ['baltimore-ravens', 'Baltimore Ravens', 33, ['Ravens']],
  ['buffalo-bills', 'Buffalo Bills', 2, ['Bills']],
  ['carolina-panthers', 'Carolina Panthers', 29, ['Panthers']],
  ['chicago-bears', 'Chicago Bears', 3, ['Bears']],
  ['cincinnati-bengals', 'Cincinnati Bengals', 4, ['Bengals']],
  ['cleveland-browns', 'Cleveland Browns', 5, ['Browns']],
  ['dallas-cowboys', 'Dallas Cowboys', 6, ['Cowboys']],
  ['denver-broncos', 'Denver Broncos', 7, ['Broncos']],
  ['detroit-lions', 'Detroit Lions', 8, ['Lions']],
  ['green-bay-packers', 'Green Bay Packers', 9, ['Packers']],
  ['houston-texans', 'Houston Texans', 34, ['Texans']],
  ['indianapolis-colts', 'Indianapolis Colts', 11, ['Colts']],
  ['jacksonville-jaguars', 'Jacksonville Jaguars', 30, ['Jaguars']],
  ['kansas-city-chiefs', 'Kansas City Chiefs', 12, ['Chiefs']],
  ['las-vegas-raiders', 'Las Vegas Raiders', 13, ['Raiders']],
  ['los-angeles-chargers', 'Los Angeles Chargers', 24, ['Chargers']],
  ['los-angeles-rams', 'Los Angeles Rams', 14, ['Rams']],
  ['miami-dolphins', 'Miami Dolphins', 15, ['Dolphins']],
  ['minnesota-vikings', 'Minnesota Vikings', 16, ['Vikings']],
  ['new-england-patriots', 'New England Patriots', 17, ['Patriots']],
  ['new-orleans-saints', 'New Orleans Saints', 18, ['Saints']],
  ['new-york-giants', 'New York Giants', 19, ['Giants']],
  ['new-york-jets', 'New York Jets', 20, ['Jets']],
  ['philadelphia-eagles', 'Philadelphia Eagles', 21, ['Eagles']],
  ['pittsburgh-steelers', 'Pittsburgh Steelers', 23, ['Steelers']],
  ['san-francisco-49ers', 'San Francisco 49ers', 25, ['49ers', 'Niners']],
  ['seattle-seahawks', 'Seattle Seahawks', 26, ['Seahawks']],
  ['tampa-bay-buccaneers', 'Tampa Bay Buccaneers', 27, ['Buccaneers', 'Bucs']],
  ['tennessee-titans', 'Tennessee Titans', 10, ['Titans']],
  ['washington-commanders', 'Washington Commanders', 28, ['Commanders']],
].map(([slug, name, espnTeamId, aliases]) => ({
  slug,
  name,
  sport: 'nfl',
  league: 'NFL',
  country: 'Estados Unidos',
  aliases,
  espnTeamId,
  espnLeaguePath: 'football/nfl',
  espnLogoKind: 'nfl',
  logoUrl: espnLogo('nfl', espnTeamId),
}));

function mx(subdivisionName, city) {
  return { country: 'MX', subdivisionName, city };
}

function us(subdivisionName, city) {
  return { country: 'US', subdivisionName, city };
}

function ca(city) {
  return { country: 'CA', city };
}

const TEAM_HOME_LOCATIONS = {
  // Liga MX
  america: mx('Ciudad de Mexico', 'Ciudad de Mexico'),
  atlas: mx('Jalisco', 'Guadalajara'),
  'atletico-san-luis': mx('San Luis Potosi', 'San Luis Potosi'),
  'cruz-azul': mx('Ciudad de Mexico', 'Ciudad de Mexico'),
  guadalajara: mx('Jalisco', 'Guadalajara'),
  juarez: mx('Chihuahua', 'Ciudad Juarez'),
  leon: mx('Guanajuato', 'Leon'),
  mazatlan: mx('Sinaloa', 'Mazatlan'),
  monterrey: mx('Nuevo Leon', 'Monterrey'),
  necaxa: mx('Aguascalientes', 'Aguascalientes'),
  pachuca: mx('Hidalgo', 'Pachuca'),
  puebla: mx('Puebla', 'Puebla'),
  'pumas-unam': mx('Ciudad de Mexico', 'Ciudad de Mexico'),
  queretaro: mx('Queretaro', 'Queretaro'),
  'santos-laguna': mx('Coahuila', 'Torreon'),
  'tigres-uanl': mx('Nuevo Leon', 'San Nicolas de los Garza'),
  tijuana: mx('Baja California', 'Tijuana'),
  toluca: mx('Estado de Mexico', 'Toluca'),

  // MLS
  'atlanta-united-fc': us('Georgia', 'Atlanta'),
  'austin-fc': us('Texas', 'Austin'),
  'cf-montreal': ca('Montreal'),
  'charlotte-fc': us('North Carolina', 'Charlotte'),
  'chicago-fire-fc': us('Illinois', 'Chicago'),
  'fc-cincinnati': us('Ohio', 'Cincinnati'),
  'colorado-rapids': us('Colorado', 'Commerce City'),
  'columbus-crew': us('Ohio', 'Columbus'),
  'dc-united': us('District of Columbia', 'Washington'),
  'fc-dallas': us('Texas', 'Frisco'),
  'houston-dynamo-fc': us('Texas', 'Houston'),
  'inter-miami-cf': us('Florida', 'Fort Lauderdale'),
  'sporting-kansas-city': us('Kansas', 'Kansas City'),
  'la-galaxy': us('California', 'Los Angeles'),
  'los-angeles-fc': us('California', 'Los Angeles'),
  'minnesota-united-fc': us('Minnesota', 'Saint Paul'),
  'nashville-sc': us('Tennessee', 'Nashville'),
  'new-england-revolution': us('Massachusetts', 'Foxborough'),
  'new-york-city-fc': us('New York', 'New York'),
  'new-york-red-bulls': us('New Jersey', 'Harrison'),
  'orlando-city-sc': us('Florida', 'Orlando'),
  'philadelphia-union': us('Pennsylvania', 'Chester'),
  'portland-timbers': us('Oregon', 'Portland'),
  'real-salt-lake': us('Utah', 'Sandy'),
  'san-diego-fc': us('California', 'San Diego'),
  'san-jose-earthquakes': us('California', 'San Jose'),
  'seattle-sounders-fc': us('Washington', 'Seattle'),
  'st-louis-city-sc': us('Missouri', 'St. Louis'),
  'toronto-fc': ca('Toronto'),
  'vancouver-whitecaps-fc': ca('Vancouver'),

  // NBA
  'atlanta-hawks': us('Georgia', 'Atlanta'),
  'boston-celtics': us('Massachusetts', 'Boston'),
  'brooklyn-nets': us('New York', 'Brooklyn'),
  'charlotte-hornets': us('North Carolina', 'Charlotte'),
  'chicago-bulls': us('Illinois', 'Chicago'),
  'cleveland-cavaliers': us('Ohio', 'Cleveland'),
  'dallas-mavericks': us('Texas', 'Dallas'),
  'denver-nuggets': us('Colorado', 'Denver'),
  'detroit-pistons': us('Michigan', 'Detroit'),
  'golden-state-warriors': us('California', 'San Francisco'),
  'houston-rockets': us('Texas', 'Houston'),
  'indiana-pacers': us('Indiana', 'Indianapolis'),
  'los-angeles-clippers': us('California', 'Los Angeles'),
  'los-angeles-lakers': us('California', 'Los Angeles'),
  'memphis-grizzlies': us('Tennessee', 'Memphis'),
  'miami-heat': us('Florida', 'Miami'),
  'milwaukee-bucks': us('Wisconsin', 'Milwaukee'),
  'minnesota-timberwolves': us('Minnesota', 'Minneapolis'),
  'new-orleans-pelicans': us('Louisiana', 'New Orleans'),
  'new-york-knicks': us('New York', 'New York'),
  'oklahoma-city-thunder': us('Oklahoma', 'Oklahoma City'),
  'orlando-magic': us('Florida', 'Orlando'),
  'philadelphia-76ers': us('Pennsylvania', 'Philadelphia'),
  'phoenix-suns': us('Arizona', 'Phoenix'),
  'portland-trail-blazers': us('Oregon', 'Portland'),
  'sacramento-kings': us('California', 'Sacramento'),
  'san-antonio-spurs': us('Texas', 'San Antonio'),
  'toronto-raptors': ca('Toronto'),
  'utah-jazz': us('Utah', 'Salt Lake City'),
  'washington-wizards': us('District of Columbia', 'Washington'),

  // MLB
  'arizona-diamondbacks': us('Arizona', 'Phoenix'),
  'atlanta-braves': us('Georgia', 'Atlanta'),
  'baltimore-orioles': us('Maryland', 'Baltimore'),
  'boston-red-sox': us('Massachusetts', 'Boston'),
  'chicago-cubs': us('Illinois', 'Chicago'),
  'chicago-white-sox': us('Illinois', 'Chicago'),
  'cincinnati-reds': us('Ohio', 'Cincinnati'),
  'cleveland-guardians': us('Ohio', 'Cleveland'),
  'colorado-rockies': us('Colorado', 'Denver'),
  'detroit-tigers': us('Michigan', 'Detroit'),
  'houston-astros': us('Texas', 'Houston'),
  'kansas-city-royals': us('Missouri', 'Kansas City'),
  'los-angeles-angels': us('California', 'Anaheim'),
  'los-angeles-dodgers': us('California', 'Los Angeles'),
  'miami-marlins': us('Florida', 'Miami'),
  'milwaukee-brewers': us('Wisconsin', 'Milwaukee'),
  'minnesota-twins': us('Minnesota', 'Minneapolis'),
  'new-york-mets': us('New York', 'New York'),
  'new-york-yankees': us('New York', 'New York'),
  'philadelphia-phillies': us('Pennsylvania', 'Philadelphia'),
  'pittsburgh-pirates': us('Pennsylvania', 'Pittsburgh'),
  'san-diego-padres': us('California', 'San Diego'),
  'san-francisco-giants': us('California', 'San Francisco'),
  'seattle-mariners': us('Washington', 'Seattle'),
  'st-louis-cardinals': us('Missouri', 'St. Louis'),
  'tampa-bay-rays': us('Florida', 'St. Petersburg'),
  'texas-rangers': us('Texas', 'Arlington'),
  'toronto-blue-jays': ca('Toronto'),
  'washington-nationals': us('District of Columbia', 'Washington'),

  // Mexican baseball
  'acereros-de-monclova': mx('Coahuila', 'Monclova'),
  'algodoneros-union-laguna': mx('Durango', 'Gomez Palacio'),
  'bravos-de-leon': mx('Guanajuato', 'Leon'),
  'caliente-de-durango': mx('Durango', 'Durango'),
  'charros-de-jalisco-lmb': mx('Jalisco', 'Zapopan'),
  'conspiradores-de-queretaro': mx('Queretaro', 'Queretaro'),
  'diablos-rojos-del-mexico': mx('Ciudad de Mexico', 'Ciudad de Mexico'),
  'dorados-de-chihuahua': mx('Chihuahua', 'Chihuahua'),
  'el-aguila-de-veracruz': mx('Veracruz', 'Veracruz'),
  'guerreros-de-oaxaca': mx('Oaxaca', 'Oaxaca'),
  'leones-de-yucatan': mx('Yucatan', 'Merida'),
  'olmecas-de-tabasco': mx('Tabasco', 'Villahermosa'),
  'pericos-de-puebla': mx('Puebla', 'Puebla'),
  'piratas-de-campeche': mx('Campeche', 'Campeche'),
  'rieleros-de-aguascalientes': mx('Aguascalientes', 'Aguascalientes'),
  'saraperos-de-saltillo': mx('Coahuila', 'Saltillo'),
  'sultanes-de-monterrey-lmb': mx('Nuevo Leon', 'Monterrey'),
  'tecolotes-de-los-dos-laredos': mx('Tamaulipas', 'Nuevo Laredo'),
  'tigres-de-quintana-roo': mx('Quintana Roo', 'Cancun'),
  'toros-de-tijuana': mx('Baja California', 'Tijuana'),
  'aguilas-de-mexicali': mx('Baja California', 'Mexicali'),
  'algodoneros-de-guasave': mx('Sinaloa', 'Guasave'),
  'caneros-de-los-mochis': mx('Sinaloa', 'Los Mochis'),
  'charros-de-jalisco-lmp': mx('Jalisco', 'Zapopan'),
  'jaguares-de-nayarit': mx('Nayarit', 'Tepic'),
  'mayos-de-navojoa': mx('Sonora', 'Navojoa'),
  'naranjeros-de-hermosillo': mx('Sonora', 'Hermosillo'),
  'tomateros-de-culiacan': mx('Sinaloa', 'Culiacan'),
  'venados-de-mazatlan': mx('Sinaloa', 'Mazatlan'),
  'yaquis-de-ciudad-obregon': mx('Sonora', 'Ciudad Obregon'),

  // NFL
  'arizona-cardinals': us('Arizona', 'Glendale'),
  'atlanta-falcons': us('Georgia', 'Atlanta'),
  'baltimore-ravens': us('Maryland', 'Baltimore'),
  'buffalo-bills': us('New York', 'Orchard Park'),
  'carolina-panthers': us('North Carolina', 'Charlotte'),
  'chicago-bears': us('Illinois', 'Chicago'),
  'cincinnati-bengals': us('Ohio', 'Cincinnati'),
  'cleveland-browns': us('Ohio', 'Cleveland'),
  'dallas-cowboys': us('Texas', 'Arlington'),
  'denver-broncos': us('Colorado', 'Denver'),
  'detroit-lions': us('Michigan', 'Detroit'),
  'green-bay-packers': us('Wisconsin', 'Green Bay'),
  'houston-texans': us('Texas', 'Houston'),
  'indianapolis-colts': us('Indiana', 'Indianapolis'),
  'jacksonville-jaguars': us('Florida', 'Jacksonville'),
  'kansas-city-chiefs': us('Missouri', 'Kansas City'),
  'las-vegas-raiders': us('Nevada', 'Las Vegas'),
  'los-angeles-chargers': us('California', 'Los Angeles'),
  'los-angeles-rams': us('California', 'Los Angeles'),
  'miami-dolphins': us('Florida', 'Miami'),
  'minnesota-vikings': us('Minnesota', 'Minneapolis'),
  'new-england-patriots': us('Massachusetts', 'Foxborough'),
  'new-orleans-saints': us('Louisiana', 'New Orleans'),
  'new-york-giants': us('New Jersey', 'East Rutherford'),
  'new-york-jets': us('New Jersey', 'East Rutherford'),
  'philadelphia-eagles': us('Pennsylvania', 'Philadelphia'),
  'pittsburgh-steelers': us('Pennsylvania', 'Pittsburgh'),
  'san-francisco-49ers': us('California', 'Santa Clara'),
  'seattle-seahawks': us('Washington', 'Seattle'),
  'tampa-bay-buccaneers': us('Florida', 'Tampa'),
  'tennessee-titans': us('Tennessee', 'Nashville'),
  'washington-commanders': us('District of Columbia', 'Washington'),
};

const LEGACY_PROFILES = [
  ...SOCCER_TEAMS,
  ...NBA_TEAMS,
  ...MLB_TEAMS,
  ...LMB_TEAMS,
  ...LMP_TEAMS,
  ...NFL_TEAMS,
].map(team => ({
  ...team,
  homeLocation: TEAM_HOME_LOCATIONS[team.slug] || null,
}));

function leagueSlug(value) {
  return String(value || '').split('/').pop();
}

const CUP_KEYS = new Map(ESPN_SOCCER_CUP_ROSTERS.flatMap(cup => [
  [normalizeKey(cup.slug), cup.slug],
  [normalizeKey(leagueSlug(cup.path)), cup.slug],
  [normalizeKey(cup.name), cup.slug],
]));

const CUP_MEMBERSHIPS = new Map();
for (const cup of ESPN_SOCCER_CUP_ROSTERS) {
  for (const id of cup.teamIds) {
    const competitions = CUP_MEMBERSHIPS.get(id) || [];
    CUP_MEMBERSHIPS.set(id, [...competitions, cup.slug]);
  }
}

function catalogTeams() {
  const profiles = new Map();
  const groups = [...ESPN_LEAGUE_TEAMS, ...ESPN_SOCCER_CUP_ROSTERS.map(cup => ({
    ...cup,
    sport: 'soccer',
    league: cup.name,
  }))];
  for (const group of groups) {
    for (const [id, name, logo, ...aliases] of group.rows) {
      const key = `${group.sport}:${id}`;
      if (profiles.has(key)) continue;
      profiles.set(key, {
        name,
        sport: group.sport,
        league: group.league,
        country: group.country || null,
        aliases,
        espnTeamId: id,
        espnLeaguePath: group.path,
        espnCatalog: true,
        logoUrl: logo && `https://a.espncdn.com/i/teamlogos/${logo}`,
        competitions: group.sport === 'soccer' ? CUP_MEMBERSHIPS.get(id) || [] : [],
      });
    }
  }
  return profiles;
}

function scoreCatalogMatch(profile, candidate) {
  if (candidate.sport !== profile.sport || !profile.espnLeaguePath) return 0;
  if (profile.sport !== 'soccer' && candidate.espnLeaguePath !== profile.espnLeaguePath) return 0;
  if (candidate.country && profile.country && candidate.country !== profile.country) return 0;
  const names = [profile.name, profile.slug, ...profile.aliases].map(normalizeKey);
  const candidateName = normalizeKey(candidate.name);
  const candidateAliases = candidate.aliases.map(normalizeKey);
  const idMatches = String(profile.espnTeamId) === candidate.espnTeamId;
  const leagueMatches = profile.espnLeaguePath === candidate.espnLeaguePath;
  if (candidateName === names[0]) return 10 + Number(idMatches) + Number(leagueMatches);
  if (names.includes(candidateName)) return 7 + Number(idMatches) + Number(leagueMatches);
  if (candidateAliases.includes(names[0])) return 5 + Number(idMatches) + Number(leagueMatches);
  if (idMatches && (leagueMatches || names.some(name => candidateAliases.includes(name)))) return 4;
  return 0;
}

function mergeCatalogProfiles() {
  const remaining = catalogTeams();
  const catalogPaths = new Set(ESPN_LEAGUE_TEAMS.map(group => group.path));
  const profiles = LEGACY_PROFILES.map(profile => {
    let bestScore = 0;
    let key = null;
    for (const [candidateKey, candidate] of remaining) {
      const score = scoreCatalogMatch(profile, candidate);
      if (score > bestScore) {
        key = candidateKey;
        bestScore = score;
      } else if (score > 0 && score === bestScore) {
        key = null;
      }
    }
    if (!key) return profile.sport === 'soccer'
      ? { ...profile, competitions: [], catalogArchived: catalogPaths.has(profile.espnLeaguePath) }
      : profile;
    const candidate = remaining.get(key);
    remaining.delete(key);
    return {
      ...profile,
      ...candidate,
      slug: profile.slug,
      name: profile.name,
      country: candidate.country || profile.country,
      logoUrl: candidate.logoUrl || profile.logoUrl,
      aliases: [...new Set([...profile.aliases, candidate.name, ...candidate.aliases])],
    };
  });
  const paths = new Set(profiles.map(team => `${team.sport}:${team.slug}`));
  for (const team of remaining.values()) {
    const baseSlug = slugify(team.name);
    const duplicate = paths.has(`${team.sport}:${baseSlug}`);
    const slug = duplicate ? `${baseSlug}-${team.espnTeamId}` : baseSlug;
    paths.add(`${team.sport}:${slug}`);
    profiles.push({ ...team, slug, homeLocation: null });
  }
  return profiles;
}

export const TEAM_PROFILES = mergeCatalogProfiles();

const LEGACY_PATHS = new Set(LEGACY_PROFILES.map(team => `${team.sport}:${team.slug}`));
const PROFILES_BY_PATH = new Map(TEAM_PROFILES.map(team => [`${team.sport}:${team.slug}`, team]));
const PROFILES_BY_NAME = new Map();
for (const team of TEAM_PROFILES) {
  const names = new Set([team.name, team.slug, ...team.aliases].map(normalizeKey));
  if (['nhl', 'basketball', 'nfl', 'baseball'].includes(team.sport) && team.name.startsWith('New York ')) {
    names.add(normalizeKey(team.name.replace('New York ', 'NY ')));
  }
  for (const name of names) {
    const key = `${team.sport}:${name}`;
    const teams = PROFILES_BY_NAME.get(key) || [];
    teams.push(team);
    PROFILES_BY_NAME.set(key, teams);
  }
}

const SPORT_KEYS = new Map(Object.entries({
  nba: 'basketball',
  mlb: 'baseball', lmb: 'baseball', lmp: 'baseball',
  futbol: 'soccer', 'football soccer': 'soccer',
  football: 'nfl', 'american football': 'nfl', hockey: 'nhl', 'ice hockey': 'nhl',
  'college football': 'ncaaf', 'ncaa football': 'ncaaf',
  'mens college basketball': 'ncaab', 'ncaam': 'ncaab', 'ncaa basketball': 'ncaab',
  'womens college basketball': 'ncaaw', 'ncaa womens basketball': 'ncaaw',
}));
const LEAGUE_SPORTS = {
  football: ['nfl', 'ncaaf'],
  'american football': ['nfl', 'ncaaf'],
  nfl: ['nfl', 'ncaaf'],
  basketball: ['basketball', 'ncaab', 'ncaaw', 'wnba'],
};

export function marketSportToTeamSport(sport, league) {
  const key = normalizeKey(sport);
  const leagueKey = normalizeKey(leagueSlug(league));
  const leagueSport = SPORT_KEYS.get(leagueKey) || leagueKey;
  if (LEAGUE_SPORTS[key]?.includes(leagueSport)) return leagueSport;
  return SPORT_KEYS.get(key) || key || null;
}

export function findTeamProfile(sport, teamSlug) {
  return PROFILES_BY_PATH.get(`${marketSportToTeamSport(sport)}:${slugify(teamSlug)}`) || null;
}

function teamInLeague(team, league) {
  const leagueKey = normalizeKey(leagueSlug(league));
  const key = leagueKey === 'sui' ? 'sui 1' : leagueKey === 'rou1' ? 'rou 1' : leagueKey;
  if (!key) return false;
  const cup = CUP_KEYS.get(key);
  if (cup) return team.competitions?.includes(cup);
  return key === normalizeKey(team.league) || key === normalizeKey(leagueSlug(team.espnLeaguePath));
}

export function findTeamByName(sport, label, league) {
  const sportKey = normalizeKey(sport);
  const profileSport = marketSportToTeamSport(sport, league);
  const name = normalizeKey(label);
  if (!profileSport || !name) return null;
  const baseballLeague = ['lmb', 'lmp', 'mlb'].includes(sportKey) ? sportKey : null;
  const matches = PROFILES_BY_NAME.get(`${profileSport}:${name}`) || [];
  const scoped = matches.filter(team => teamInLeague(team, baseballLeague || league));
  const candidates = scoped.length || baseballLeague ? scoped : matches;
  if (candidates.length === 1) return candidates[0];
  const exact = candidates.filter(team => normalizeKey(team.name) === name);
  if (exact.length === 1) return exact[0];
  // Preserve native routes for shared names such as Liverpool unless a league disambiguates.
  const native = exact.filter(team => LEGACY_PATHS.has(`${team.sport}:${team.slug}`));
  return native.length === 1 ? native[0] : null;
}

export function teamProfilePath(team) {
  if (!team?.sport || !team?.slug) return '/teams';
  return `/teams/${team.sport}/${team.slug}`;
}

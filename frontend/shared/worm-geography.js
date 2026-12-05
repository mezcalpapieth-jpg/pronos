import { wormSoccerArtworkScope, wormSoccerFixtureNames } from './worm-soccer-artwork.js';

// Worm accepts a comma-separated OR of these public search tag slugs.
// A tag is for discovery only. Worm can tag the same event with several countries.
const MEXICO_SEARCH_TAGS = ['mexico', 'mexico-election'];
const LATAM_SEARCH_TAGS = [
  'south-america', 'argentina', 'bolivia', 'brazil', 'chile', 'colombia', 'cuba',
  'dominican-republic', 'ecuador', 'el-salvador', 'guatemala', 'haiti', 'honduras', 'panama',
  'paraguay', 'peru', 'puerto-rico', 'uruguay', 'venezuela',
];
const SEARCH_TAGS = new Map([
  ['mexico', MEXICO_SEARCH_TAGS.join(',')], ['latam', LATAM_SEARCH_TAGS.join(',')],
  ['mexico-latam', [...MEXICO_SEARCH_TAGS, ...LATAM_SEARCH_TAGS].join(',')],
]);

export function wormGeoSearchTags(geo) {
  return SEARCH_TAGS.get(geo);
}

const MEXICAN_ELECTION_PLACES = new Set([
  'aguascalientes', 'baja california', 'baja california sur', 'campeche', 'chiapas',
  'chihuahua', 'coahuila', 'colima', 'durango', 'estado de mexico', 'guanajuato', 'guerrero',
  'hidalgo', 'jalisco', 'mexico city', 'ciudad de mexico', 'michoacan', 'morelos', 'nayarit', 'nuevo leon',
  'oaxaca', 'puebla', 'queretaro', 'quintana roo', 'san luis potosi', 'sinaloa', 'sonora',
  'state of mexico', 'tabasco', 'tamaulipas', 'tlaxcala', 'veracruz', 'yucatan', 'zacatecas',
]);
const REGIONS = [
  ['mexico', 'mexico|mexican'],
  ['latam', 'argentin[ae]|bolivi(?:a|an)|brazil(?:ian)?|chile(?:an)?|colombi(?:a|an)|cuba(?:n)?|dominican republic|ecuador(?:ian)?|el salvador|salvadoran|guatemala(?:n)?|haiti(?:an)?|hondura(?:s|n)|panama(?:nian)?|paragua(?:y|yan)|peru(?:vian)?|puerto ric(?:o|an)|urugua(?:y|yan)|venezuela(?:n)?|latin americ(?:a|an)'],
];
const CIVIC_SUBJECT = 'president(?:ial)?|prime minister|leader(?:ship)?|(?:legislative|general|congress|presidential) election|congress|senate|chamber of deputies|supreme court|cabinet ministers?|minister of|chief of staff|declares emergency rule';
const ECONOMIC_SUBJECT = '(?:nominal |real )?gdp|(?:unemployment|inflation) rate|minimum wage|central bank|interest rate';
const OFFICE = 'president|prime minister|leader|senate|chamber of deputies|supreme court';
const MEXICAN_SOCCER_LEAGUES = new Set(['mex.1', 'mex.2']);
const POLITICAL_MATCHERS = REGIONS.map(([region, names]) => {
  const country = `(?:${names})`;
  return [region, new RegExp(
    `^(?:(?:who will be (?:the )?|which |will )?(?:next |the )?)${country}(?: s)? (?:${CIVIC_SUBJECT})\\b`
      + `|^(?:(?:who will be (?:the )?)?(?:next |the )?)?(?:${OFFICE}) of (?:the )?${country}\\b`
      + `|\\b(?:out|remain|serve) as (?:the )?(?:${OFFICE}) of (?:the )?${country}\\b`
      + `|\\b(?:invad(?:e|es|ing)|strike on|sanctions? (?:on|against)) (?:a |the )?${country}\\b`,
  )];
});
const FINANCE_MATCHERS = REGIONS.map(([region, names]) => [region, new RegExp(
  `^(?:${names})(?: s)? (?:${ECONOMIC_SUBJECT})\\b|^central bank of (?:the )?(?:${names})\\b`,
)]);

function normalizedTitle(title) {
  return typeof title === 'string'
    ? title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    : '';
}

function subjectRegion(title, category) {
  if (category === 'politics') {
    const election = title.match(/^(.+?) (?:governor|congress) (?:election )?winner$/);
    if (election && MEXICAN_ELECTION_PLACES.has(election[1])) return 'mexico';
    if (title === 'neuquen gubernatorial election winner') return 'latam';
  }
  const matchers = category === 'politics' ? POLITICAL_MATCHERS : FINANCE_MATCHERS;
  const matches = matchers.filter(([, pattern]) => pattern.test(title));
  return matches.length === 1 ? matches[0][0] : null;
}

function mexicanSoccerFixture(market) {
  const title = market.eventTitle ?? market.event?.title;
  if (wormSoccerFixtureNames(title).length !== 2 || (market.sport && market.sport !== 'soccer')) return false;
  const artworkLeague = wormSoccerArtworkScope(market.eventLogo ?? market.event?.logo)?.league;
  if (market.league && artworkLeague && market.league !== artworkLeague) return false;
  const league = market.league ?? artworkLeague;
  return MEXICAN_SOCCER_LEAGUES.has(league);
}

export function wormRegionalSubject(market) {
  const category = market?.providerCategory ?? market?.category;
  if (category === 'sports') return mexicanSoccerFixture(market) ? 'mexico' : null;
  if (category !== 'politics' && category !== 'finance') return null;
  const regions = new Set(originalSubjects(market).map(title => subjectRegion(title, category)).filter(Boolean));
  return regions.size === 1 ? [...regions][0] : null;
}

function originalSubjects(market) {
  return [market?.eventTitle ?? market?.event?.title, market?.title].map(normalizedTitle);
}

export function wormElectionSubject(market) {
  return originalSubjects(market).some(title => /\b(?:elections?|eleccion(?:es)?|electorales?|votacion|(?:governor|congress) winner)\b/.test(title));
}

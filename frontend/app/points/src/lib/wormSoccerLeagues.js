// Native tabs keep their existing URLs. Provider-only tabs use a verified
// catalog slug, with a namespace if it happens to collide with a native key.
export function mergeWormSoccerLeagues(nativeTabs, nativeToWorm, providerLeagues) {
  const provider = new Map();
  for (const { slug, name } of providerLeagues || []) {
    if (!provider.has(slug)) provider.set(slug, name);
  }
  // Worm can serve arg.1 fixtures even when its league index omits the slug.
  if (Array.isArray(providerLeagues) && !provider.has('arg.1')) {
    provider.set('arg.1', 'Primera División Argentina');
  }
  const matchedSlugs = new Set();
  const tabs = nativeTabs.map(tab => {
    const wormLeague = nativeToWorm.get(tab.key);
    if (!wormLeague || (Array.isArray(providerLeagues) && !provider.has(wormLeague))) return tab;
    matchedSlugs.add(wormLeague);
    return { ...tab, wormLeague };
  });
  const nativeKeys = new Set(nativeTabs.map(tab => tab.key));
  for (const [slug, label] of provider) {
    if (matchedSlugs.has(slug)) continue;
    tabs.push({ key: nativeKeys.has(slug) ? `worm:${slug}` : slug, label, wormLeague: slug });
  }
  return tabs;
}

export const SOCCER_REGIONS = [
  { key: 'north-central-america', tKey: 'points.league.region.northCentralAmerica' },
  { key: 'europe', tKey: 'points.league.region.europe' },
  { key: 'south-america', tKey: 'points.league.region.southAmerica' },
  { key: 'asia', tKey: 'points.league.region.asia' },
  { key: 'africa', tKey: 'points.league.region.africa' },
  { key: 'oceania', tKey: 'points.league.region.oceania' },
  { key: 'international', tKey: 'points.league.region.international' },
  { key: 'other', tKey: 'points.league.region.other' },
];

// Worm mixes federation slugs, national prefixes, and short codes. Rank the
// main leagues and cups for Pronos, then keep the catalog's order within a region.
const LEAGUE_PRIORITIES = {
  'north-central-america': ['mex.1', 'usa.1', 'concacaf.leagues.cup', 'concacaf.nations.league', 'mex.2', 'usa.usl.1'],
  europe: ['uefa.champions', 'eng.1', 'esp.1', 'fra.1', 'ita.1', 'ger.1', 'uefa.europa', 'uefa.europa.conf',
    'por.1', 'ned.1', 'uefa.wchampions', 'uefa.nations', 'eurocopa', 'eng.fa', 'esp.copa_del_rey', 'ita.coppa_italia', 'ger.dfb_pokal'],
  'south-america': ['copa-libertadores', 'conmebol.sudamericana', 'bra.1', 'arg.1', 'col.1', 'chi.1', 'uru.1'],
  asia: ['afc.champions', 'ksa.1', 'jpn.1', 'kor', 'afc.cup', 'ind.1'],
  africa: ['caf.nations_qual', 'egy1'],
  oceania: ['aus.1'],
};

const EXACT_REGIONS = new Map(Object.entries({
  bl3: 'europe', bel2: 'europe', cze1: 'europe', hr1: 'europe', hun: 'europe', nln: 'europe', nls: 'europe',
  pol: 'europe', rou1: 'europe', svk1: 'europe', swe2: 'europe', tur2: 'europe', eurocopa: 'europe',
  egy1: 'africa', kor: 'asia', ja2: 'asia', ja3: 'asia', idn2: 'asia', uae1: 'asia',
  'copa-libertadores': 'south-america', international: 'international', 'club-friendlies': 'international',
}));
const REGIONS_BY_PREFIX = {
  'north-central-america': new Set(['concacaf', 'can', 'crc', 'hon', 'jam', 'mex', 'pan', 'usa']),
  europe: new Set(['uefa', 'aut', 'bel', 'cze', 'den', 'eng', 'esp', 'fra', 'ger', 'gre', 'ita', 'ned',
    'nor', 'pol', 'por', 'rou', 'rus', 'sco', 'srb', 'sui', 'swe', 'tur']),
  'south-america': new Set(['conmebol', 'arg', 'bol', 'bra', 'chi', 'col', 'ecu', 'par', 'per', 'uru', 'ven']),
  asia: new Set(['afc', 'chn', 'hkg', 'ind', 'idn', 'isr', 'jpn', 'kor', 'ksa', 'sgp', 'tha', 'uae']),
  africa: new Set(['caf', 'egy', 'mar', 'rsa', 'tun']),
  oceania: new Set(['ofc', 'aus', 'nzl']),
  international: new Set(['fifa', 'club']),
};

export function groupSoccerLeagues(tabs, nativeToWorm) {
  const groups = new Map(SOCCER_REGIONS.map(region => [region.key, []]));
  for (const tab of tabs) {
    if (tab.key === 'all') continue;
    const code = tab.wormLeague ?? nativeToWorm.get(tab.key) ?? tab.key;
    const prefix = code.split(/[.-]/, 1)[0];
    const region = EXACT_REGIONS.get(code)
      ?? Object.keys(REGIONS_BY_PREFIX).find(key => REGIONS_BY_PREFIX[key].has(prefix))
      ?? 'other';
    const rank = LEAGUE_PRIORITIES[region]?.indexOf(code) ?? -1;
    groups.get(region).push({ tab, rank: rank < 0 ? Number.MAX_SAFE_INTEGER : rank });
  }
  return SOCCER_REGIONS.map(region => ({
    ...region,
    leagues: groups.get(region.key).sort((a, b) => a.rank - b.rank).map(({ tab }) => tab),
  })).filter(group => group.leagues.length > 0);
}

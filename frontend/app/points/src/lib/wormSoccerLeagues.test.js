import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSoccerLeagues, mergeWormSoccerLeagues } from './wormSoccerLeagues.js';

const nativeTabs = [
  { key: 'all', tKey: 'points.league.all' },
  { key: 'premier-league', tKey: 'points.league.premier' },
  { key: 'liga-mx', tKey: 'points.league.ligaMx' },
  { key: 'eurocopa', tKey: 'points.league.eurocopa' },
];
const nativeToWorm = new Map([['premier-league', 'eng.1'], ['liga-mx', 'mex.1']]);

test('soccer combines native filters with the Worm league index and deduplicates aliases', () => {
  const providerLeagues = [
    { slug: 'eng.1', name: 'English Premier League' },
    { slug: 'bra.1', name: 'Brazilian Serie A' },
    { slug: 'esp.copa_del_rey', name: 'Spanish Copa del Rey' },
    { slug: 'esp.copa_del_rey', name: 'Copa del Rey' },
    { slug: 'eurocopa', name: 'Eurocopa' },
  ];
  assert.deepEqual(mergeWormSoccerLeagues(nativeTabs, nativeToWorm, providerLeagues), [
    nativeTabs[0],
    { ...nativeTabs[1], wormLeague: 'eng.1' },
    { ...nativeTabs[2], wormLeague: 'mex.1' },
    nativeTabs[3],
    { key: 'bra.1', label: 'Brazilian Serie A', wormLeague: 'bra.1' },
    { key: 'esp.copa_del_rey', label: 'Spanish Copa del Rey', wormLeague: 'esp.copa_del_rey' },
    { key: 'worm:eurocopa', label: 'Eurocopa', wormLeague: 'eurocopa' },
    { key: 'arg.1', label: 'Primera División Argentina', wormLeague: 'arg.1' },
  ]);
});

test('Argentina Primera is available under South America when the Worm index omits it', () => {
  const fallbackTabs = mergeWormSoccerLeagues(nativeTabs, nativeToWorm, []);
  const southAmerica = groupSoccerLeagues(fallbackTabs, nativeToWorm).find(group => group.key === 'south-america');
  assert.deepEqual(southAmerica.leagues, [
    { key: 'arg.1', label: 'Primera División Argentina', wormLeague: 'arg.1' },
  ]);

  const providerTabs = mergeWormSoccerLeagues(nativeTabs, nativeToWorm, [
    { slug: 'arg.1', name: 'Argentine Primera División' },
  ]);
  assert.deepEqual(providerTabs.filter(tab => tab.wormLeague === 'arg.1'), [
    { key: 'arg.1', label: 'Argentine Primera División', wormLeague: 'arg.1' },
  ]);
});

test('native tabs and known mappings are usable while the league index is pending or unavailable', () => {
  for (const unavailable of [null, false]) {
    assert.deepEqual(mergeWormSoccerLeagues(nativeTabs, nativeToWorm, unavailable), [
      nativeTabs[0],
      { ...nativeTabs[1], wormLeague: 'eng.1' },
      { ...nativeTabs[2], wormLeague: 'mex.1' },
      nativeTabs[3],
    ]);
  }
});

test('continent picker lists relevant leagues first and keeps Ligue 1 in Europe', () => {
  const leagues = [
    { key: 'bra.1', wormLeague: 'bra.1' },
    { key: 'fra.2', wormLeague: 'fra.2' },
    { key: 'ligue-1', wormLeague: 'fra.1' },
    { key: 'jpn.1', wormLeague: 'jpn.1' },
    { key: 'mex.1', wormLeague: 'mex.1' },
    { key: 'premier-league' },
    { key: 'uefa.champions', wormLeague: 'uefa.champions' },
  ];
  const groups = groupSoccerLeagues(leagues, nativeToWorm);
  assert.deepEqual(groups.map(group => group.key), ['north-central-america', 'europe', 'south-america', 'asia']);
  assert.deepEqual(groups[1].leagues.map(league => league.key), ['uefa.champions', 'premier-league', 'ligue-1', 'fra.2']);
});

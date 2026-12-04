import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeWormSoccerLeagues } from './wormSoccerLeagues.js';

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
    nativeTabs[2],
    nativeTabs[3],
    { key: 'bra.1', label: 'Brazilian Serie A', wormLeague: 'bra.1' },
    { key: 'esp.copa_del_rey', label: 'Spanish Copa del Rey', wormLeague: 'esp.copa_del_rey' },
    { key: 'worm:eurocopa', label: 'Eurocopa', wormLeague: 'eurocopa' },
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

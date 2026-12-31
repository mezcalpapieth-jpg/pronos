import assert from 'node:assert/strict';
import test from 'node:test';
import { teamProfilePath } from '../../../src/lib/teamProfiles.js';
import { toWormPronosCard } from './wormDiscovery.js';
import { wormSoccerCatalogRows, wormSoccerCrest, wormSoccerMatchRows, wormSoccerTeamProfile } from './wormSoccerMatch.js';

const leagueLogo = 'https://cdn.worm.wtf/events/logos/sports/epl.png';
const arsenal = { role: 'away', marketId: 'away-id', title: 'Arsenal FC', logo: leagueLogo, yesPrice: 0.6, noPrice: 0.4 };
const tottenham = { role: 'home', marketId: 'home-id', title: 'Tottenham Hotspur FC', logo: leagueLogo, yesPrice: 0.2, noPrice: 0.8 };
const draw = { role: 'draw', marketId: 'draw-id', title: 'Draw', yesPrice: 0.21, noPrice: null };

test('soccer rows require three distinct contracts and preserve each verified side price', () => {
  assert.deepEqual(wormSoccerMatchRows([arsenal, tottenham, draw]), [tottenham, draw, arsenal]);
  assert.deepEqual(wormSoccerMatchRows([arsenal, draw]), []);
  assert.deepEqual(wormSoccerMatchRows([arsenal, tottenham, { ...draw, marketId: 'away-id' }]), []);
  assert.deepEqual(wormSoccerMatchRows([arsenal, { ...tottenham, role: 'draw' }, draw]), []);
});

test('soccer uses verified catalog rows even when the detail request is absent', () => {
  const teams = ['Arsenal', 'Brentford'];
  const outcomes = [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }];
  const card = (id, title, firstRule) => toWormPronosCard({ id, title, eventTitle: teams.join(' vs '),
    category: 'sports', sport: 'soccer', state: 'open', outcomes, lastTradePrice: '0.64', venues: [{ rules: [firstRule] }],
    translations: { es: { outcomes: [{ is_yes: true, text: 'Sí' }] } },
  });
  const home = card('home-id', 'Arsenal');
  const away = card('away-id', 'Brentford');
  const drawCard = card('draw-id', 'Tie');
  const firstHalf = card('half-id', 'Arsenal', 'Arsenal wins the first half.');
  const handicap = card('handicap-id', 'Arsenal (-1.5)');
  const rows = wormSoccerCatalogRows([away, drawCard, firstHalf, handicap, home], teams);
  assert.deepEqual(wormSoccerMatchRows(rows).map(row => row.marketId), ['home-id', 'draw-id', 'away-id']);
  assert.equal(rows[0].yesPrice, 0.64);
  const incomplete = wormSoccerCatalogRows([home, firstHalf], teams);
  assert.deepEqual(incomplete.map(row => [row.title, row.marketId]), [
    ['Arsenal', 'home-id'], ['Draw', undefined], ['Brentford', undefined],
  ]);
  const ambiguous = wormSoccerCatalogRows([home, { ...home, id: 'alternate' }, drawCard, away], teams);
  assert.equal(ambiguous[0].marketId, undefined);
});

test('an exact Pronos team profile and directory return their native crests', () => {
  const away = wormSoccerTeamProfile(arsenal, 'eng.1');
  assert.equal(away.slug, 'arsenal');
  assert.equal(wormSoccerCrest(arsenal, away, {}, leagueLogo), 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png');
  const home = wormSoccerTeamProfile(tottenham, 'eng.1');
  const directory = { 'soccer:tottenham-hotspur': 'https://a.espncdn.com/i/teamlogos/soccer/500/367.png' };
  assert.equal(wormSoccerCrest(tottenham, home, directory, leagueLogo), directory['soccer:tottenham-hotspur']);
  assert.equal(wormSoccerTeamProfile(arsenal, 'ita.1'), null);
  assert.equal(wormSoccerTeamProfile(draw, 'eng.1'), null);
  assert.equal(wormSoccerTeamProfile({ ...arsenal, title: 'Madeup Arsenal FC' }, 'eng.1'), null);
});

test('Worm Liga MX names resolve to the existing Pronos crests', () => {
  const selections = [
    ['CF Cruz Azul', 218], ['Deportivo Toluca FC', 223], ['CD Guadalajara', 219], ['CF Monterrey', 220],
  ];
  for (const [title, espnId] of selections) {
    const row = { ...tottenham, title };
    const team = wormSoccerTeamProfile(row, 'mex.1');
    assert.equal(wormSoccerCrest(row, team, {}, leagueLogo), `https://a.espncdn.com/i/teamlogos/soccer/500/${espnId}.png`);
  }
});

test('Worm Liga BetPlay names resolve to the existing Pronos crests', () => {
  const selections = [
    ['Atletico Nacional Medellin', 5264], ['CD Once Caldas', 2919],
    ['Independiente Santa Fe', 5488], ['Independiente Medellin', 2690],
    ['America de Cali', 8109], ['CA Bucaramanga', 6137],
    ['Millonarios FC', 5484], ['Deportivo Cali', 2672],
  ];
  for (const [title, espnId] of selections) {
    const row = { ...arsenal, title };
    const team = wormSoccerTeamProfile(row, 'col.1');
    assert.equal(wormSoccerCrest(row, team, {}, leagueLogo),
      `https://a.espncdn.com/i/teamlogos/soccer/500/${espnId}.png`, title);
  }
});

test('full Worm club names find the native crest and team route', () => {
  const teams = [
    ['PSG', 'fra.1', 'psg', 160],
    ['Paris Saint-Germain FC', 'fra.1', 'psg', 160],
    ['Paris Saint-Germain', 'fra.1', 'psg', 160],
    ['Paris FC', 'fra.1', 'paris-fc', 6851],
    ['Parma Calcio 1907', 'ita.1', 'parma', 115],
    ['Frosinone Calcio', 'ita.2', 'frosinone', 4057],
    ['Brighton & Hove Albion FC', 'eng.1', 'brighton', 331],
    ['RC Deportivo A Coruña', 'esp.2', 'deportivo', 90],
    ['Venezia FC', 'ita.1', 'venezia', 17530],
    ['Kyoto Sanga FC', undefined, 'kyoto-sanga', 21361],
  ];
  for (const [title, league, slug, espnId] of teams) {
    const row = { ...arsenal, title };
    const team = wormSoccerTeamProfile(row, league);
    assert.equal(teamProfilePath(team), `/teams/soccer/${slug}`, title);
    assert.equal(wormSoccerCrest(row, team, {}, leagueLogo),
      `https://a.espncdn.com/i/teamlogos/soccer/500/${espnId}.png`, title);
  }
});

test('soccer crest aliases do not match substrings or cross domestic associations', () => {
  const row = title => ({ ...arsenal, title });
  assert.equal(wormSoccerTeamProfile(row('Paris Saint-Germain FC'), 'ita.1'), null);
  assert.equal(wormSoccerTeamProfile(row('Parma Calcio 1907 U19'), 'ita.1'), null);
  assert.equal(wormSoccerTeamProfile(row('Frosinone Calcio Reserves'), 'ita.2'), null);
  assert.equal(wormSoccerTeamProfile(row('Paris Saint-Germain'), 'uefa.wchampions')?.espnTeamId, '19258');
  assert.equal(wormSoccerTeamProfile(row('Paris Saint-Germain FC'), 'uefa.wchampions'), null);
  assert.equal(wormSoccerTeamProfile(row('Paris FC'), undefined), null);
});

test('the provider fallback skips event and league artwork', () => {
  assert.equal(wormSoccerCrest(tottenham, null, {}, leagueLogo), null);
  assert.equal(wormSoccerCrest(tottenham, null, {}, null), null);
  const logo = 'https://cdn.worm.wtf/teams/team.png';
  assert.equal(wormSoccerCrest({ ...tottenham, logo }, null, {}, leagueLogo), logo);
  assert.equal(wormSoccerCrest({ ...tottenham, logo: 'http://example.com/team.png' }, null, {}, leagueLogo), null);
});

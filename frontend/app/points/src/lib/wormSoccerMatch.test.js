import assert from 'node:assert/strict';
import test from 'node:test';
import { teamProfilePath } from '../../../src/lib/teamProfiles.js';
import { wormSoccerCrest, wormSoccerMatchRows, wormSoccerTeamProfile } from './wormSoccerMatch.js';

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

test('Worm Liga BetPlay names resolve to their existing Pronos crests and team links', () => {
  const teams = [
    ['Atletico Nacional Medellin', 'atletico-nacional', 5264],
    ['CA Bucaramanga', 'atletico-bucaramanga', 6137],
    ['CD Once Caldas', 'once-caldas', 2919],
    ['Millonarios FC', 'millonarios', 5484],
  ];
  for (const [title, slug, espnId] of teams) {
    const row = { ...arsenal, title };
    const team = wormSoccerTeamProfile(row, 'col.1');
    assert.equal(teamProfilePath(team), `/teams/soccer/${slug}`, title);
    assert.equal(wormSoccerCrest(row, team, {}, leagueLogo),
      `https://a.espncdn.com/i/teamlogos/soccer/500/${espnId}.png`, title);
    assert.equal(wormSoccerTeamProfile(row, 'mex.1'), null, title);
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

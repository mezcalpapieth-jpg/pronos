import assert from 'node:assert/strict';
import test from 'node:test';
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

test('the provider fallback skips event and league artwork', () => {
  assert.equal(wormSoccerCrest(tottenham, null, {}, leagueLogo), null);
  assert.equal(wormSoccerCrest(tottenham, null, {}, null), null);
  const logo = 'https://cdn.worm.wtf/teams/team.png';
  assert.equal(wormSoccerCrest({ ...tottenham, logo }, null, {}, leagueLogo), logo);
  assert.equal(wormSoccerCrest({ ...tottenham, logo: 'http://example.com/team.png' }, null, {}, leagueLogo), null);
});

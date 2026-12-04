import test from 'node:test';
import assert from 'node:assert/strict';
import { WORM_SOCCER_LEAGUES, wormSoccerFixtureNames } from '../../../../shared/worm-soccer-artwork.js';
import { wormOutcomeBuyPrice, wormOutcomeOptions, wormOutcomePath, wormPrimaryTeamMarket, wormTeamMatch, wormTeamScope } from './wormOutcomePreview.js';

const id = '5U7QVeRBg6kT6hXSnzYtv88KYw94JYu11sJoNsdBG8kG';

test('named outcomes keep their team names and provider sides regardless of input order', () => {
  const market = {
    outcomes: [{ is_yes: false, text: 'Knicks' }, { is_yes: true, text: 'Wizards' }],
    probabilityYes: '0.625',
    lastTradePrice: '0.25',
  };
  assert.deepEqual(wormOutcomeOptions(market), [
    { side: 'yes', label: 'Wizards', named: true },
    { side: 'no', label: 'Knicks', named: true },
  ]);
  assert.deepEqual(wormOutcomeOptions({
    outcomeOptions: [{ is_yes: true, text: 'Entre $60 y $70' }, { is_yes: false, text: 'Fuera del rango' }],
  }), [
    { side: 'yes', label: 'Entre $60 y $70', named: true },
    { side: 'no', label: 'Fuera del rango', named: true },
  ]);
  assert.match(wormOutcomePath(id, 'yes'), /[?]outcome=yes$/);
  assert.match(wormOutcomePath(id, 'no'), /[?]outcome=no$/);
});

test('genuine yes/no labels use the current language, including missing or unaccented provider labels', () => {
  assert.deepEqual(wormOutcomeOptions({ lastTradePrice: 0.99 }), [
    { side: 'yes', label: 'Sí', named: false },
    { side: 'no', label: 'No', named: false },
  ]);
  assert.deepEqual(wormOutcomeOptions({
    outcomeOptions: [{ is_yes: true, text: ' si ' }, { is_yes: false, text: 'NO' }],
  }, 'en'), [
    { side: 'yes', label: 'Yes', named: false },
    { side: 'no', label: 'No', named: false },
  ]);
});

test('card odds use only the displayed outcome’s buy price', () => {
  assert.equal(wormOutcomeBuyPrice({ bestBid: '0.40', bestAsk: '0.46' }), 0.46);
  assert.equal(wormOutcomeBuyPrice({ bestAsk: 0.54 }), 0.54);
  assert.equal(wormOutcomeBuyPrice({ bestBid: '0.40', lastTradePrice: '0.42' }), null);
  assert.equal(wormOutcomeBuyPrice({ bestAsk: '' }), null);
  assert.equal(wormOutcomeBuyPrice({ bestAsk: 1.01 }), null);
  assert.equal(wormOutcomeBuyPrice(undefined), null);
});

test('match context only uses verified team identities and local profiles for Worm badge scopes', () => {
  const epl = 'https://cdn.worm.wtf/events/logos/sports/epl.png';
  assert.deepEqual(wormTeamScope({ eventLogo: epl }), { sport: 'soccer', league: 'eng.1' });
  assert.deepEqual(wormTeamMatch({ eventTitle: 'Tottenham Hotspur FC vs. Arsenal FC', eventLogo: epl }).map(team => team.slug),
    ['tottenham-hotspur', 'arsenal']);
  assert.deepEqual(wormTeamMatch({ title: 'Buffalo Sabres vs. Vancouver Canucks', sport: 'hockey', league: 'nhl' }).map(team => team.slug),
    ['buffalo-sabres', 'vancouver-canucks']);
  assert.deepEqual(wormTeamMatch({ title: 'Eagles vs. Tigers' }), []);
});

test('match details reuse card crest aliases, including league artwork and division changes', () => {
  const teams = (eventTitle, key) => wormTeamMatch({
    eventTitle, eventLogo: `https://cdn.worm.wtf/events/logos/sports/${key}.png`,
  }).map(team => team.slug);
  assert.deepEqual(teams('Paris Saint-Germain FC vs. Paris FC', 'fl1'), ['psg', 'paris-fc']);
  assert.deepEqual(teams('Frosinone Calcio vs. Parma Calcio 1907', 'itsb'), ['frosinone', 'parma']);
  assert.deepEqual(teams('Paris Saint-Germain FC vs. Parma Calcio 1907', 'sea'), []);
});

test('unscoped Sports and Trending cards recognize the same soccer fixtures as the Soccer tab', () => {
  const logo = key => `https://cdn.worm.wtf/events/logos/sports/${key}.png`;
  for (const [league, key] of WORM_SOCCER_LEAGUES.filter(([, key]) => key)) {
    assert.deepEqual(wormTeamScope({ eventLogo: logo(key) }), wormTeamScope({ sport: 'soccer', league }));
  }
  assert.equal(wormTeamScope({ eventLogo: logo('soccer') }).sport, 'soccer');
  assert.equal(wormTeamScope({ eventLogo: logo('lal'), sport: 'basketball' }).sport, 'basketball');
  assert.equal(wormTeamScope({ eventLogo: logo('lal').replace('cdn.worm.wtf', 'unrelated.example') }).sport, undefined);
  assert.deepEqual(wormSoccerFixtureNames('Sevilla FC vs. Málaga CF'), ['Sevilla FC', 'Málaga CF']);
  assert.deepEqual(wormSoccerFixtureNames('LALIGA: 2027 Champion'), []);
});

test('the verified match winner leads without swapping provider contracts or treating futures as fixtures', () => {
  const match = { title: 'Sharks vs. Islanders' };
  const named = { title: 'Match Winner' };
  const total = { title: 'Over/Under 4.5' };
  assert.equal(wormPrimaryTeamMarket([total, named, match], match.title), match);
  assert.equal(wormPrimaryTeamMarket([total, named], match.title), named);
  assert.equal(wormPrimaryTeamMarket([total, named], 'NHL Season Futures'), undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { wormOutcomeBuyPrice, wormOutcomeOptions, wormOutcomePath, wormPrimaryTeamMarket, wormTeamMatch, wormTeamScope } from './wormOutcomePreview.js';

const id = '5U7QVeRBg6kT6hXSnzYtv88KYw94JYu11sJoNsdBG8kG';

test('binary previews preserve source side labels and never infer odds from an untagged last trade', () => {
  const market = {
    outcomes: [{ is_yes: false, text: 'Athletics' }, { is_yes: true, text: 'Los Angeles Angels' }],
    probabilityYes: '0.625',
    lastTradePrice: '0.25',
  };
  assert.deepEqual(wormOutcomeOptions(market), [
    { side: 'yes', label: 'Los Angeles Angels' },
    { side: 'no', label: 'Athletics' },
  ]);
  assert.deepEqual(wormOutcomeOptions({ lastTradePrice: 0.99 }), [
    { side: 'yes', label: 'Sí' },
    { side: 'no', label: 'No' },
  ]);
  assert.match(wormOutcomePath(id, 'yes'), /[?]outcome=yes$/);
  assert.match(wormOutcomePath(id, 'no'), /[?]outcome=no$/);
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

test('the verified match winner leads without swapping provider contracts or treating futures as fixtures', () => {
  const match = { title: 'Sharks vs. Islanders' };
  const named = { title: 'Match Winner' };
  const total = { title: 'Over/Under 4.5' };
  assert.equal(wormPrimaryTeamMarket([total, named, match], match.title), match);
  assert.equal(wormPrimaryTeamMarket([total, named], match.title), named);
  assert.equal(wormPrimaryTeamMarket([total, named], 'NHL Season Futures'), undefined);
});

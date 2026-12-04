import test from 'node:test';
import assert from 'node:assert/strict';
import { wormOutcomeOptions, wormOutcomePath, wormPrimaryTeamMarket, wormTeamMatch, wormTeamScope } from './wormOutcomePreview.js';

const id = '5U7QVeRBg6kT6hXSnzYtv88KYw94JYu11sJoNsdBG8kG';

test('binary previews preserve source side labels and never infer odds from an untagged last trade', () => {
  const market = {
    outcomes: [{ is_yes: false, text: 'Athletics' }, { is_yes: true, text: 'Los Angeles Angels' }],
    probabilityYes: '0.625',
    lastTradePrice: '0.25',
  };
  assert.deepEqual(wormOutcomeOptions(market), [
    { side: 'yes', label: 'Los Angeles Angels', reference: 0.625 },
    { side: 'no', label: 'Athletics', reference: null },
  ]);
  assert.deepEqual(wormOutcomeOptions({ lastTradePrice: 0.99 }), [
    { side: 'yes', label: 'Sí', reference: null },
    { side: 'no', label: 'No', reference: null },
  ]);
  assert.match(wormOutcomePath(id, 'yes'), /[?]outcome=yes$/);
  assert.match(wormOutcomePath(id, 'no'), /[?]outcome=no$/);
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

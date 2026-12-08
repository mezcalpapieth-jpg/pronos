import assert from 'node:assert/strict';
import test from 'node:test';
import { toWormPronosCard } from './wormDiscovery.js';
import { groupResolvedWormEventCards, groupWormEventCards, groupWormTrendingEvents, wormEventSchedule, wormTrendingChartMarkets } from './wormEvents.js';
import { isWormOscarsMarket, wormOscarsCatalogYear, wormOscarsYear } from './wormOscars.js';

const EVENT = '79xjtUL7Z9b5kq6KNhjJykFsrRvbhqZZdFc4DZEjY2XL';
const OTHER_EVENT = 'FhgQKJpnDtxGbnwzbUs2expNdh6G4ZznWppp544xiLG4';
const card = (id, fields = {}) => toWormPronosCard({
  id, category: 'sports', sport: 'soccer', title: 'Draw', eventTitle: 'Al Hilal vs. Al Diraiyah',
  eventId: EVENT, state: 'open', outcomes: [{ is_yes: false, text: 'No' }, { is_yes: true, text: 'Yes' }],
  translations: { es: { title: 'Empate', eventTitle: 'Al Hilal contra Al Diraiyah', outcomes: [{ is_yes: true, text: 'Sí' }] } },
  ...fields,
});

test('Trending charts use the parent identity and keep a lone child option out of the rotation', () => {
  const maxMartin = { id: 'max-martin', eventId: '33Cj37CMPV6gRC2vjW7CJjXvSNoES17fQCQRTkT5tnCe',
    state: 'open', title: 'Max Martin', eventTitle: "Will Max Martin attend Taylor Swift's wedding?" };
  const openAi = { id: 'openai-ipo', eventId: '8sf43L37ncUBmtDujVFKugqstDmmarGTrujMDVedmdzq',
    state: 'open', title: 'December 31, 2026', eventTitle: 'OpenAI IPO by...?' };
  const winner = { id: 'winner', eventId: EVENT, state: 'open', title: 'Team A', eventTitle: 'Team A vs. Team B',
    translations: { es: { title: 'Equipo A', eventTitle: 'Equipo A contra Equipo B' } } };
  const draw = { ...winner, id: 'draw', title: 'Draw', translations: undefined };
  const standalone = { id: 'standalone', eventId: OTHER_EVENT, state: 'open', title: 'Will it rain tomorrow',
    eventTitle: 'Will it rain tomorrow?' };
  const events = groupWormTrendingEvents([maxMartin, winner, openAi, standalone, draw,
    { ...openAi, id: 'resolved', state: 'resolved' }, { ...standalone, id: 'invalid-event', eventId: 'invalid' }]);

  assert.deepEqual(events.map(event => event.eventId), [EVENT, OTHER_EVENT]);
  assert.equal(events[0].title, 'Team A vs. Team B');
  assert.equal(events[0].localizedTitle, 'Equipo A contra Equipo B');
  assert.deepEqual(wormTrendingChartMarkets(events[0]), [winner, draw]);
  assert.deepEqual(wormTrendingChartMarkets(events[0], { title: winner.eventTitle, markets: [winner, draw] }), [winner, draw]);
  assert.deepEqual(wormTrendingChartMarkets(events[0], {
    title: winner.title, markets: [winner, { ...draw, state: 'resolved' }],
  }), []);
  assert.deepEqual(wormTrendingChartMarkets(events[1], { title: standalone.eventTitle, markets: [standalone] }), [standalone]);
});

test('soccer markets share an event card only when their provider IDs agree', () => {
  const native = { id: 'native', source: 'points', eventId: EVENT, sport: 'soccer', category: 'deportes' };
  const unlinked = card('missing', { eventId: null });
  const invalid = card('invalid', { eventId: 'unknown-opaque-id' });
  const first = card('first');
  const unscoped = card('unscoped', { sport: null });
  const sameTitle = card('same-title', { eventId: OTHER_EVENT });
  const [event, ...rest] = groupWormEventCards([first, native, unlinked, invalid, sameTitle, unscoped]);
  assert.equal(event.wormEventId, EVENT);
  assert.equal(event.displayTitle, 'Al Hilal contra Al Diraiyah');
  assert.deepEqual(event.contracts, [first, unscoped]);
  assert.equal(event.contracts[0].contractTitle, 'Empate');
  assert.equal(event.contracts[0].yesOutcome, 'Sí');
  assert.equal(rest[3].wormEventId, OTHER_EVENT);
  assert.deepEqual(rest.filter(market => !market.wormEventId), [native, unlinked, invalid]);
});

test('one Treasury parent preserves its thresholds without conflating another event or a standalone market', () => {
  const treasury = (id, title, eventId = EVENT, eventTitle = '7Y US Treasury yield on Dec 3, 2026?') => card(id, {
    category: 'finance', sport: null, title, eventId, eventTitle, translations: null,
  });
  const first = treasury('first', '4.95% or above');
  const second = treasury('second', '4.93% or above');
  const anotherDay = treasury('third', '4.93% or above', OTHER_EVENT, '7Y US Treasury yield on Dec 4, 2026?');
  const standalone = treasury('standalone', 'Will the Fed raise rates?', 'A'.repeat(43), 'Will the Fed raise rates?');
  const groups = groupWormEventCards([first, anotherDay, second, standalone]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].displayTitle, first.eventTitle);
  assert.deepEqual(groups[0].contracts, [first, second]);
  assert.deepEqual(groups[1].contracts, [anotherDay]);
  assert.equal(groups[2], standalone);
});

test('a featured event keeps its parent link with a single identically titled child', () => {
  const singleton = card('only-child', {
    category: 'crypto', sport: null, title: 'What price will Solana hit in 2026?',
    eventTitle: 'What price will Solana hit in 2026?', translations: null,
  });
  assert.equal(groupWormEventCards([singleton])[0], singleton);
  const [event] = groupWormEventCards([singleton], { parentEventIds: new Set([EVENT]) });
  assert.equal(event.wormEventId, EVENT);
  assert.equal(event.linkToEvent, true);
  assert.deepEqual(event.contracts, [singleton]);
});

test('the archive groups verified Yes children by Worm parent and preserves standalone and native cards', () => {
  const internal = { id: 'native', source: 'points', eventId: EVENT, status: 'resolved' };
  const settled = (id, fields = {}) => ({ ...card(id, { state: 'resolved' }), ...fields });
  const loss = settled('loss', { resolvedOutcome: 'no', archiveEvent: true });
  const winner = settled('winner', { resolvedOutcome: 'yes', contractTitle: 'Equipo A' });
  const secondWinner = settled('second-winner', { resolvedOutcome: 'yes', contractTitle: 'Equipo B' });
  const unverified = settled('unverified', { lastTradePrice: 1 });
  const standalone = settled('single', { eventId: OTHER_EVENT });
  const matching = [loss, internal, standalone, unverified, winner];
  const [event, ...rest] = groupResolvedWormEventCards(matching, [...matching, secondWinner]);
  assert.equal(event.archiveEvent, true);
  assert.equal(event.wormEventId, EVENT);
  assert.equal(event.displayTitle, 'Al Hilal contra Al Diraiyah');
  assert.deepEqual(event.winners, [winner, secondWinner]);
  assert.deepEqual(rest, [internal, standalone]);
  assert.deepEqual(groupResolvedWormEventCards([loss], [loss, secondWinner])[0].winners, [secondWinner]);
});

test('Oscar cards combine different provider events by ceremony and preserve their child contracts', () => {
  const picture = card('picture', { category: 'wtf', sport: null, title: 'The Odyssey',
    eventTitle: 'Oscars 2027: Best Picture Nominations', translations: null });
  const director = card('director', { category: 'wtf', sport: null, title: 'Christopher Nolan', eventId: OTHER_EVENT,
    eventTitle: 'Oscars 2027: Best Director Winner', translations: null });
  const differentYear = card('different-year', { category: 'wtf', sport: null, title: 'Toy Story 5',
    eventId: 'A'.repeat(43), eventTitle: 'Best Animated Feature at the 2028 Oscars', translations: null });
  const unconnected = card('not-an-oscar', { category: 'wtf', sport: null, title: 'Oscar Isaac',
    eventId: 'B'.repeat(43), eventTitle: 'The White Lotus S4: Cast', translations: null });
  const groups = groupWormEventCards([picture, unconnected, director, differentYear]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].oscarsYear, 2027);
  assert.deepEqual(groups[0].contracts, [picture, director]);
  assert.equal(groups[1].oscarsYear, undefined);
  assert.equal(groups[2].oscarsYear, 2028);
  assert.deepEqual(groups[2].contracts, [differentYear]);
  assert.equal(groupWormEventCards([picture])[0].oscarsYear, 2027);
});

test('the verified Oscars tag includes specials with unstated years when one active edition is known', () => {
  const published = { eventTitle: 'Oscars 2027: Best Picture Winner' };
  const tagOnly = { title: '↑ 40%', eventTitle: "You Can See Everything's Best Picture odds hit 40% by January 31?",
    catalogTag: 'oscars' };
  assert.equal(wormOscarsYear(published), 2027);
  assert.equal(wormOscarsYear(tagOnly, wormOscarsCatalogYear([published, tagOnly])), 2027);
  assert.equal(wormOscarsYear(tagOnly, wormOscarsCatalogYear([published, { title: '2028 Oscars: Best Picture' }])), null);
  assert.equal(wormOscarsYear({ title: 'Will Tom Holland receive an Oscar nomination?',
    resolutionAt: '2027-01-21T17:00:00Z' }), 2027);
  assert.equal(isWormOscarsMarket({ title: 'Oscar Isaac', eventTitle: 'The White Lotus S4: Cast' }), false);
});

test('event schedule preserves an original start separately from the earliest published close', () => {
  const startAt = '2026-12-03T17:30:00Z';
  const endAt = '2026-12-03T18:30:00Z';
  const rows = [card('first', { startAt, startAtSource: 'original_schedule', endAt: '2026-12-03T19:00:00Z' }),
    card('second', { startAt, endAt }), card('undated')];
  assert.deepEqual(wormEventSchedule(rows), { startAt, startAtSource: 'original_schedule', endAt });
  assert.deepEqual(wormEventSchedule([...rows, card('conflict', { startAt: '2026-12-04T17:30:00Z' })]), {
    startAt: null, startAtSource: null, endAt,
  });
});

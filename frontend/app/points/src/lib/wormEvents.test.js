import assert from 'node:assert/strict';
import test from 'node:test';
import { toWormPronosCard } from './wormDiscovery.js';
import { groupWormEventCards, wormEventSchedule } from './wormEvents.js';

const EVENT = '79xjtUL7Z9b5kq6KNhjJykFsrRvbhqZZdFc4DZEjY2XL';
const OTHER_EVENT = 'FhgQKJpnDtxGbnwzbUs2expNdh6G4ZznWppp544xiLG4';
const card = (id, fields = {}) => toWormPronosCard({
  id, category: 'sports', sport: 'soccer', title: 'Draw', eventTitle: 'Al Hilal vs. Al Diraiyah',
  eventId: EVENT, state: 'open', outcomes: [{ is_yes: false, text: 'No' }, { is_yes: true, text: 'Yes' }],
  translations: { es: { title: 'Empate', eventTitle: 'Al Hilal contra Al Diraiyah', outcomes: [{ is_yes: true, text: 'Sí' }] } },
  ...fields,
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

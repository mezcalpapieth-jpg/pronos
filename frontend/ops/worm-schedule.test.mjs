import assert from 'node:assert/strict';
import test from 'node:test';
import { getWormMarket, getWormMarkets } from '../api/_lib/worm-public.js';
import { wormSportsSchedule } from '../api/_lib/worm-schedule.js';

const ID = 'AJoHTh4j9i3q1sBUpZeHp6DYXMDyoA12AWrDt9TzH5V8';
const original = date => `In the upcoming Saudi Professional League game between Al Hilal Saudi Club and Al Diraiyah Saudi Club, originally scheduled for ${date} (as of creation of the first market related to the event):`;
const december = original('Thursday, December 3, 2026 at 12:30 PM ET');
const july = original('Friday, July 10, 2026 at 8:00 PM ET');
const missing = { startAt: null, startAtSource: null };

function sports(extra) {
  return { condition_id: ID, title: 'Al Diraiyah Saudi Club', state: 'open', category: 'sports',
    event: { title: 'Al Hilal Saudi Club vs. Al Diraiyah Saudi Club' },
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }], ...extra };
}

function fixture(data) {
  return () => new Response(JSON.stringify({ data }));
}

test('the same original soccer kickoff is available from the catalog description and complete venue rules', async () => {
  const resolution_date = 1_796_460_000;
  const now = () => Date.UTC(2026, 11, 3);
  const summary = sports({ description: december, resolution_date });
  const catalog = await getWormMarkets({ now, fetchImpl: fixture([{ result_type: 'market', summary }]) });
  const detail = await getWormMarket({ marketId: ID, fetchImpl: fixture(sports({ resolution_date,
    venues: [{ venue: 'polymarket', settlement_rules: [`${december}\nIf the game does not start by Saturday, December 5, 2026, 11:59 PM ET, this market resolves No.`] }],
  })) });
  assert.equal(catalog.markets[0].startAt, '2026-12-03T17:30:00.000Z');
  assert.equal(detail.startAt, catalog.markets[0].startAt);
  assert.equal(detail.resolutionAt, catalog.markets[0].resolutionAt);
  assert.equal(detail.startAtSource, 'original_schedule');
  assert.notEqual(detail.startAt, detail.resolutionAt);
  assert.equal(detail.endAt == null, true);
});

test('sports schedules preserve an explicit UTC event start and account for New York daylight savings', () => {
  assert.deepEqual(wormSportsSchedule(sports({
    event: { description: 'Football, Israel Division 3 (Liga Alef). Starts 2026-12-03 16:00 UTC.' },
  })), { startAt: '2026-12-03T16:00:00.000Z', startAtSource: 'event_schedule' });
  assert.deepEqual(wormSportsSchedule(sports({ description: july })),
    { startAt: '2026-07-11T00:00:00.000Z', startAtSource: 'original_schedule' });
});

test('unrelated dates, conflicting venue rules, and invalid local wall times leave kickoff unknown', () => {
  const invalid = [
    sports({ resolution_date: 1_796_460_000 }),
    sports({ description: 'If this game is canceled or does not start by December 3, 2026 at 12:30 PM ET, this resolves No.' }),
    sports({ description: december, venues: [{ settlement_rules: [july] }] }),
    sports({ description: original('Sunday, November 1, 2026 at 1:15 AM ET') }),
    sports({ description: original('Sunday, March 8, 2026 at 2:30 AM ET') }),
    sports({ description: original('Sunday, February 30, 2026 at 1:30 PM ET') }),
    sports({ category: 'politics', description: december }),
  ];
  for (const row of invalid) assert.deepEqual(wormSportsSchedule(row), missing);
});

test('sports details can read the original linked event schedule and tolerate a missing event', async () => {
  const eventId = '6sVmj3qURc6CycxXKqAug9NJegRQFXZcfTDVw7pLDCaY';
  const market = sports({ event: { condition_id: eventId } });
  const event = { condition_id: eventId, category: 'sports',
    description: 'Football, Israel Division 3 (Liga Alef). Starts 2026-12-03 16:00 UTC.' };
  const requests = [];
  const fetchImpl = async input => {
    const path = new URL(input).pathname;
    requests.push(path);
    if (path === `/markets/${ID}/`) return fixture(market)();
    assert.equal(path, `/events/${eventId}/`);
    return fixture(event)();
  };
  const detail = await getWormMarket({ marketId: ID, fetchImpl });
  assert.equal(detail.startAt, '2026-12-03T16:00:00.000Z');
  assert.equal(detail.startAtSource, 'event_schedule');
  assert.deepEqual(requests, [`/markets/${ID}/`, `/events/${eventId}/`]);

  const noEvent = await getWormMarket({ marketId: ID, fetchImpl: async input => (
    new URL(input).pathname.startsWith('/markets/') ? fixture(market)() : new Response(null, { status: 404 })
  ) });
  assert.equal(noEvent.startAt, null);

  requests.length = 0;
  await getWormMarket({ marketId: ID, fetchImpl, includeEventSchedule: false });
  assert.deepEqual(requests, [`/markets/${ID}/`]);
});

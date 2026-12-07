import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormTournamentCatalog } from './worm-tournament-catalog.js';

const NOW = Date.UTC(2026, 11, 7, 12);
const FUTURE = new Date(NOW + 86_400_000).toISOString();
const PAST = new Date(NOW - 86_400_000).toISOString();
const ID = letter => letter.repeat(40);
const MEXICO = ID('M');
const LATAM_MATCH = ID('L');
const WEATHER = ID('W');
const CRYPTO = ID('C');
const UNKNOWN = ID('U');
const rows = [
  { id: ID('A'), eventId: MEXICO, category: 'politics', title: 'Mexico governor winner', state: 'open', resolutionAt: FUTURE,
    catalogGeos: ['mexico'], catalogTags: ['mexico-election'], totalVolume: '20', translations: { es: { title: '¿Quién ganará la elección?' } } },
  { id: ID('B'), eventId: LATAM_MATCH, category: 'sports', title: 'Match winner', state: 'open', resolutionAt: FUTURE,
    catalogGeo: 'latam', sport: 'soccer', league: 'arg.1', totalVolume: '12' },
  { id: ID('D'), eventId: WEATHER, category: 'weather', title: 'Rain tomorrow', state: 'open', resolutionAt: FUTURE },
  { id: ID('E'), eventId: WEATHER, category: 'weather', title: 'Snow tomorrow', state: 'open', resolutionAt: FUTURE },
  { id: ID('F'), eventId: WEATHER, category: 'weather', title: 'Sun tomorrow', state: 'open', resolutionAt: FUTURE },
  { id: ID('G'), eventId: CRYPTO, category: 'crypto', title: 'SOL below $50', state: 'resolved', resolutionAt: PAST },
  { id: ID('H'), eventId: CRYPTO, category: 'crypto', title: 'SOL above $50', state: 'open', resolutionAt: PAST },
];

function catalog(version = '2026-12-07') {
  return createWormTournamentCatalog({ snapshot: { version, markets: rows }, now: () => NOW });
}

test('frozen catalog searches original and Spanish text and preserves filters', () => {
  const { list } = catalog();
  assert.deepEqual(list({ view: 'markets', q: 'eleccion ganara' }).markets, [rows[0]]);
  assert.deepEqual(list({ view: 'markets', q: 'governor mexico' }).markets, [rows[0]]);
  assert.deepEqual(list({ view: 'markets', geo: 'mexico-latam' }).markets, rows.slice(0, 2));
  assert.deepEqual(list({ view: 'markets', category: 'politics', tag: 'mexico-election' }).markets, [rows[0]]);
  assert.deepEqual(list({ view: 'sports_events', sport: 'soccer', league: 'arg.1' }).markets, [rows[1]]);
  assert.deepEqual(list({ view: 'sports_events', sport: 'soccer', league: 'mex.1' }).markets, []);
  assert.deepEqual(list({ view: 'weather_events', limit: 1 }).markets, rows.slice(2, 4));
  assert.deepEqual(list({ view: 'resolved_markets' }).markets, [rows[5]]);
  assert.deepEqual(list({ view: 'markets', category: 'crypto' }).markets, []);
});

test('frozen catalog cursors bind version and filters, and paginate after sorting and grouping', () => {
  const { list } = catalog();
  const query = { view: 'markets', sort: 'total_volume', limit: 1 };
  const first = list(query);
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.markets, [rows[0]]);
  assert.deepEqual(list({ ...query, cursor: first.nextCursor }).markets, [rows[1]]);
  assert.throws(() => list({ ...query, category: 'sports', cursor: first.nextCursor }), { code: 'invalid_query' });
  assert.throws(() => catalog('different').list({ ...query, cursor: first.nextCursor }), { code: 'invalid_query' });
  assert.throws(() => list({ ...query, cursor: 'upstream-token' }), { code: 'invalid_query' });
  const groupedQuery = { view: 'markets', geo: 'mexico-latam', limit: 1 };
  const firstEvent = list(groupedQuery);
  assert.deepEqual(firstEvent.markets, [rows[0]]);
  const lastEvent = list({ ...groupedQuery, cursor: firstEvent.nextCursor });
  assert.deepEqual(lastEvent.markets, [rows[1]]);
  assert.equal(lastEvent.hasMore, false);
  assert.equal(lastEvent.nextCursor, null);
});

test('a later page keeps its place when an approved market expires', () => {
  let time = NOW;
  const expiring = { ...rows[0], resolutionAt: new Date(NOW + 1000).toISOString() };
  const { list } = createWormTournamentCatalog({ snapshot: { version: 'expiry', markets: [expiring, rows[1], rows[2]] },
    now: () => time });
  const query = { view: 'markets', limit: 1 };
  const first = list(query);
  assert.deepEqual(first.markets, [expiring]);
  time += 2000;
  assert.deepEqual(list({ ...query, cursor: first.nextCursor }).markets, [rows[1]]);
  assert.deepEqual(list(query).markets, [rows[1]]);
});

test('frozen catalog blocks cross-event children, incomplete soccer triples, and unknown pins and stream IDs', () => {
  const freeze = catalog();
  assert.equal(freeze.hasMarket(rows[0].id), true);
  assert.equal(freeze.hasMarket(UNKNOWN), false);
  assert.equal(freeze.hasEvent(MEXICO), true);
  assert.equal(freeze.filterEvent({ eventId: UNKNOWN, markets: rows }), null);
  const event = freeze.filterEvent({ eventId: MEXICO, markets: [rows[0], { id: UNKNOWN }, rows[1]],
    matchOutcomes: [{ marketId: UNKNOWN }, { marketId: rows[0].id }, { marketId: rows[1].id }] });
  assert.deepEqual(event.markets, [rows[0]]);
  assert.deepEqual(event.matchOutcomes, []);
  const allowedPin = { kind: 'event', id: MEXICO };
  const featured = freeze.filterFeatured({ markets: [rows[0], { id: UNKNOWN }],
    pins: [allowedPin, { kind: 'market', id: UNKNOWN }, { kind: 'event', id: UNKNOWN }] });
  assert.deepEqual(featured, { markets: [rows[0]], pins: [allowedPin] });
  const entry = { marketId: rows[0].id };
  const stream = freeze.filterStream({ markets: [entry, { marketId: UNKNOWN }], errors: [{ marketId: UNKNOWN }],
    onAir: { scene: 'stream', marketId: UNKNOWN } });
  assert.deepEqual(stream, { markets: [entry], errors: [], onAir: { scene: 'stream', marketId: null } });
});

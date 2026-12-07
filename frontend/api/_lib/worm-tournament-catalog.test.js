import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormTournamentCatalog } from './worm-tournament-catalog.js';
import { createWormTranslator } from './worm-translation.js';
import tournamentSnapshot from './worm-tournament-catalog.data.json' with { type: 'json' };
import reviewedCopy from './worm-tournament-spanish.json' with { type: 'json' };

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
  assert.deepEqual(list({ view: 'resolved_markets' }).markets, [{ ...rows[5], archiveEvent: true }]);
  assert.deepEqual(list({ view: 'markets', category: 'crypto' }).markets, []);
});

test('frozen Esports includes its approved games and stays separate from Deportes', () => {
  const counterStrike = { id: ID('J'), eventId: ID('K'), category: 'sports', title: 'Map 2 Winner',
    state: 'open', resolutionAt: FUTURE, eventLogo: 'https://cdn.worm.wtf/events/logos/esports/cs2.png',
    translations: { es: { title: 'Ganador del mapa 2' } } };
  const dota = { id: ID('N'), eventId: ID('P'), category: 'sports', title: 'Dota 2 match winner',
    state: 'open', resolutionAt: FUTURE, logo: 'https://cdn.worm.wtf/events/logos/esports/dota2.png' };
  const otherHost = { ...counterStrike, id: ID('Q'), eventId: ID('R'),
    eventLogo: 'https://example.com/events/logos/esports/cs2.png' };
  const soccer = rows[1];
  const { list } = createWormTournamentCatalog({ snapshot: { version: 'esports', markets: [counterStrike, dota, soccer, otherHost] },
    now: () => NOW });
  const sports = { view: 'sports_events', sport: 'esports' };
  const expectedCs = { ...counterStrike, sport: 'esports', league: 'cs2' };
  const expectedDota = { ...dota, sport: 'esports', league: 'dota2' };
  assert.deepEqual(list(sports).markets, [expectedCs, expectedDota]);
  assert.deepEqual(list({ ...sports, league: 'cs2' }).markets, [expectedCs]);
  assert.deepEqual(list({ ...sports, league: 'dota2' }).markets, [expectedDota]);
  assert.deepEqual(list({ view: 'markets', category: 'sports', sport: 'esports', q: 'ganador del mapa' }).markets, [expectedCs]);
  assert.deepEqual(list({ view: 'markets', category: 'sports' }).markets, [soccer, otherHost]);
  assert.deepEqual(list({ view: 'markets', sort: 'trending' }).markets, [expectedCs, expectedDota, soccer, otherHost]);
});

test('frozen NFL includes the retained Tyreek Hill futures contract by exact child ID', () => {
  const futures = { id: 'GDdh5WP6uskYnqEFXFMR85MAvNM1oa5UZkgGxoWLWsM', eventId: 'C31wkTPm9eqxFCpt93F7McLaAGto6wx1n1kMqVPp617V',
    category: 'sports', title: 'Kansas City Chiefs', eventTitle: 'Pro Football: Tyreek Hill Next Team', state: 'open', resolutionAt: FUTURE };
  const { list } = createWormTournamentCatalog({ snapshot: { version: 'nfl', markets: [futures, { ...futures, id: UNKNOWN }] },
    now: () => NOW });
  assert.deepEqual(list({ view: 'sports_events', sport: 'football', league: 'nfl' }).markets,
    [{ ...futures, sport: 'football', league: 'nfl' }]);
});

test('the frozen tournament lists the reviewed NBA and NFL games with complete Spanish winner rules', async () => {
  const freeze = createWormTournamentCatalog({ snapshot: tournamentSnapshot, now: () => NOW });
  const localize = createWormTranslator({ reviewedCopy, env: {} });
  const fixtures = [
    ['basketball', 'nba', [
      'Atlanta Hawks contra Boston Celtics',
      'San Antonio Spurs contra Memphis Grizzlies',
      'Denver Nuggets contra Golden State Warriors',
    ]],
    ['football', 'nfl', ['Vikings contra Patriots', 'Buccaneers contra Ravens', 'Chiefs contra Bengals']],
  ];
  for (const [sport, league, expectedTitles] of fixtures) {
    const { markets } = freeze.list({ view: 'sports_events', sport, league });
    const localized = await localize(markets, { detail: true });
    for (const title of expectedTitles) {
      const matching = localized.filter(row => row.translations?.es?.eventTitle === title);
      assert.equal(matching.length, 1, title);
      const [row] = matching;
      assert.match(row.translations.es.rules, /tiempos? extra|prórroga/i);
      assert.equal(row.outcomes.length, 2);
      const event = freeze.filterEvent({ eventId: row.eventId, markets: [row, { ...row, id: UNKNOWN }] });
      assert.deepEqual(event.markets, [row]);
    }
  }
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

test('frozen archive pages count events, retain the standalone, and include a winner for a losing-child search', () => {
  const outcomes = [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }];
  const winner = { ...rows[5], outcomes, provider: 'polymarket',
    venues: [{ venue: 'polymarket', marketKey: 'settled-a', settlement: { state: 'settled', outcome: 'yes' } }] };
  const standalone = { id: ID('Z'), category: 'crypto', title: 'Standalone', state: 'resolved', resolutionAt: PAST };
  const loser = { ...rows[6], outcomes, state: 'resolved', title: 'Other threshold' };
  const { list } = createWormTournamentCatalog({ snapshot: { version: 'archive', markets: [winner, standalone, loser] }, now: () => NOW });
  const query = { view: 'resolved_markets', category: 'crypto', limit: 1 };
  const first = list(query);
  assert.equal(first.pageUnit, 'event');
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.markets, [winner, loser].map(row => ({ ...row, archiveEvent: true })));
  assert.deepEqual(list({ ...query, cursor: first.nextCursor }).markets, [standalone]);
  const searched = list({ ...query, q: 'other threshold' });
  assert.deepEqual(searched.markets, [{ ...loser, archiveEvent: true }]);
  assert.deepEqual(searched.archiveWinners, [winner]);
  assert.equal(searched.hasMore, false);
});

test('a compact event can reuse its exact frozen settlement without overriding live mismatches', () => {
  const outcomes = [{ is_yes: true, text: 'Team A' }, { is_yes: false, text: 'Team B' }];
  const venue = (venue, marketKey) => ({ venue, marketKey, settlement: { state: 'settled', outcome: 'yes' } });
  const venues = [venue('polymarket', 'p'), venue('kalshi', 'k')];
  const captured = { ...rows[5], provider: null, outcomes, venues };
  const freeze = createWormTournamentCatalog({ snapshot: { version: 'archive', markets: [captured] }, now: () => NOW });
  const compact = { ...captured, venues: [] };
  assert.deepEqual(freeze.filterEvent({ eventId: CRYPTO, markets: [compact] }).markets, [captured]);
  assert.deepEqual(freeze.withCapturedSettlement({ ...compact, provider: 'kalshi' }).venues, [venues[1]]);
  for (const mismatch of [
    { eventId: MEXICO },
    { state: 'open' },
    { outcomes: [{ ...outcomes[0], text: 'Different team' }, outcomes[1]] },
    { venues: [{ ...venues[0], marketKey: 'another-p', settlement: null }] },
    { venues: [{ ...venues[0], settlement: { state: 'settled', outcome: 'no' } }] },
    { provider: 'other' },
  ]) {
    const row = { ...compact, ...mismatch };
    assert.equal(freeze.withCapturedSettlement(row), row);
  }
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

test('frozen match results retain all three approved outcomes for Liga MX and Liga BetPlay', () => {
  const freeze = createWormTournamentCatalog({ snapshot: tournamentSnapshot, now: () => NOW });
  const cases = [
    ['G4qq8uDwY1XRYGa3mAivk6fqY3mWvmZePtbNvABv9KDL', 'mex.1', 'CF Cruz Azul', 'CD Guadalajara'],
    ['Aj9kb6uBty9nVg4CqKsbhm5L6jcpY8Q7QGDAuHzSKWLL', 'col.1', 'Atletico Nacional Medellin', 'CD Once Caldas'],
  ];
  for (const [eventId, league, home, away] of cases) {
    const card = freeze.soccerCard(eventId);
    assert.equal(card.league, league);
    assert.deepEqual(card.outcomes.map(({ role, title }) => [role, title]), [
      ['home', home], ['draw', 'Draw'], ['away', away],
    ]);
    const listed = freeze.list({ view: 'sports_events', sport: 'soccer', league }).markets
      .filter(row => row.eventId === eventId).map(row => row.id);
    assert.deepEqual(new Set(card.outcomes.map(row => row.marketId)), new Set(listed));
  }
  assert.equal(freeze.soccerCard('87bprkrxzPTDQ2dRawc51P6yj3i1icQSwxUfQzDQKqdG'), null);
  assert.equal(freeze.soccerCard(UNKNOWN), null);
});

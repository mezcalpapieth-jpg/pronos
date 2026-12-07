import test from 'node:test';
import assert from 'node:assert/strict';
import { WORM_CATEGORIES, classifyWormMarket, interleaveWormMarkets, resolveWormMarketLocation, toWormPronosCard } from './wormDiscovery.js';
import { extractMarketLocations } from '../../../src/lib/newsGeo.js';
import { marketInCategory, marketInGeo, marketInTopic, marketInWormTopic } from './pointsCategoryFilters.js';

// Minimal source-faithful rows from the archived public weather catalog fetched
// 2026-12-01 at /markets/?state=open&category=weather&limit=100. Coordinates for
// these first four cities come from Pronos newsGeo, not Worm coordinates.
const WEATHER = [
  { id: '8BXTPU2RQiKraYDXZsfYcF75KW72jvbh3Rh2pTTTfomG', title: '25°C or higher', eventTitle: 'Highest temperature in Mexico City on December 3?', city: 'Ciudad de México', country: 'MX' },
  { id: 'HWEQGhzaFF2gzD9HhVeDG6dmZEPBAiwsq2DnfrbbtLvh', title: '100mm+', eventTitle: 'Precipitation in London in November?', city: 'Londres', country: 'GB' },
  { id: 'EWw8JRcqVhqv9UMNA44kHcHQUiU2B1GSpBCVndf1Bwfe', title: '17°C or higher', eventTitle: 'Highest temperature in Toronto on December 3?', city: 'Toronto', country: 'CA' },
  { id: 'HGExfqTstdt34guqzyey8cYBKJFx7Gq6wVDjZY6VLUyJ', title: '29°C or higher', eventTitle: 'Highest temperature in Buenos Aires on December 3?', city: 'Buenos Aires', country: 'AR' },
];

// Source-faithful settlement-source paragraphs from the same raw listing (no
// market-detail request required). Station coordinates verified against NOAA's
// public stationinfo response on 2026-12-01, not asserted as city-center points.
const STATION_WEATHER = [
  { id: 'EjqehEy3hkSuVwjbnyymRWDU6UkJ6y1621HyNBVvFDV7', title: '56°F or higher', eventTitle: 'Highest temperature in Seattle on December 3?', city: 'Seattle', country: 'US', stationCode: 'KSEA', lat: 47.44467, lng: -122.31442,
    description: 'The resolution source for this market will be the routine observations for Seattle-Tacoma International Airport (KSEA) published here:\nhttps://aviationweather.gov/api/data/metar?ids=KSEA&format=raw&date=2026-12-04T11:00:00Z&hours=30' },
  { id: '5xMADoRsnee32y3mh7jHzaAJmExTcvR7KZvGLExRoj3', title: '64°F or higher', eventTitle: 'Highest temperature in San Francisco on December 3?', city: 'San Francisco', country: 'US', stationCode: 'KSFO', lat: 37.61961, lng: -122.36561,
    description: 'The resolution source for this market will be the routine observations for San Francisco International Airport (KSFO) published here:\nhttps://aviationweather.gov/api/data/metar?ids=KSFO&format=raw&date=2026-12-04T11:00:00Z&hours=30' },
  { id: 'AwP9mqNJi89TeXcKcGvYKeSc56F4DQbtbeCHUkJ37PWB', title: '50°F or higher', eventTitle: 'Highest temperature in Denver on December 3?', city: 'Denver', country: 'US', stationCode: 'KDEN', lat: 39.84657, lng: -104.65623,
    description: 'The resolution source for this market will be the routine observations for Denver International Airport (KDEN) published here:\nhttps://aviationweather.gov/api/data/metar?ids=KDEN&format=raw&date=2026-12-04T10:00:00Z&hours=30' },
  { id: 'ARTU2BMr4KbGgAinUpSVGPSduk1KXD5dEXPkQ8eEQFAQ', title: '33°C or higher', eventTitle: 'Highest temperature in Panama City on December 3?', city: 'Panama City', country: 'PA', stationCode: 'MPMG', lat: 8.967, lng: -79.555,
    description: 'The resolution source for this market will be the routine observations for Marcos A. Gelabert Intl Airport (MPMG) published here:\nhttps://aviationweather.gov/api/data/metar?ids=MPMG&format=raw&date=2026-12-04T08:00:00Z&hours=30' },
];

test('resolved Worm cards verify explicit outcomes at the primary venue', () => {
  const market = { id: 'settled-test', title: 'Archived market', state: 'resolved',
    provider: 'polymarket', lastTradePrice: '1' };
  const primary = { venue: 'polymarket', settlement: { state: 'settled', outcome: 'no' } };
  const secondary = { venue: 'drift', settlement: { state: 'settled', outcome: 'yes' } };
  const verified = toWormPronosCard({ ...market, venues: [primary, secondary] });
  assert.equal(verified.status, 'resolved');
  assert.equal(verified.resolvedOutcome, 'no');
  for (const venues of [
    [],
    [secondary],
    [primary, primary],
    [{ ...primary, settlement: { state: 'settling', outcome: 'no' } }],
    [{ ...primary, settlement: { state: 'settled', outcome: null } }],
  ]) {
    assert.equal(toWormPronosCard({ ...market, venues }).resolvedOutcome, null);
  }
  assert.equal(toWormPronosCard({ ...market, state: 'open', venues: [primary] }).resolvedOutcome, null);
  assert.equal(toWormPronosCard({ ...market, state: 'canceled', venues: [primary] }).status, null);
});

test('resolved Worm cards without a primary require exact linked venues and explicit unanimous results', () => {
  const market = { id: 'settled-test', title: 'Ganador', state: 'resolved',
    outcomes: [{ is_yes: true, text: 'RISE' }, { is_yes: false, text: 'Team Lynx' }], lastTradePrice: '1' };
  const first = { venue: 'polymarket', marketKey: 'exact-condition', settlement: { state: 'settled', outcome: 'yes' } };
  const second = { venue: 'kalshi', marketKey: 'exact-ticker', settlement: { state: 'settled', outcome: 'yes' } };
  assert.equal(toWormPronosCard({ ...market, venues: [first] }).resolvedOutcome, 'yes');
  assert.equal(toWormPronosCard({ ...market, venues: [first, second] }).resolvedOutcome, 'yes');
  for (const venues of [
    [first, { ...second, settlement: { state: 'settled', outcome: 'no' } }],
    [first, { ...second, settlement: null }],
    [first, first],
    [{ ...first, marketKey: null }],
  ]) assert.equal(toWormPronosCard({ ...market, venues }).resolvedOutcome, null);
});

test('uses Pronos categories and preserves weather, Other and raw provider category', () => {
  assert.deepEqual(new Set(WORM_CATEGORIES.map(value => value.providerCategory)),
    new Set(['sports', 'crypto', 'politics', 'finance', 'weather', 'tech', 'wtf']));
  const expected = { sports: 'deportes', crypto: 'crypto', politics: 'politica', finance: 'finanzas',
    weather: 'weather', entertainment: 'musica', ai: 'ai', tech: 'other', wtf: 'neta', science: 'other', unfamiliar: 'other' };
  for (const [providerCategory, category] of Object.entries(expected)) {
    const result = classifyWormMarket({ category: providerCategory }, { lang: 'en' });
    assert.equal(result.category, category);
    assert.equal(result.providerCategory, providerCategory);
    assert.ok(marketInCategory(result, category));
  }
  assert.equal(classifyWormMarket({ category: 'tech', title: 'OpenAI next model?' }).category, 'other');
  assert.equal(classifyWormMarket({ category: 'tech' }, { lang: 'en' }).categoryLabel, 'Other');
  assert.equal(WORM_CATEGORIES.find(category => category.providerCategory === 'tech').label.en, 'Technology');
  assert.equal(classifyWormMarket({ category: 'weather' }, { lang: 'en' }).categoryLabel, 'Weather');
  assert.equal(classifyWormMarket({ category: 'wtf' }).categoryLabel, 'Neta?');
  assert.equal(marketInCategory(classifyWormMarket({ category: 'tech' }), 'neta'), false);
  assert.equal(classifyWormMarket({ category: 'unknown' }, { lang: 'en' }).categoryLabel, 'Other');
  assert.equal(WORM_CATEGORIES.find(category => category.providerCategory === 'weather').tKey, 'points.topic.weather');
  assert.ok(marketInTopic(classifyWormMarket({ category: 'weather' }), 'weather'));
});

test('recognizes esports by provider metadata or the official league artwork', () => {
  const logo = 'https://cdn.worm.wtf/events/logos/esports/cs2.png';
  for (const context of [{ sport: 'esports' }, { eventLogo: logo }]) {
    const card = toWormPronosCard({ id: 'cs2-test', category: 'sports', title: 'CS2 event', ...context });
    assert.equal(card.sport, 'esports');
    assert.equal(card.category, 'esports');
    assert.ok(marketInCategory(card, 'esports'));
    assert.equal(marketInCategory(card, 'deportes'), false);
    assert.equal(marketInTopic(card, 'deportes'), false);
  }
  assert.equal(classifyWormMarket({ category: 'sports', logo: logo.replace('cdn.worm.wtf', 'cdn.worm.wtf.example.org') }).category, 'deportes');
});

test('routes Worm entertainment contracts and their children to one matching topic', () => {
  const fixtures = [
    { eventTitle: 'Oscars 2027: Best Picture Nominations', title: 'The Odyssey', topic: 'cine' },
    { title: 'Will Tom Holland receive an Oscar nomination?', topic: 'cine' },
    { title: 'What will be the #2 global Netflix show this week?', topic: 'tv' },
    { eventTitle: 'Golden Globes 2027: Best Performance in Stand-Up Comedy on Television Nominees', title: 'Nominee', topic: 'tv' },
    { eventTitle: 'Grammys 2027: Album of the Year Winner', title: 'Taylor Swift', topic: 'musica' },
    { title: 'Grammy Winner: Songwriter Of The Year, Non-Classical', topic: 'musica' },
    { title: 'Bad Bunny Streams in 2026', topic: 'musica' },
    { eventTitle: 'NITROUS: First Week Album Equivalent Units', title: '50k or more', topic: 'musica' },
    { eventId: 'CJq6N5pGfXxWdKXWpfujF6qnUcid6zxKwEbQJUDSoS6H', eventTitle: 'NITROUS · Features', title: 'SZA', topic: 'musica' },
    { title: 'Olivia Rodrigo: Highest daily view count (November 30, 2026 - December 6, 2026)', topic: 'farandula' },
    { title: 'Dune: Part Three: Rotten Tomatoes score', topic: 'cine' },
    { title: "Will Max Martin attend Taylor Swift's wedding?", topic: 'farandula' },
  ];
  for (const [index, { topic, ...fixture }] of fixtures.entries()) {
    const card = toWormPronosCard({ id: `entertainment-${index}`, category: 'wtf', ...fixture });
    assert.equal(card.providerCategory, 'wtf');
    assert.equal(card.categoryLabel, 'Entretenimiento');
    assert.ok(marketInCategory(card, 'musica'));
    assert.deepEqual(card.topicTags, [topic]);
    assert.ok(marketInTopic(card, topic));
    assert.equal(marketInCategory(card, 'neta'), false);
  }
});

test('keeps unspecified provider entertainment in its category without assigning a topic', () => {
  const market = classifyWormMarket({ category: 'entertainment', title: 'Will it happen by December 31?' });
  assert.ok(marketInCategory(market, 'musica'));
  assert.deepEqual(market.topicTags, []);
});

test('keeps unusual WTF contracts in Neta and respects other upstream categories', () => {
  for (const title of [
    'Will the US confirm that aliens exist before 2027?',
    'Will Oscar Isaac testify at trial?',
    'Will Oscar López run for governor?',
    'Skin cancer vaccine FDA approved by December 31, 2027?',
  ]) {
    const market = classifyWormMarket({ category: 'wtf', title, catalogTag: 'pop-culture' });
    assert.ok(marketInCategory(market, 'neta'));
    assert.equal(marketInTopic(market, 'farandula'), false);
  }
  const politics = classifyWormMarket({ category: 'politics', title: 'Will Taylor Swift mention the Oscars in her endorsement?' });
  assert.ok(marketInCategory(politics, 'politica'));
});

test('uses the child resolution clause to verify the artist and album of a Features event', () => {
  for (const artist of ['Doja Cat', 'Ken Carson', 'Swae Lee']) {
    const description = `If ${artist} is featured on the album NITROUS, then the market resolves to Yes.\n\nResolution source: Spotify (https://open.spotify.com/).`;
    const market = { id: artist, category: 'wtf', eventTitle: 'NITROUS · Features', title: artist, description };
    const card = toWormPronosCard(market);
    assert.ok(marketInCategory(card, 'musica'));
    assert.deepEqual(card.topicTags, ['musica']);
    assert.equal(marketInCategory(card, 'neta'), false);

    for (const invalid of [
      { description: '' },
      { description: `${artist} is featured on the album NITROUS.` },
      { title: 'Unknown Artist' },
      { eventTitle: 'Another Album · Features' },
      { eventTitle: 'NITROUS · Release' },
    ]) {
      assert.ok(marketInCategory(classifyWormMarket({ ...market, ...invalid }), 'neta'));
    }
  }
});

test('maps four explicit weather subjects to approximate existing city centroids', () => {
  for (const row of WEATHER) {
    const result = resolveWormMarketLocation({ ...row, category: 'weather' });
    assert.equal(result.status, 'verified');
    assert.equal(result.location.name, row.city);
    assert.equal(result.location.country, row.country);
    assert.equal(result.location.granularity, 'city');
    assert.equal(result.location.source, 'worm_event_weather_subject');
    assert.equal(result.location.sourceField, 'eventTitle');
    assert.equal(result.location.approximate, true);
    assert.ok(Number.isFinite(result.location.lat) && Number.isFinite(result.location.lng));
  }
  const mexico = toWormPronosCard({ ...WEATHER[0], category: 'weather' });
  assert.equal(mexico.category, 'weather');
  assert.equal(mexico.locationLabel, 'Ciudad de México');
  assert.ok(marketInGeo(mexico, 'mexico'));
  assert.equal(extractMarketLocations(mexico)[0].source, 'worm_event_weather_subject');
});

test('maps four further weather subjects only with named, official settlement station corroboration', () => {
  for (const row of STATION_WEATHER) {
    const result = resolveWormMarketLocation({ ...row, category: 'weather' });
    assert.equal(result.status, 'verified');
    assert.equal(result.location.name, row.city);
    assert.equal(result.location.country, row.country);
    assert.equal(result.location.stationCode, row.stationCode);
    assert.equal(result.location.lat, row.lat);
    assert.equal(result.location.lng, row.lng);
    assert.equal(result.location.source, 'worm_event_weather_station');
    assert.equal(result.location.evidenceSourceField, 'description');
    assert.equal(result.location.coordinateGranularity, 'weather_station');
    assert.equal(result.location.coordinateVerifiedAt, '2026-12-01');
    assert.equal(result.location.approximate, true);
    assert.equal(new URL(result.location.coordinateSource).hostname, 'aviationweather.gov');
    const card = toWormPronosCard({ ...row, category: 'weather' });
    assert.equal(extractMarketLocations(card)[0].stationCode, row.stationCode);
  }
  const panama = STATION_WEATHER[3];
  const rulesOnly = resolveWormMarketLocation({ category: 'weather', eventTitle: panama.eventTitle, rules: [panama.description] });
  assert.equal(rulesOnly.location.country, 'PA');
  assert.equal(rulesOnly.location.region, 'latam');
  assert.equal(rulesOnly.location.evidenceSourceField, 'rules');
  assert.equal(resolveWormMarketLocation({ ...STATION_WEATHER[0], category: 'sports' }).status, 'unknown');
});

test('rejects ambiguous Panama, arbitrary station mentions, lookalike sources and conflicting stations', () => {
  const panama = STATION_WEATHER[3];
  for (const description of [
    '', 'A station called Marcos A. Gelabert Intl Airport (MPMG) is in Panama.',
    'https://aviationweather.gov/api/data/metar?ids=MPMG',
    panama.description.replace('MPMG&format', 'KECP&format'),
    panama.description.replace('aviationweather.gov/', 'aviationweather.gov.example.org/'),
    panama.description.replace('https://aviationweather.gov/', 'https://example.org@aviationweather.gov/'),
    panama.description.replace('ids=MPMG&format', 'ids=MPMG&ids=KECP&format'),
    panama.description.replace('ids=MPMG&format', 'ids=MPMG,KECP&format'),
    panama.description.replace('Marcos A. Gelabert Intl Airport', 'Northwest Florida Beaches International Airport'),
    `${panama.description}\n${STATION_WEATHER[0].description}`,
  ]) {
    assert.equal(resolveWormMarketLocation({ ...panama, category: 'weather', description }).status, 'unknown');
  }
  assert.equal(resolveWormMarketLocation({ ...panama, category: 'weather', eventTitle: 'Highest temperature in Panama City, Florida on December 3?' }).status, 'unknown');
  assert.equal(resolveWormMarketLocation({ ...panama, category: 'weather', description: null,
    venues: [{ venue: 'MPMG', rules: [panama.description] }] }).status, 'unknown');
});

test('global weather and resolution-source references remain unmapped', () => {
  const global = { condition_id: '2Y4XAqtQE2EMpzaCrVf6gcKHtHLChjDhCHFCYesPNMSd', title: 'more than 13', category: 'weather',
    event: { title: 'How many 5.5 or above earthquakes worldwide November 30 - December 6?' },
    description: 'Resolution source: United States Geological Survey (USGS), Washington.' };
  const card = toWormPronosCard(global);
  assert.equal(card.category, 'weather');
  assert.equal(card.geoReason, 'global_market');
  assert.deepEqual(card.geoLocations, []);
  assert.deepEqual(card.geoTags, []);
  assert.equal(resolveWormMarketLocation({ category: 'weather', title: '25°C or higher', description: 'A weather station in London.' }).status, 'unknown');
});

test('never infers venue or country from a team, league, politics, financial venue or broad title', () => {
  for (const row of [
    { category: 'sports', title: 'Mexico vs United States', sport: 'soccer', league: 'liga-mx' },
    { category: 'sports', title: 'London vs Toronto', homeName: 'Arsenal', venues: [{ venue: 'polymarket' }] },
    { category: 'politics', title: 'China (5+ times)', eventTitle: 'What will Trump say during the TSMC Arizona groundbreaking?',
      description: 'An event in Phoenix, Arizona; mentions Taiwan and China.' },
    { category: 'politics', title: 'Will Iran sign a ceasefire?' },
    { category: 'crypto', title: 'Bitcoin in Mexico City this month', venue: 'London' },
    { category: 'finance', title: 'United States GDP release' },
  ]) assert.equal(resolveWormMarketLocation(row).status, 'unknown');
});

test('does not turn unsupported, ambiguous or competing weather city names into countries', () => {
  for (const city of ['Panama City', 'Seattle', 'Denver', 'San Francisco', 'London and Toronto', 'Jalisco', 'Paris']) {
    const result = resolveWormMarketLocation({ category: 'weather', eventTitle: `Highest temperature in ${city} on December 3?` });
    assert.equal(result.status, 'unknown');
    assert.equal(result.location, null);
  }
  const conflicting = resolveWormMarketLocation({ category: 'weather', title: 'Highest temperature in Toronto on December 3?',
    eventTitle: 'Highest temperature in London on December 3?' });
  assert.equal(conflicting.reason, 'ambiguous_weather_subject');
});

test('accepts explicit bounded provider coordinates and known structured city or country', () => {
  const point = resolveWormMarketLocation({ geography: { latitude: '51.5', longitude: '-0.12', city: 'London', countryCode: 'GB' } });
  assert.equal(point.location.source, 'worm_provider_coordinates');
  assert.equal(point.location.approximate, false);
  assert.equal(point.location.lat, 51.5);
  const city = resolveWormMarketLocation({ geography: { city: 'London', countryCode: 'GB' } });
  assert.equal(city.location.source, 'worm_provider_city');
  assert.equal(city.location.approximate, true);
  const country = resolveWormMarketLocation({ category: 'politics', geography: { country: 'Mexico' } });
  assert.equal(country.location.country, 'MX');
  assert.equal(country.location.granularity, 'country');
  assert.equal(country.location.approximate, true);
  assert.equal(country.location.source, 'worm_provider_country');
  const event = resolveWormMarketLocation({ category: 'sports', event: { venue: { city: 'Toronto', country: 'CA' } } });
  assert.equal(event.location.name, 'Toronto');
  assert.equal(event.location.sourceField, 'event.venue');
});

test('rejects invalid coordinates, conflicting structured fields and unsupported country centroids', () => {
  for (const geography of [{ latitude: '', longitude: '' }, { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 181 }, { latitude: null, longitude: -20 },
    { latitude: true, longitude: false }, { city: 'London' }, { country: 'ZZ' },
    { city: 'London', country: 'MX' }, { country: 'Trump visited Mexico' }]) {
    assert.equal(resolveWormMarketLocation({ geography }).status, 'unknown');
  }
  const conflict = resolveWormMarketLocation({ geography: { latitude: 10, longitude: 20 },
    location: { latitude: 30, longitude: 40 } });
  assert.equal(conflict.reason, 'ambiguous_provider_location');
});

test('retains provider identity and context without inventing odds, trades, schedule or volume', () => {
  const market = { condition_id: WEATHER[0].id, category: 'weather', title: WEATHER[0].title,
    event: { title: WEATHER[0].eventTitle }, last_trade_price: null, resolutionAt: '2026-12-04T00:00:00Z' };
  const card = toWormPronosCard(market);
  assert.equal(card.id, market.condition_id);
  assert.equal(card.source, 'worm');
  assert.equal(card.surface, 'worm');
  assert.equal(card.readOnly, true);
  assert.equal(card.executionReady, false);
  assert.equal(card.title, market.title);
  assert.ok(card.displayTitle.includes(WEATHER[0].eventTitle));
  assert.equal(card.probability, null);
  assert.equal(card.prices, null);
  assert.equal(card.priceSource, null);
  assert.equal(card.resolutionAt, market.resolutionAt);
  assert.equal(card.endTime, null);
  const endAt = '2026-12-03T22:00:00Z';
  assert.equal(toWormPronosCard({ ...market, endAt }).endTime, endAt);
  assert.equal(Object.hasOwn(card, 'startTime'), false);
  assert.equal(Object.hasOwn(card, 'volume'), false);
  for (const invalid of ['', 'NaN', '-0.1', '1.1', '50%', '1e-2']) {
    assert.equal(toWormPronosCard({ ...market, last_trade_price: invalid }).lastTradePrice, null);
  }
  const quoted = toWormPronosCard({ ...market, last_trade_price: '0.255000' });
  assert.equal(quoted.lastTradePrice, '0.255000');
  assert.equal(quoted.probability, null);
  assert.equal(quoted.probabilityYes, null);
  assert.equal(quoted.probabilityNo, null);
  assert.equal(quoted.priceSource, 'worm_last_trade');
  const normalized = toWormPronosCard({ ...market, probabilityYes: 0.25, probabilityNo: 0.75 });
  assert.equal(normalized.probabilityYes, 0.25);
  assert.equal(normalized.probabilityNo, 0.75);
  assert.equal(normalized.lastTradePrice, null);
  assert.equal(normalized.priceSource, 'worm_normalized_probability');
  const unverified = toWormPronosCard({ ...market, last_trade_price: '0.5', probabilityYes: null });
  assert.equal(unverified.probabilityYes, null);
  assert.equal(toWormPronosCard({ title: 'Missing ID' }), null);
});

test('native feed cards keep source titles, localize outcomes, and use only available side prices', () => {
  const original = {
    ...WEATHER[0],
    id: 'example',
    category: 'weather',
    title: '25°C or higher',
    state: 'open',
    probabilityNo: 0.75,
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
    translations: { es: {
      title: '25°C o más',
      eventTitle: 'Temperatura máxima en Ciudad de México',
      outcomes: [{ is_yes: true, text: 'Sí' }],
    } },
  };
  const card = toWormPronosCard(original);
  assert.equal(card.title, original.title);
  assert.equal(card.displayTitle, 'Temperatura máxima en Ciudad de México · 25°C o más');
  assert.deepEqual(card.outcomes, ['Sí', 'No']);
  assert.deepEqual(card.prices, [null, 0.75]);
  assert.equal(card.status, 'active');
  assert.equal(card.executionReady, false);
  assert.ok(card.categoryTags.includes('mexico'));
  assert.ok(toWormPronosCard(original, { lang: 'en' }).displayTitle.endsWith(original.title));
});

test('native browse keeps each source ordered while including external rows before the end', () => {
  assert.deepEqual(interleaveWormMarkets([1, 2, 3, 4, 5], ['a', 'b', 'c', 'd']), [1, 2, 'a', 3, 4, 'b', 5, 'c', 'd']);
  assert.deepEqual(interleaveWormMarkets([], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(interleaveWormMarkets([1, 2, 3], []), [1, 2, 3]);
});

test('regional Worm cards keep the original political or economic subject and the primary category', () => {
  const examples = [
    ['politics', 'Campeche Governor Election Winner', 'mexico', 'politica'],
    ['politics', 'Baja California Sur Congress Election Winner', 'mexico', 'politica'],
    ['politics', 'Claudia Sheinbaum out as President of Mexico by December 31?', 'mexico', 'politica'],
    ['politics', 'US strike on Mexico by December 31?', 'mexico', 'politica'],
    ['politics', 'Venezuela leader end of 2026?', 'latam', 'politica'],
    ['politics', "Who will be the next President of Brazil's Chamber of Deputies?", 'latam', 'politica'],
    ['finance', 'Central Bank of Colombia decision in December', 'latam', 'finanzas'],
    ['finance', 'Mexico Nominal GDP in 2026', 'mexico', 'finanzas'],
  ];
  for (const [category, eventTitle, region, primary] of examples) {
    const card = toWormPronosCard({ id: 'some-id', title: 'Market outcome', eventTitle, category,
      translations: { es: { eventTitle: 'Título traducido sin el lugar original' } } });
    assert.equal(card.eventLabel, 'Título traducido sin el lugar original');
    assert.equal(card.category, primary);
    assert.ok(marketInCategory(card, 'mexico'));
    assert.ok(marketInGeo(card, region));
    assert.equal(marketInGeo(card, region === 'mexico' ? 'latam' : 'mexico'), false);
    assert.deepEqual(card.geoLocations, []);
  }
});

test('regional membership rejects incidental country names, false artwork, and conflicting geography', () => {
  const examples = [
    { category: 'politics', eventTitle: 'New Mexico Governor Election Winner' },
    { category: 'politics', eventTitle: 'Will the New York Governor meet the President of Mexico?' },
    { category: 'politics', eventTitle: 'What race or ethnicity will the 2028 presidential winner identify as?', title: 'Latin American' },
    { category: 'politics', eventTitle: 'Campeche Governor Election Winner', geography: { countryCode: 'US' } },
    { category: 'sports', eventTitle: 'Cruz Azul vs. Toluca', eventLogo: 'https://cdn.worm.wtf.example.org/events/logos/sports/ligamx.png' },
    { category: 'sports', eventTitle: 'Liga MX TV ratings?', sport: 'soccer', league: 'mex.1' },
    { category: 'sports', eventTitle: 'Cruz Azul vs. Toluca', sport: 'soccer', league: 'mex.1', eventLogo: 'https://cdn.worm.wtf/events/logos/sports/epl.png' },
  ];
  for (const example of examples) {
    const card = toWormPronosCard({ id: 'some-id', title: 'Market outcome', ...example });
    assert.deepEqual(card.geoTags, [], example.eventTitle);
  }
  for (const scope of [{ sport: 'soccer', league: 'mex.1' }, { eventLogo: 'https://cdn.worm.wtf/events/logos/sports/ligamx.png' }]) {
    const card = toWormPronosCard({ id: 'some-id', title: 'Cruz Azul', category: 'sports', eventTitle: 'Cruz Azul vs. Toluca', ...scope });
    assert.ok(marketInCategory(card, 'mexico'));
    assert.ok(marketInTopic(card, 'deportes'));
    assert.deepEqual(card.geoTags, ['mexico']);
  }
});


test('Latam soccer uses the scoped fixture region when Worm omits individual league metadata', () => {
  const market = { id: 'soccer', title: 'River Plate', eventTitle: 'River Plate vs. Independiente',
    category: 'sports', sport: 'soccer', catalogGeo: 'latam' };
  const card = toWormPronosCard(market);
  assert.ok(marketInCategory(card, 'mexico') && marketInTopic(card, 'deportes'));
  assert.deepEqual(card.geoTags, ['latam']);
  assert.deepEqual(toWormPronosCard({ ...market, eventTitle: 'Soccer TV ratings' }).geoTags, []);
  assert.deepEqual(toWormPronosCard({ ...market, league: 'eng.1' }).geoTags, []);
});

test('Mexico election topics keep both regional election titles and exclude unrelated political issues', () => {
  const examples = [
    ['Campeche Governor Election Winner', true],
    ['Campeche Congress Election Winner', true],
    ['Campeche Governor winner?', true],
    ['New Mexico Governor Election Winner', false],
    ['Venezuela presidential election in 2026?', false],
    ['US strike on Mexico by December 31?', false],
    ['Claudia Sheinbaum out as President of Mexico by December 31?', false],
  ];
  for (const [eventTitle, expected] of examples) {
    const card = toWormPronosCard({ id: 'some-id', category: 'politics', title: 'Market outcome', eventTitle });
    assert.equal(marketInWormTopic(card, { tag: 'mexico-election' }), expected, eventTitle);
  }
});

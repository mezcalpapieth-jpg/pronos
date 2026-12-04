import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getWormWeatherCity,
  groupWormWeatherCards,
  groupWormWeatherDays,
  initialWormWeatherDay,
  wormWeatherDayLabel,
} from './wormWeatherCities.js';

const mexico = { country: 'MX', name: 'Ciudad de México', granularity: 'city', lat: 19.43, lng: -99.13 };
const weather = (id, fields = {}) => ({
  id, source: 'worm', category: 'weather', categoryLabel: 'Clima', geoStatus: 'verified', geoLocations: [mexico],
  ...fields,
});

test('one city card compacts multiple dates without changing the order of other markets', () => {
  const local = { id: 21, source: 'points', category: 'weather' };
  const soccer = { id: 'soccer', source: 'worm', category: 'deportes' };
  const denver = weather('denver', {
    geoLocations: [{ country: 'US', name: 'Denver', granularity: 'city' }],
  });
  const result = groupWormWeatherCards([
    local,
    weather('max-2-dec', { resolutionAt: '2026-12-02T18:00:00Z' }),
    soccer,
    weather('max-3-dec', {
      resolutionAt: '2026-12-03T18:00:00Z',
      geoLocations: [{ ...mexico, name: 'Mexico City' }],
    }),
    denver,
  ]);
  assert.deepEqual(result.map(market => market.id), [21, 'worm-weather-city-mx-mexico-city', 'soccer', 'worm-weather-city-us-denver']);
  assert.equal(result[1].marketCount, 2);
  assert.equal(result[1].displayTitle, 'Ciudad de México');
  assert.equal(result[1].geoLocations.length, 1);
  assert.equal(getWormWeatherCity(weather('en'), 'en').name, 'Mexico City');
});

test('city cards prefer the published observation for today, then the earliest upcoming date', () => {
  const title = day => `Highest temperature in Mexico City on December ${day}, 2026?`;
  const contract = (id, day, state = 'open') => weather(id, { eventTitle: title(day), state, contractTitle: '24°C' });
  const now = Date.parse('2026-12-05T03:00:00Z'); // Still December 4 in CDMX.
  const yesterday = { ...contract('yesterday', 3), resolutionAt: '2026-12-05T05:30:00Z' };
  const future = contract('later', 6);
  const tomorrow = contract('tomorrow', 5);
  const today = { ...contract('today', 4), resolutionAt: '2026-12-05T18:00:00Z' };

  const [sampled] = groupWormWeatherCards([future, yesterday, tomorrow, today], 'es', now);
  assert.equal(sampled.sample.id, 'today');
  assert.equal(sampled.sampleDay, '2026-12-04');

  const [next] = groupWormWeatherCards([future, yesterday, tomorrow, contract('closed', 4, 'closed')], 'es', now);
  assert.equal(next.sample.id, 'tomorrow');

  assert.equal(groupWormWeatherCards([yesterday], 'es', now)[0].sample, null);
});

test('weather without a verified city uses its individual market card', () => {
  const country = weather('national', { geoLocations: [{ ...mexico, granularity: 'country' }] });
  const unknown = weather('global', { geoStatus: 'unknown', geoLocations: [] });
  assert.deepEqual(groupWormWeatherCards([country, unknown]), [country, unknown]);
});

test('city hub preserves contract IDs and event identity, and distinguishes closing and resolution days', () => {
  const eveningClose = { id: 'a', eventId: 'rain', eventLabel: 'Rainfall', contractTitle: '10 mm',
    endAt: '2026-12-03T02:30:00Z', resolutionAt: '2026-12-04T12:00:00Z' };
  const secondClose = { ...eveningClose, id: 'b', contractTitle: 'More than 10 mm' };
  const sameTitleButDifferentEvent = { ...eveningClose, id: 'c', eventId: 'rain-b' };
  const scheduled = { id: 'd', eventId: 'rain', contractTitle: '15 mm', resolutionAt: '2026-12-03T02:30:00Z' };
  const unknown = { id: 'e', contractTitle: 'Event without a date' };
  const days = groupWormWeatherDays([unknown, scheduled, eveningClose, secondClose, sameTitleButDifferentEvent, eveningClose]);

  assert.deepEqual(days.map(day => day.id), ['close-2026-12-02', 'resolution-2026-12-02', 'undated']);
  assert.deepEqual(days[0].events.map(event => [event.id, event.markets.map(market => market.id)]),
    [['rain', ['a', 'b']], ['rain-b', ['c']]]);
  assert.match(wormWeatherDayLabel(days[0], 'es'), /Cierre/);
  assert.match(wormWeatherDayLabel(days[1], 'es'), /Resolución prevista/);
  assert.equal(initialWormWeatherDay(days, Date.parse('2026-12-01T12:00:00Z')).id, 'close-2026-12-02');
  assert.equal(initialWormWeatherDay(days, Date.parse('2026-12-04T12:00:00Z')).id, 'undated');
});

test('published temperature observation dates stay distinct from market closing and resolution', () => {
  const eventTitle = 'Highest temperature in Mexico City on December 3?';
  const eventLogo = 'https://cdn.worm.wtf/events/logos/margin_highest-temperature-in-mexico-city-on-december-3-2026.jpg';
  const days = groupWormWeatherDays([
    { id: 'a', eventTitle, eventLogo, resolutionAt: '2026-12-04T12:00:00Z' },
    { id: 'b', eventTitle, eventLogo, endAt: '2026-12-03T02:30:00Z' },
    { id: 'c', eventTitle: 'Highest temperature in Mexico City on December 4, 2026?' },
    { id: 'd', eventTitle, eventLogo: eventLogo.replace('december-3-', 'december-4-') },
    { id: 'e', eventTitle: 'Highest temperature in Mexico City on February 30, 2026?' },
  ]);
  assert.deepEqual(days.map(day => day.id), ['close-2026-12-02', 'observation-2026-12-03', 'observation-2026-12-04', 'undated']);
  assert.match(wormWeatherDayLabel(days[1], 'es'), /Fecha de observación/);
  assert.deepEqual(days[3].events.map(event => event.id), ['market-d', 'market-e']);
});

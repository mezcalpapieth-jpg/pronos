import assert from 'node:assert/strict';
import test from 'node:test';
import { wormHotChartMarkets, wormHotSlides } from './wormHotSlides.js';
import { orderWormTrendingCards } from './wormTrending.js';

const EVENT = '7'.repeat(32);
const OTHER_EVENT = '8'.repeat(32);
const NOW = Date.parse('2026-12-08T16:00:00Z');

function card(index, options = {}) {
  const id = 'a'.repeat(31) + '23456789BCDEFGHJK'[index];
  return { id, source: 'worm', state: 'open', category: 'deportes', title: 'Market ' + index, ...options };
}

test('carousel follows the pinned, category-capped home order without duplicating parents', () => {
  const parent = { source: 'worm', category: 'politics', wormEventId: EVENT,
    contracts: [card(0, { eventId: EVENT, eventTitle: 'Election?' })] };
  const duplicate = { ...parent, contracts: [card(1, { eventId: EVENT, eventTitle: 'Election?' })] };
  const regular = Array.from({ length: 10 }, (_, index) => card(index + 2));
  const other = [card(12, { category: 'finance' }), card(13, { category: 'clima' }), card(14, { category: 'esports' })];
  const cards = [...regular, parent, duplicate, { ...card(15), source: 'points' }, ...other];
  const ordered = orderWormTrendingCards(cards, [], [{ kind: 'event', id: EVENT }]);
  const slides = wormHotSlides(ordered);
  assert.equal(slides[0].path, '/markets/external/event/' + EVENT);
  assert.equal(slides.filter(slide => slide.eventId === EVENT).length, 1);
  assert.equal(slides.length, 8);
  assert.ok(slides.filter(slide => slide.artwork.category === 'deportes').length <= 5);
  assert.ok(slides.every(slide => slide.artwork.source === 'worm'));
});

test('one distinct child never supplies a parent chart and exact detail enriches it', () => {
  const child = card(0, { eventId: EVENT, eventTitle: '¿Quién gana?', title: 'Local', lastTradePrice: '0.2' });
  const [slide] = wormHotSlides([{ source: 'worm', wormEventId: EVENT, contracts: [child] }]);
  assert.deepEqual(wormHotChartMarkets(slide, undefined, NOW), []);
  const high = card(1, { eventId: EVENT, lastTradePrice: '0.6' });
  const expired = card(2, { eventId: EVENT, lastTradePrice: '0.9', endAt: '2026-12-08T15:00:00Z' });
  const unrelated = card(3, { eventId: OTHER_EVENT, lastTradePrice: '0.94' });
  assert.deepEqual(wormHotChartMarkets(slide, { markets: [child, high, expired, unrelated] }, NOW), [high, child]);
  assert.deepEqual(wormHotChartMarkets(slide, { markets: [] }, NOW), []);
});

test('true single-contract questions open directly and combined weather/Oscar cards use one real parent', () => {
  const standalone = card(0, { eventId: EVENT, eventTitle: 'Market 0' });
  const weather = card(1, { eventId: EVENT, eventTitle: 'Weather today', title: 'Weather today' });
  const first = card(2, { eventId: OTHER_EVENT, eventTitle: 'Best picture' });
  const second = card(3, { eventId: EVENT, eventTitle: 'Best actress' });
  const [marketSlide, weatherSlide, oscarSlide] = wormHotSlides([
    standalone,
    { source: 'worm', category: 'weather', weatherCity: 'mx-mexico-city', sample: weather },
    { source: 'worm', category: 'farandula', oscarsYear: 2027, wormEventId: OTHER_EVENT, contracts: [first, second] },
  ]);
  assert.equal(marketSlide.path, '/markets/external/' + standalone.id);
  assert.equal(wormHotChartMarkets(marketSlide, undefined, NOW).length, 1);
  assert.equal(weatherSlide.title, 'Weather today');
  assert.equal(wormHotChartMarkets(weatherSlide, undefined, NOW).length, 1);
  assert.equal(oscarSlide.path, '/markets/external/event/' + OTHER_EVENT);
  assert.deepEqual(oscarSlide.markets.map(market => market.id), [first.id]);
});

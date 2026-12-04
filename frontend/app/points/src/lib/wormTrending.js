import { getWormWeatherCity } from './wormWeatherCities.js';

export function orderWormTrendingCards(cards, markets, pins) {
  const priority = new Map(pins.map(({ kind, id }, index) => [`${kind}:${id}`, index]));
  const rank = market => market?.source === 'worm' ? Math.min(
    priority.get(`market:${market.id}`) ?? Infinity,
    priority.get(`event:${market.eventId}`) ?? Infinity,
  ) : Infinity;
  const cityRanks = new Map();
  for (const market of markets) {
    const position = rank(market);
    if (!Number.isFinite(position)) continue;
    const city = getWormWeatherCity(market);
    if (city) cityRanks.set(city.slug, Math.min(cityRanks.get(city.slug) ?? Infinity, position));
  }

  const featured = [];
  const categories = new Map();
  for (const card of cards) {
    const position = card.weatherCity ? cityRanks.get(card.weatherCity) ?? Infinity
      : card.contracts ? Math.min(...card.contracts.map(rank)) : rank(card);
    if (Number.isFinite(position)) {
      featured.push({ card, position });
    } else {
      const key = card.category || 'other';
      if (!categories.has(key)) categories.set(key, []);
      categories.get(key).push(card);
    }
  }

  const maxPerCategory = 5;
  const order = [];
  const totals = new Map();
  function add(card) {
    const key = card.category || 'other';
    const count = totals.get(key) ?? 0;
    if (count >= maxPerCategory) return;
    totals.set(key, count + 1);
    order.push(card);
  }
  featured.sort((a, b) => a.position - b.position).forEach(({ card }) => add(card));
  for (let index = 0; index < maxPerCategory; index += 1) {
    for (const bucket of categories.values()) {
      if (bucket[index]) add(bucket[index]);
    }
  }
  return order;
}

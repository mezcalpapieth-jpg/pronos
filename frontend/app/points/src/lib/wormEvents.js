import { validWormEventId } from '../../../src/lib/wormRoutes.js';

export function groupWormEventCards(markets) {
  const events = new Map();
  const cards = [];
  for (const market of markets) {
    const title = market.eventLabel || market.eventTitle;
    if (market.source !== 'worm' || !validWormEventId(market.eventId) || !title) {
      cards.push(market);
      continue;
    }
    let event = events.get(market.eventId);
    if (!event) {
      event = {
        id: `worm-event-${market.eventId}`,
        wormEventId: market.eventId,
        source: 'worm',
        category: market.category,
        categoryLabel: market.categoryLabel,
        displayTitle: title,
        question: title,
        sport: market.sport,
        contracts: [],
      };
      events.set(market.eventId, event);
      cards.push(event);
    }
    event.contracts.push(market);
  }
  return cards.map(card => {
    if (card.contracts?.length === 1 && card.wormEventId && card.category !== 'deportes' && card.category !== 'esports'
      && card.displayTitle === card.contracts[0].contractTitle) return card.contracts[0];
    return card;
  });
}

export function wormEventSchedule(contracts) {
  const startDates = new Set(contracts.map(market => market.startAt).filter(value => Number.isFinite(Date.parse(value))));
  const startAt = startDates.size === 1 ? [...startDates][0] : null;
  const startAtSource = contracts.some(market => market.startAt === startAt && market.startAtSource === 'original_schedule')
    ? 'original_schedule' : null;
  const endAt = contracts.map(market => market.endAt).filter(value => Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return { startAt, startAtSource, endAt };
}

export function formatWormEventDate(value, lang) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-MX', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
  }).format(new Date(value));
}

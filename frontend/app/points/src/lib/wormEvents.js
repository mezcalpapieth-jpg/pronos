import { validWormEventId } from '../../../src/lib/wormRoutes.js';
import { wormOscarsCatalogYear, wormOscarsTitle, wormOscarsYear } from './wormOscars.js';

export function groupWormEventCards(markets) {
  const events = new Map();
  const cards = [];
  const oscarsYear = wormOscarsCatalogYear(markets.filter(market => market.source === 'worm'));
  for (const market of markets) {
    const awardYear = market.source === 'worm' ? wormOscarsYear(market, oscarsYear) : null;
    const title = awardYear ? wormOscarsTitle(awardYear, 'es') : market.eventLabel || market.eventTitle;
    if (market.source !== 'worm' || !validWormEventId(market.eventId) || !title) {
      cards.push(market);
      continue;
    }
    const groupId = awardYear ? `oscars-${awardYear}` : market.eventId;
    let event = events.get(groupId);
    if (!event) {
      event = {
        id: `worm-event-${groupId}`,
        wormEventId: market.eventId,
        ...(awardYear ? { oscarsYear: awardYear } : {}),
        source: 'worm',
        category: market.category,
        categoryLabel: market.categoryLabel,
        displayTitle: title,
        question: title,
        sport: market.sport,
        contracts: [],
      };
      events.set(groupId, event);
      cards.push(event);
    }
    event.contracts.push(market);
  }
  return cards.map(card => {
    if (card.contracts?.length === 1 && card.wormEventId && !card.oscarsYear && card.category !== 'deportes' && card.category !== 'esports'
      && card.displayTitle === card.contracts[0].contractTitle) return card.contracts[0];
    return card;
  });
}

function isResolvedWormMarket(market) {
  return market.source === 'worm' && market.status === 'resolved';
}

export function groupResolvedWormEventCards(markets) {
  const seenIds = new Set();
  const events = new Map();
  const unique = markets.filter(market => {
    if (!isResolvedWormMarket(market)) return true;
    if (seenIds.has(market.id)) return false;
    seenIds.add(market.id);
    if (!validWormEventId(market.eventId)) return true;

    const event = events.get(market.eventId) ?? { contracts: [], title: null };
    event.contracts.push(market);
    event.title ||= market.eventLabel || market.eventTitle;
    events.set(market.eventId, event);
    return true;
  });

  const displayedEvents = new Set();
  return unique.flatMap(market => {
    const event = isResolvedWormMarket(market) && events.get(market.eventId);
    if (!event?.title || event.contracts.length < 2) return [market];
    if (displayedEvents.has(market.eventId)) return [];
    displayedEvents.add(market.eventId);
    return [{
      id: `worm-resolved-event-${market.eventId}`,
      wormEventId: market.eventId,
      wormResolvedEvent: true,
      source: 'worm',
      category: market.category,
      categoryLabel: market.categoryLabel,
      displayTitle: event.title,
      contracts: event.contracts,
      winners: event.contracts.filter(contract => contract.resolvedOutcome === 'yes'),
    }];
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

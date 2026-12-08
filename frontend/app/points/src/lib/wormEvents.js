import { validWormEventId } from '../../../src/lib/wormRoutes.js';
import { wormOscarsCatalogYear, wormOscarsTitle, wormOscarsYear } from './wormOscars.js';

function comparableQuestion(title) {
  return title.trim().replace(/\s+/gu, ' ').replace(/[?!]+$/u, '').toLowerCase();
}

function canChartWormParent(markets, title) {
  return markets.length > 1 || (markets.length === 1 && typeof markets[0].title === 'string'
    && comparableQuestion(markets[0].title) === comparableQuestion(title));
}

export function groupWormTrendingEvents(markets) {
  const events = new Map();
  for (const market of markets) {
    const { id, eventId, eventTitle, state, translations } = market ?? {};
    if (!id || state !== 'open' || !validWormEventId(eventId) || typeof eventTitle !== 'string' || !eventTitle.trim()) continue;
    if (!events.has(eventId)) {
      events.set(eventId, { key: eventId, eventId, title: eventTitle, localizedTitle: translations?.es?.eventTitle, markets: [] });
    }
    events.get(eventId).markets.push(market);
  }
  // The home page may only have one option from an event. Chart it only if it represents the full question.
  return [...events.values()].filter(event => canChartWormParent(event.markets, event.title));
}

export function wormTrendingChartMarkets(event, detail) {
  if (!detail) return event.markets;
  const open = detail.markets.filter(market => market.state === 'open');
  // Live detail can lose options when a contract closes or the tournament catalog excludes it.
  return canChartWormParent(open, event.title) ? open : [];
}

export function groupWormEventCards(markets, { parentEventIds } = {}) {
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
        ...(parentEventIds?.has(market.eventId) ? { linkToEvent: true } : {}),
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
    if (card.contracts?.length === 1 && card.wormEventId && !card.linkToEvent && !card.oscarsYear && card.category !== 'deportes' && card.category !== 'esports'
      && card.displayTitle === card.contracts[0].contractTitle) return card.contracts[0];
    return card;
  });
}

export function groupResolvedWormEventCards(markets, archive = markets) {
  const contractsByEvent = new Map();
  for (const market of archive) {
    if (market.source !== 'worm' || market.status !== 'resolved' || !validWormEventId(market.eventId)) continue;
    if (!contractsByEvent.has(market.eventId)) contractsByEvent.set(market.eventId, []);
    contractsByEvent.get(market.eventId).push(market);
  }

  const displayedEvents = new Set();
  return markets.flatMap(market => {
    const contracts = market.source === 'worm' && contractsByEvent.get(market.eventId);
    const title = market.eventLabel || market.eventTitle;
    if (!title || !contracts?.length || (contracts.length === 1 && !market.archiveEvent)) return [market];
    if (displayedEvents.has(market.eventId)) return [];
    displayedEvents.add(market.eventId);
    return [{
      id: `worm-resolved-event-${market.eventId}`,
      wormEventId: market.eventId,
      archiveEvent: true,
      source: 'worm',
      category: market.category,
      categoryLabel: market.categoryLabel,
      displayTitle: title,
      contracts,
      winners: contracts.filter(contract => contract.resolvedOutcome === 'yes'),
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

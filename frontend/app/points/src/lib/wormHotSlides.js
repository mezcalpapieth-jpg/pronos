import { validWormEventId, wormEventPath, wormMarketPath } from '../../../src/lib/wormRoutes.js';
import { rankWormMarkets, wormContractIsOpen, wormYesReference } from '../../../../shared/worm-child-markets.js';

const MAX_SLIDES = 8;

function contractMarket(card) {
  return { ...card, title: card.contractTitle ?? card.title, outcomes: card.outcomeOptions ?? [] };
}

export function wormHotSlides(cards) {
  const slides = new Map();
  // The home grid has already applied featured pins and its per-category cap.
  for (const card of cards) {
    if (card.source !== 'worm') continue;
    const listed = card.contracts ?? [card.sample ?? card];
    const sample = listed[0];
    if (!sample || !validWormEventId(sample.id)) continue;
    const parentId = card.wormEventId ?? (card.weatherCity ? sample.eventId : null);
    const eventId = validWormEventId(parentId) ? parentId : null;
    const markets = eventId ? listed.filter(market => market.eventId === eventId) : [sample];
    const key = eventId ? `event:${eventId}` : `market:${sample.id}`;
    const title = eventId ? sample.eventLabel || sample.eventTitle : sample.contractTitle ?? sample.title;
    if (!title || !markets.length || slides.has(key)) continue;
    slides.set(key, {
      key,
      eventId,
      title,
      path: eventId ? wormEventPath(eventId) : wormMarketPath(sample.id),
      markets: markets.map(contractMarket),
      artwork: eventId ? { ...card, displayTitle: title, contracts: markets } : sample,
    });
    if (slides.size === MAX_SLIDES) break;
  }
  return [...slides.values()];
}

export function wormHotChartMarkets(slide, detail, now = Date.now()) {
  const markets = (detail?.markets ?? slide.markets).filter(market =>
    wormContractIsOpen(market, now) && (!slide.eventId || market.eventId === slide.eventId));
  const comparable = title => title?.trim().toLowerCase().replace(/\s+/gu, ' ').replace(/[?!]+$/u, '');
  // A flattened or partially expired parent cannot stand in for every outcome.
  if (slide.eventId && markets.length === 1
    && comparable(markets[0].translations?.es?.title ?? markets[0].title) !== comparable(slide.title)
    && comparable(markets[0].title) !== comparable(markets[0].eventTitle)) return [];
  return rankWormMarkets(markets, market => wormYesReference(market.lastTradePrice));
}

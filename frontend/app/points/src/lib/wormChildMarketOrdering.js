import { WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';
import { rankWormMarkets, wormContractIsOpen, wormYesReference } from '../../../../shared/worm-child-markets.js';
import { wormOutcomeBuyPrice } from './wormOutcomePreview.js';

export { wormContractIsOpen as isOpenWormChild };
export const WORM_CHILD_MARKET_ORDERS = ['in-order', 'percentage', 'volume'];

function freshYesAsk(quote, now) {
  const observed = Date.parse(quote?.observedAt);
  if (quote?.stale || !Number.isFinite(observed) || observed > now + 5_000
    || now - observed >= WORM_CARD_BOOK_FRESH_MS) return null;
  return wormOutcomeBuyPrice(quote);
}

function totalVolume(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
  const volume = Number(value);
  return Number.isFinite(volume) && volume >= 0 ? volume : null;
}

export function orderWormChildMarkets(markets, order, { quotes, volumes, now = Date.now() } = {}) {
  if (order === 'percentage') {
    return rankWormMarkets(markets, market => wormContractIsOpen(market, now)
      ? freshYesAsk(quotes?.get(market.id), now) ?? wormYesReference(market.lastTradePrice)
      : null);
  }
  if (order === 'volume') {
    return rankWormMarkets(markets, market => totalVolume(volumes?.get(market.id) ?? market.totalVolume));
  }
  return markets;
}

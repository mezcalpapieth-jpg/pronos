import { WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';
import { wormOutcomeBuyPrice } from './wormOutcomePreview.js';

export const WORM_CHILD_MARKET_ORDERS = ['in-order', 'contested', 'volume'];

export function isOpenWormChild(market, now) {
  return market.state === 'open' && [market.endAt, market.resolutionAt].every(value => {
    const time = Date.parse(value);
    return !Number.isFinite(time) || time > now;
  });
}

function yesDistance(quote, now) {
  const observed = Date.parse(quote?.observedAt);
  if (quote?.stale || !Number.isFinite(observed) || observed > now + 5_000
    || now - observed >= WORM_CARD_BOOK_FRESH_MS) return null;
  const yes = wormOutcomeBuyPrice(quote);
  if (yes == null) return null;
  // Compare integer distances so equal distances on opposite sides tie.
  return Math.abs(Math.round(yes * 1e12) - 5e11);
}

function totalVolume(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
  const volume = Number(value);
  return Number.isFinite(volume) && volume >= 0 ? volume : null;
}

export function orderWormChildMarkets(markets, order, { quotes, volumes, now = Date.now() } = {}) {
  if (order === 'in-order') return markets;
  const compare = order === 'contested' ? (a, b) => a - b : (a, b) => b - a;
  return markets.map(market => ({
    market,
    rank: order === 'contested'
      ? (isOpenWormChild(market, now) ? yesDistance(quotes?.get(market.id), now) : null)
      : totalVolume(volumes?.get(market.id) ?? market.totalVolume),
  })).sort((a, b) => {
    if (a.rank == null) return b.rank == null ? 0 : 1;
    if (b.rank == null) return -1;
    return compare(a.rank, b.rank);
  }).map(({ market }) => market);
}

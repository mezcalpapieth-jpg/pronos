import { sortMarketsByLiveThenEndDate } from './marketOrdering.js';

export const POINTS_MARKET_SORTS = ['trending', 'volume', 'new', 'closing'];

export function resolvePointsMarketSort(sort, defaultSort = 'trending', { archive = false } = {}) {
  return POINTS_MARKET_SORTS.includes(sort) && (!archive || sort !== 'closing') ? sort : defaultSort;
}

function timestamp(value) {
  const date = value == null || value === '' ? NaN : new Date(value).getTime();
  return Number.isFinite(date) ? date : -Infinity;
}

function turnover(value) {
  const volume = value == null || value === '' ? NaN : Number(value);
  return Number.isFinite(volume) && volume >= 0 ? volume : -Infinity;
}

export function getWormBrowseDate(market) {
  const dates = [
    [market.endAt ?? market.endTime, 'close'],
    [market.startAt, market.startAtSource === 'original_schedule' ? 'original_start' : 'start'],
    [market.resolutionAt, 'resolution'],
  ];
  const [at, kind] = dates.find(([value]) => Number.isFinite(timestamp(value))) ?? [];
  return at == null ? null : { at, kind };
}

// The grid supplies the default order, which also breaks ties and orders undated markets.
export function orderPointsMarkets(markets, sort, now = Date.now()) {
  if (sort === 'closing') {
    return sortMarketsByLiveThenEndDate(markets, now, market => (
      market?.source === 'worm' ? getWormBrowseDate(market)?.at : market?.endTime
    ));
  }
  if (sort === 'volume') return [...markets].sort((a, b) => turnover(b.tradeVolume) - turnover(a.tradeVolume));
  if (sort === 'new') return [...markets].sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
  return markets;
}

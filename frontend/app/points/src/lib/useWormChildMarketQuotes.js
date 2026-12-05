import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';
import { useWormCardBookRequests } from './useWormCardBook.js';
import { isOpenWormChild } from './wormChildMarketOrdering.js';
import { wormQuoteCache } from './wormQuoteCache.js';

const EMPTY_QUOTES = new Map();
const EMPTY_IDS = [];
const emptySnapshot = () => EMPTY_QUOTES;

export function useWormChildMarketQuotes(markets, enabled, { requestBooks = true } = {}) {
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const now = Math.max(checkedAt, Date.now());
  const requested = enabled ? markets.filter(market => isOpenWormChild(market, now)).map(market => market.id).join(',') : '';
  const marketIds = useMemo(() => requested ? requested.split(',') : [], [requested]);
  useWormCardBookRequests(requestBooks ? marketIds : EMPTY_IDS);

  const getSnapshot = useMemo(() => {
    let previous = EMPTY_QUOTES;
    return () => {
      const current = new Map(marketIds.map(id => [id, wormQuoteCache.get(id)?.yes?.quote]));
      if (current.size !== previous.size || [...current].some(([id, quote]) => !previous.has(id) || previous.get(id) !== quote)) {
        previous = current;
      }
      return previous;
    };
  }, [marketIds]);
  const quotes = useSyncExternalStore(wormQuoteCache.subscribe, getSnapshot, emptySnapshot);

  const nextChange = Math.min(Infinity, ...[
    ...markets.flatMap(market => [Date.parse(market.endAt), Date.parse(market.resolutionAt)]),
    ...[...quotes.values()].map(quote => Date.parse(quote?.observedAt) + WORM_CARD_BOOK_FRESH_MS),
  ].filter(time => time > now));
  useEffect(() => {
    if (!Number.isFinite(nextChange)) return undefined;
    const timer = setTimeout(() => setCheckedAt(Date.now()), Math.max(0, nextChange - Date.now()));
    return () => clearTimeout(timer);
  }, [nextChange]);
  return { quotes, now };
}

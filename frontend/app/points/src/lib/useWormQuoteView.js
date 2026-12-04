import { useEffect, useState, useSyncExternalStore } from 'react';
import { wormQuoteCache, wormQuoteView } from './wormQuoteCache.js';

const emptySnapshot = () => null;

export function useWormQuoteView(marketId) {
  const snapshot = useSyncExternalStore(wormQuoteCache.subscribe, () => wormQuoteCache.get(marketId), emptySnapshot);
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const view = wormQuoteView(snapshot, Math.max(checkedAt, Date.now()));
  useEffect(() => {
    if (!Number.isFinite(view.nextExpiry)) return undefined;
    const timer = setTimeout(() => setCheckedAt(Date.now()), Math.max(0, view.nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [view.nextExpiry]);
  return snapshot ? view : null;
}

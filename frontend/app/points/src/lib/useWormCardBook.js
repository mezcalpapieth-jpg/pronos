import { useEffect, useState } from 'react';
import { WORM_CARD_BOOK_BATCH_SIZE, WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';

const queue = new Map();
let batchTimer;

async function flushBookRequests() {
  const requests = [...queue];
  queue.clear();
  batchTimer = undefined;
  for (let offset = 0; offset < requests.length; offset += WORM_CARD_BOOK_BATCH_SIZE) {
    const batch = requests.slice(offset, offset + WORM_CARD_BOOK_BATCH_SIZE);
    const marketIds = batch.map(([id]) => id).sort().join(',');
    const query = new URLSearchParams({ view: 'card_books', marketIds });
    let books;
    try {
      const response = await fetch('/api/worm-preview?' + query, {
        signal: AbortSignal.timeout(8_000),
      });
      if (response.ok) books = (await response.json()).data?.books;
    } catch {
      // Retain a previous snapshot only until its original expiry.
    }
    for (const [marketId, resolve] of batch) {
      resolve(Array.isArray(books) ? books.find(book => book.marketId === marketId) : null);
    }
  }
}

function requestCardBook(marketId) {
  return new Promise(resolve => {
    const previous = queue.get(marketId);
    queue.set(marketId, previous ? (book) => { previous(book); resolve(book); } : resolve);
    batchTimer ??= setTimeout(flushBookRequests, 20);
  });
}

export function useWormCardBook(marketId, cardRef) {
  const [visible, setVisible] = useState(false);
  const [snapshot, setSnapshot] = useState(null);

  useEffect(() => {
    if (!marketId) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true));
    if (cardRef.current) observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [marketId, cardRef]);

  useEffect(() => {
    if (!marketId || !visible) return undefined;
    let active = true;
    let loading = false;
    async function refresh() {
      if (loading || document.visibilityState === 'hidden') return;
      loading = true;
      const book = await requestCardBook(marketId);
      loading = false;
      const checkedAt = Date.now();
      const fresh = [book?.outcomes?.yes ?? book, book?.outcomes?.no]
        .map(side => {
          const age = checkedAt - Date.parse(side?.observedAt);
          return age < WORM_CARD_BOOK_FRESH_MS && age >= -5_000 ? side : null;
        });
      if (active && fresh.some(Boolean)) {
        const [yes, no] = fresh;
        const observedAt = [yes?.observedAt, no?.observedAt].filter(Boolean).sort()[0];
        setSnapshot({ ...yes, marketId, observedAt, outcomes: { yes, no } });
      }
    }
    refresh();
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [marketId, visible]);

  useEffect(() => {
    if (!snapshot) return undefined;
    const remaining = Date.parse(snapshot.observedAt) + WORM_CARD_BOOK_FRESH_MS - Date.now();
    const timer = setTimeout(() => setSnapshot(null), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [snapshot]);

  return marketId === snapshot?.marketId ? snapshot : null;
}

import { WORM_CARD_BOOK_FRESH_MS } from '../../../../shared/worm-card-books.js';
import { validWormEventId } from '../../../src/lib/wormRoutes.js';
import { wormOutcomeBuyPrice } from './wormOutcomePreview.js';

const CACHE_KEY = 'pronos:worm:order-book:v1';
const MAX_ENTRIES = 128;
const RETENTION_MS = 24 * 60 * 60 * 1_000;
const OUTCOMES = ['yes', 'no'];
const PRICE_FIELDS = ['bestAsk', 'bestBid'];

function price(value) {
  const parsed = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : null;
}

function timestamp(observedAt, now) {
  const value = typeof observedAt === 'string' ? Date.parse(observedAt) : NaN;
  return Number.isFinite(value) && value <= now + 5_000 && value > now - RETENTION_MS ? value : null;
}

function rememberSide(previous, incoming, isStale, now) {
  const updatedAt = timestamp(incoming?.observedAt, now);
  if (updatedAt == null || !PRICE_FIELDS.some(field => Object.hasOwn(incoming, field))
    || PRICE_FIELDS.some(field => Object.hasOwn(incoming, field) && incoming[field] !== null && price(incoming[field]) == null)) return previous;
  const priorTime = Date.parse(previous?.quote.observedAt);

  const quote = { bestAsk: wormOutcomeBuyPrice(incoming), bestBid: price(incoming.bestBid), observedAt: incoming.observedAt,
    stale: isStale === true || incoming.stale === true || (updatedAt === priorTime && previous.quote.stale) };
  const keepQuote = updatedAt < priorTime || (updatedAt === priorTime
    && PRICE_FIELDS.every(field => quote[field] === previous.quote[field]) && quote.stale === previous.quote.stale);
  let references = previous?.references;
  for (const field of PRICE_FIELDS) {
    const reference = previous?.references[field];
    if (quote[field] != null && (!reference || Date.parse(reference.observedAt) < updatedAt
      || (reference.observedAt === quote.observedAt && reference.price !== quote[field]))) {
      references = { ...references, [field]: { price: quote[field], observedAt: quote.observedAt } };
    }
  }
  if (keepQuote && references === previous.references) return previous;
  return { quote: keepQuote ? previous.quote : quote, references: references ?? {} };
}

export function createWormQuoteCache({ storage = () => globalThis.localStorage, now = Date.now } = {}) {
  const listeners = new Set();
  let markets;

  function load() {
    if (markets) return;
    markets = new Map();
    try {
      const entries = JSON.parse(storage()?.getItem(CACHE_KEY) ?? '[]');
      const checkedAt = now();
      if (!Array.isArray(entries)) return;
      for (const entry of entries.slice(-MAX_ENTRIES)) {
        if (!validWormEventId(entry?.marketId)) continue;
        const snapshot = {};
        for (const outcome of OUTCOMES) {
          const saved = entry[outcome];
          const side = rememberSide(undefined, saved?.quote, false, checkedAt);
          if (!side) continue;
          for (const field of PRICE_FIELDS) {
            const reference = saved.references?.[field];
            const referenceAt = timestamp(reference?.observedAt, checkedAt);
            const value = price(reference?.price);
            if (!side.references[field] && referenceAt != null && value != null
              && referenceAt <= Date.parse(side.quote.observedAt)) {
              side.references[field] = { price: value, observedAt: reference.observedAt };
            }
          }
          snapshot[outcome] = side;
        }
        if (Object.keys(snapshot).length) markets.set(entry.marketId, snapshot);
      }
    } catch { /* Storage can be blocked or unavailable. In-memory reads still work. */ }
  }

  return {
    get(marketId) {
      load();
      return markets.get(marketId) ?? null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    record(books) {
      load();
      const checkedAt = now();
      let changed = false;
      for (const { marketId, outcomes, stale } of books) {
        if (!validWormEventId(marketId)) continue;
        const previous = markets.get(marketId);
        const yes = rememberSide(previous?.yes, outcomes?.yes, stale, checkedAt);
        const no = rememberSide(previous?.no, outcomes?.no, stale, checkedAt);
        if (yes === previous?.yes && no === previous?.no) continue;
        markets.delete(marketId);
        markets.set(marketId, { yes, no });
        if (markets.size > MAX_ENTRIES) markets.delete(markets.keys().next().value);
        changed = true;
      }
      if (!changed) return;
      try {
        storage()?.setItem(CACHE_KEY, JSON.stringify([...markets].map(([marketId, value]) => ({ marketId, ...value }))));
      } catch { /* Keep serving the in-memory cache if persisting fails. */ }
      listeners.forEach(listener => listener());
    },
  };
}

export const wormQuoteCache = createWormQuoteCache();

export function wormQuoteView(snapshot, now) {
  const outcomes = {};
  const references = {};
  let observedAt;
  let nextExpiry = Infinity;
  for (const outcome of OUTCOMES) {
    const side = snapshot?.[outcome];
    if (!side) continue;
    const { quote } = side;
    const freshUntil = Date.parse(quote.observedAt) + WORM_CARD_BOOK_FRESH_MS;
    if (!quote.stale && freshUntil > now) {
      outcomes[outcome] = quote;
      nextExpiry = Math.min(nextExpiry, freshUntil);
      if (PRICE_FIELDS.some(field => quote[field] != null) && (!observedAt || quote.observedAt < observedAt)) observedAt = quote.observedAt;
    }
    for (const field of PRICE_FIELDS) {
      const reference = side.references[field];
      const expiresAt = reference && Date.parse(reference.observedAt) + RETENTION_MS;
      if (expiresAt > now && outcomes[outcome]?.[field] == null) {
        (references[outcome] ??= {})[field] = reference;
        nextExpiry = Math.min(nextExpiry, expiresAt);
      }
    }
  }
  return { outcomes, references, observedAt, nextExpiry };
}

export function wormDisplayedQuote(view, outcome, field) {
  const quote = view?.outcomes?.[outcome];
  const currentPrice = price(quote?.[field]);
  if (currentPrice != null) return { price: currentPrice, observedAt: quote.observedAt, reference: false };
  const reference = view?.references?.[outcome]?.[field];
  const referencePrice = price(reference?.price);
  return referencePrice == null ? null : { price: referencePrice, observedAt: reference.observedAt, reference: true };
}

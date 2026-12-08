import { wormDisplayedQuote } from './wormQuoteCache.js';
import { wormLastTradeReference } from './wormMarketDisplay.js';

// One number per binary market, so Sí and No always add up to 100%.
// Prefer the midpoint of the YES book, then whatever side of the book we have,
// then Worm's last trade. Returns { yes, no, reference } as 0..1 or null.
export function wormBinaryProbability(book, market) {
  const ask = wormDisplayedQuote(book, 'yes', 'bestAsk');
  const bid = wormDisplayedQuote(book, 'yes', 'bestBid');
  const noAsk = wormDisplayedQuote(book, 'no', 'bestAsk');
  let yes = null;
  let reference = false;
  if (ask && bid) {
    yes = (Number(ask.price) + Number(bid.price)) / 2;
    reference = ask.reference && bid.reference;
  } else if (ask) {
    yes = Number(ask.price);
    reference = ask.reference;
  } else if (noAsk) {
    yes = 1 - Number(noAsk.price);
    reference = noAsk.reference;
  } else {
    const last = wormLastTradeReference(market, 'yes');
    if (last) { yes = last.price; reference = true; }
  }
  if (!Number.isFinite(yes)) return null;
  // Round once to a tenth of a cent so the two sides shown always add to exactly 100¢.
  yes = Math.round(Math.min(1, Math.max(0, yes)) * 1000) / 1000;
  return { yes, no: Math.round((1 - yes) * 1000) / 1000, reference };
}

// Polymarket-style cents with one decimal: 0.375 -> "37.5¢".
export function wormCents(price) {
  if (!Number.isFinite(price)) return '—';
  if (price > 0 && price < 0.001) return '<0.1¢';
  const cents = Math.round(price * 1000) / 10;
  return `${cents.toFixed(1).replace(/\.0$/, '')}¢`;
}

export function wormDollars(amount, lang) {
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'es-MX', {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: amount >= 100 ? 0 : 2, minimumFractionDigits: 0,
  }).format(amount);
}

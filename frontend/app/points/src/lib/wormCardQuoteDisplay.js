import { wormYesReference } from '../../../../shared/worm-child-markets.js';
import { wormDisplayedQuote } from './wormQuoteCache.js';

export function wormLastTradeReference(lastTradePrice, outcome) {
  const yes = wormYesReference(lastTradePrice);
  if (yes == null || (outcome !== 'yes' && outcome !== 'no')) return null;
  const implied = outcome === 'no';
  return { price: implied ? 1 - yes : yes, implied };
}

export function wormCardQuoteDisplay(book, outcome, lastTradePrice) {
  const ask = wormDisplayedQuote(book, outcome, 'bestAsk');
  if (ask) return ask;
  const trade = wormLastTradeReference(lastTradePrice, outcome);
  return trade ? { ...trade, lastTrade: true } : null;
}

import React from 'react';
import { time } from '@app/components/WormMarketReadout.jsx';
import { wormCardQuoteDisplay } from '../lib/wormCardQuoteDisplay.js';
import './WormCardBook.css';

export default function WormCardQuote({ book, outcome, lang, format, lastTradePrice }) {
  const en = lang === 'en';
  const quote = wormCardQuoteDisplay(book, outcome, lastTradePrice);
  if (!quote) return <span title={en ? 'No buy price observed' : 'Sin precio de compra observado'}>—</span>;

  if (quote.lastTrade) {
    const title = quote.implied
      ? (en ? 'Implied from the last Worm YES trade' : 'Implícito a partir de la última operación de Sí en Worm')
      : (en ? 'Last Worm YES trade' : 'Última operación de Sí en Worm');
    return <span className="worm-card-quote" title={title} data-worm-quote-reference="last-trade">
      {format(quote.price)}
      <small aria-label={title}>Ref.</small>
    </span>;
  }

  const title = quote.reference ? (en ? 'Last observed buy price' : 'Último precio de compra observado')
    : (en ? 'Best buy price' : 'Mejor precio de compra');
  return (
    <span className="worm-card-quote" title={`${title} · ${time(quote.observedAt, lang)}`}
      data-reference-at={quote.reference ? quote.observedAt : undefined}>
      {format(quote.price)}
      {quote.reference && <small aria-label={title}>{en ? 'Last' : 'Último'}</small>}
    </span>
  );
}

import React from 'react';
import { time } from '@app/components/WormMarketReadout.jsx';
import { wormDisplayedQuote } from '../lib/wormQuoteCache.js';
import './WormCardBook.css';

export default function WormCardQuote({ book, outcome, lang, format }) {
  const en = lang === 'en';
  const quote = wormDisplayedQuote(book, outcome, 'bestAsk');
  if (!quote) return <span title={en ? 'No buy price observed' : 'Sin precio de compra observado'}>—</span>;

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

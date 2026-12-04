import React from 'react';
import { useWormCardBook } from '../lib/useWormCardBook.js';

export default function WormCardBook({ marketId, cardRef, lang, label, outcomeLabel }) {
  const book = useWormCardBook(marketId, cardRef);
  const hasPrices = book?.bestBid != null || book?.bestAsk != null;
  const en = lang === 'en';
  const side = outcomeLabel || (en ? 'Yes' : 'Sí');
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 2 });

  return (
    <div className="points-worm-card-book" data-observed-at={book?.observedAt}>
      {label && <div className="points-worm-card-book-label">{label}</div>}
      {hasPrices ? (
        <dl aria-label={en ? `Order book · ${side}` : `Libro de órdenes · ${side}`}>
          <div>
            <dt>{en ? `Bid · ${side}` : `Venta · ${side}`}</dt>
            <dd className="points-ui-number">{book.bestBid == null ? '—' : percent.format(Number(book.bestBid))}</dd>
          </div>
          <div>
            <dt>{en ? `Ask · ${side}` : `Compra · ${side}`}</dt>
            <dd className="points-ui-number">{book.bestAsk == null ? '—' : percent.format(Number(book.bestAsk))}</dd>
          </div>
        </dl>
      ) : <span>{en ? 'No recent book prices' : 'Sin precios recientes en el libro'}</span>}
    </div>
  );
}

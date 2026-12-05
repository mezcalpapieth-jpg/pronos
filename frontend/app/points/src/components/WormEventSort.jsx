import React from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { WORM_CHILD_MARKET_ORDERS } from '../lib/wormChildMarketOrdering.js';
import './points-browse.css';

const LABELS = {
  'in-order': { en: 'In order', es: 'En orden' },
  percentage: { en: 'Highest Yes %', es: 'Mayor % de Sí' },
  volume: { en: 'Volume', es: 'Volumen' },
};

export function useWormEventSort() {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const requested = params.get('sort');
  const order = WORM_CHILD_MARKET_ORDERS.includes(requested) ? requested : 'in-order';
  return [order, nextOrder => {
    if (nextOrder === order) return;
    const next = new URLSearchParams(params);
    if (nextOrder === 'in-order') next.delete('sort');
    else next.set('sort', nextOrder);
    setParams(next, { replace: true, state: location.state, preventScrollReset: true });
  }];
}

export default function WormEventSort({ lang, order, setOrder, controls }) {
  return (
    <div className="points-market-sort worm-event-sort">
      <fieldset className="points-market-sort-options" aria-label={lang === 'en' ? 'Sort markets' : 'Ordenar mercados'}>
        {WORM_CHILD_MARKET_ORDERS.map(value => (
          <button key={value} type="button" className="filter-btn" aria-pressed={order === value}
            aria-controls={controls} onClick={() => setOrder(value)}>
            {LABELS[value][lang === 'en' ? 'en' : 'es']}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormLastYesTrade } from '../lib/wormMarketDisplay.js';
import { wormCents, wormDollars } from '../lib/wormProbability.js';
import WormCardQuote from './WormCardQuote.jsx';

export default function WormEventRow({ market, lang, volume, selected, onPick, returnState }) {
  const ref = useRef(null);
  const en = lang === 'en';
  const open = market.state === 'open';
  const book = useWormCardBook(open ? market.id : null, ref);
  const lastTrade = wormLastYesTrade(market);
  const localized = localizeWormMarket(market, lang);
  const amount = volume?.totalVolume;
  const percent = lastTrade == null ? '—'
    : lastTrade > 0 && lastTrade < 0.01 ? '<1%' : `${Math.round(lastTrade * 100)}%`;
  const pick = side => event => { event.stopPropagation(); onPick(market, side); };

  return (
    <li ref={ref} className="worm-event-row" data-worm-event-market={market.id}
      data-selected={selected || undefined} onClick={() => open && onPick(market, selected?.side ?? 'yes')}>
      <div className="worm-event-row-name">
        <Link to={wormMarketPath(market.id)} state={returnState} onClick={event => event.stopPropagation()}
          data-worm-solana-demo={market.tradable ? market.id : undefined}>
          {localized.title}
        </Link>
        <span className="worm-event-row-volume">
          {Number.isFinite(amount) && amount > 0 ? `${wormDollars(amount, lang)} Vol.` : (en ? 'No volume yet' : 'Sin volumen aún')}
        </span>
      </div>
      <strong className="worm-event-row-percent points-ui-number" aria-label={en ? 'Last YES trade' : 'Última operación de Sí'}>{percent}</strong>
      {open ? (
        <div className="worm-event-row-buy">
          <button type="button" className="worm-event-buy is-yes" data-worm-buy-outcome="yes"
            aria-pressed={selected?.side === 'yes'} onClick={pick('yes')}>
            {en ? 'Buy Yes' : 'Comprar Sí'} <WormCardQuote book={book} outcome="yes" lang={lang} format={wormCents} />
          </button>
          <button type="button" className="worm-event-buy is-no" data-worm-buy-outcome="no"
            aria-pressed={selected?.side === 'no'} onClick={pick('no')}>
            {en ? 'Buy No' : 'Comprar No'} <WormCardQuote book={book} outcome="no" lang={lang} format={wormCents} />
          </button>
        </div>
      ) : (
        <span className="worm-event-row-closed">{market.state === 'resolved' ? (en ? 'Resolved' : 'Resuelto') : (en ? 'Closed' : 'Cerrado')}</span>
      )}
    </li>
  );
}

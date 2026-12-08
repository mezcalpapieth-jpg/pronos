import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormBinaryProbability, wormCents, wormDollars } from '../lib/wormProbability.js';

// One contract of a multi-binary event, Polymarket style: name and volume, the big
// probability, then "Comprar Sí / No" priced so the two sides add up to 100¢.
export default function WormEventRow({ market, lang, volume, selected, onPick, returnState }) {
  const ref = useRef(null);
  const en = lang === 'en';
  const open = market.state === 'open';
  const book = useWormCardBook(open ? market.id : null, ref);
  const probability = wormBinaryProbability(book, market);
  const localized = localizeWormMarket(market, lang);
  const amount = volume?.totalVolume;
  const percent = probability == null ? '—'
    : probability.yes > 0 && probability.yes < 0.01 ? '<1%' : `${Math.round(probability.yes * 100)}%`;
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
      <strong className="worm-event-row-percent points-ui-number" aria-label={en ? 'Chance' : 'Probabilidad'}>{percent}</strong>
      {open ? (
        <div className="worm-event-row-buy">
          <button type="button" className="worm-event-buy is-yes" data-worm-buy-outcome="yes"
            aria-pressed={selected?.side === 'yes'} onClick={pick('yes')}>
            {en ? 'Buy Yes' : 'Comprar Sí'} <span>{wormCents(probability?.yes)}</span>
          </button>
          <button type="button" className="worm-event-buy is-no" data-worm-buy-outcome="no"
            aria-pressed={selected?.side === 'no'} onClick={pick('no')}>
            {en ? 'Buy No' : 'Comprar No'} <span>{wormCents(probability?.no)}</span>
          </button>
        </div>
      ) : (
        <span className="worm-event-row-closed">{market.state === 'resolved' ? (en ? 'Resolved' : 'Resuelto') : (en ? 'Closed' : 'Cerrado')}</span>
      )}
    </li>
  );
}

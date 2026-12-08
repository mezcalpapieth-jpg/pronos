import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { odds } from '@app/components/WormMarketReadout.jsx';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { wormLastTradeReference } from '../lib/wormCardQuoteDisplay.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import WormCardQuote from './WormCardQuote.jsx';
import WormCardVolume from './WormCardVolume.jsx';
import WormResolvedResult from './WormResolvedResult.jsx';

export default function WormEventRow({ market, lang, cachedVolume, selectedOutcome, onPick, returnState }) {
  const ref = useRef(null);
  const en = lang === 'en';
  const open = market.state === 'open';
  const { book, volume } = useWormCardBook(open ? market.id : null, ref);
  const reference = wormLastTradeReference(market.lastTradePrice, 'yes');
  const localized = localizeWormMarket(market, lang);
  const lastPriceLabel = en ? 'Last YES trade' : 'Última operación de Sí';

  return (
    <li ref={ref} className="worm-event-row" data-worm-event-market={market.id} data-selected={Boolean(selectedOutcome) || undefined}>
      <div className="worm-event-row-name">
        <Link to={wormMarketPath(market.id)} state={returnState}>{localized.title}</Link>
        <WormCardVolume volume={volume} cachedVolume={cachedVolume} lang={lang} />
      </div>
      {open ? (
        <>
          <strong className="worm-event-row-percent points-ui-number" title={lastPriceLabel}
            aria-label={`${lastPriceLabel} ${reference ? odds(reference.price, lang) : '—'}`}>
            {reference ? odds(reference.price, lang) : '—'}
          </strong>
          <div className="worm-event-row-buy">
            {['yes', 'no'].map(outcome => (
              <button key={outcome} type="button" className={`worm-event-buy is-${outcome}`}
                aria-pressed={selectedOutcome === outcome} data-worm-buy-outcome={outcome}
                onClick={() => onPick(market.id, outcome)}>
                {outcome === 'yes' ? (en ? 'Yes' : 'Sí') : 'No'}{' '}
                <WormCardQuote book={book} outcome={outcome} lang={lang}
                  format={value => odds(value, lang)} lastTradePrice={market.lastTradePrice} />
              </button>
            ))}
          </div>
        </>
      ) : market.state === 'resolved' ? (
        <WormResolvedResult market={localized} lang={lang} className="worm-event-row-result" />
      ) : (
        <span className="worm-event-row-result">{en ? 'Closed' : 'Cerrado'}</span>
      )}
    </li>
  );
}

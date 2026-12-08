import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { wormCardDateLabel } from '../lib/wormCardDate.js';
import { localizeWormMarket, toWormPronosCard } from '../lib/wormDiscovery.js';
import WormCardBook from './WormCardBook.jsx';
import WormMarketVolume from './WormMarketVolume.jsx';
import WormResolvedResult from './WormResolvedResult.jsx';

const STATES = {
  closed: { en: 'Closed', es: 'Cerrado' },
  resolved: { en: 'Resolved', es: 'Resuelto' },
  canceled: { en: 'Canceled', es: 'Cancelado' },
  cancelled: { en: 'Canceled', es: 'Cancelado' },
};

export default function WormEventContract({ market, lang, returnState, volume, onBuy }) {
  const ref = useRef(null);
  const localized = localizeWormMarket(market, lang);
  const resolved = market.state === 'resolved' ? toWormPronosCard(market, { lang }) : null;
  const state = STATES[market.state]?.[lang];
  const date = wormCardDateLabel({ ...market, source: 'worm' }, lang);

  return (
    <li ref={ref} data-worm-event-market={market.id}>
      <div className="worm-event-contract">
        <div className="worm-event-contract-summary">
          <Link className="worm-event-child-link" to={wormMarketPath(market.id)} state={returnState}
            data-worm-solana-demo={onBuy ? market.id : undefined}>
            <strong>{localized.title}</strong><span aria-hidden="true">→</span>
          </Link>
          {(state || date) && <span className="worm-event-contract-meta">{[state, date].filter(Boolean).join(' · ')}</span>}
          {resolved ? (
            <>
              <WormResolvedResult market={resolved} lang={lang} className="worm-event-contract-meta" />
              <WormMarketVolume marketId={market.id} cardRef={ref} row={volume} lang={lang} />
            </>
          ) : (
            <WormCardBook marketId={market.id} cardRef={ref} lang={lang} market={localized}
              live={market.state === 'open'} returnState={returnState} volume={volume} linkOutcomes
              onOutcome={onBuy && market.state === 'open' ? side => onBuy(market, side) : undefined} />
          )}
        </div>
      </div>
    </li>
  );
}

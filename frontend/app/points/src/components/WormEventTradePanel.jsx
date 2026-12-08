import React, { useRef, useState } from 'react';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormBinaryProbability, wormCents, wormDollars } from '../lib/wormProbability.js';

const STEPS = [1, 5, 10, 100];

// The trade box that stays beside an event's contracts, like Polymarket's: the picked
// contract and side, an amount built from quick-add chips, and one "Operar" button that
// opens the Pronos buy sheet for Devnet-tradable contracts.
export default function WormEventTradePanel({ eventTitle, logo, selection, lang, tradable, onSide, onTrade }) {
  const ref = useRef(null);
  const en = lang === 'en';
  const [amount, setAmount] = useState(0);
  const market = selection?.market;
  const side = selection?.side ?? 'yes';
  const book = useWormCardBook(market?.state === 'open' ? market.id : null, ref);
  const probability = market ? wormBinaryProbability(book, market) : null;
  const price = probability?.[side];
  const shares = amount > 0 && price > 0 ? amount / price : 0;
  const payout = shares;

  if (!market) return null;
  const label = localizeWormMarket(market, lang).title;
  return (
    <aside ref={ref} className="worm-event-trade" aria-label={en ? 'Trade' : 'Operar'} data-worm-trade-panel={market.id}>
      <div className="worm-event-trade-head">
        {logo && <img src={logo} alt="" />}
        <div>
          <span className="worm-event-trade-event">{eventTitle}</span>
          <strong>{label} · <em className={`is-${side}`}>{side === 'yes' ? (en ? 'Yes' : 'Sí') : 'No'}</em></strong>
        </div>
      </div>
      <div className="worm-event-trade-tabs" role="presentation">
        <span aria-current="true">{en ? 'Buy' : 'Comprar'}</span>
      </div>
      <div className="worm-event-trade-sides">
        {['yes', 'no'].map(option => (
          <button key={option} type="button" className={`worm-event-trade-side is-${option}`}
            aria-pressed={side === option} onClick={() => onSide(option)}>
            {option === 'yes' ? (en ? 'Yes' : 'Sí') : 'No'} {wormCents(probability?.[option])}
          </button>
        ))}
      </div>
      <div className="worm-event-trade-amount">
        <span>{en ? 'Amount' : 'Monto'}</span>
        <strong className="points-ui-number">{wormDollars(amount, lang)}</strong>
      </div>
      <div className="worm-event-trade-steps">
        {amount > 0 && <button type="button" onClick={() => setAmount(0)}>{en ? 'Clear' : 'Borrar'}</button>}
        {STEPS.map(step => (
          <button key={step} type="button" onClick={() => setAmount(value => value + step)}>+${step}</button>
        ))}
      </div>
      {amount > 0 && price > 0 && (
        <p className="worm-event-trade-estimate">
          {en ? 'To win' : 'Para ganar'} <strong>{wormDollars(payout, lang)}</strong>
          <span> · {wormCents(price)} {en ? 'avg.' : 'prom.'}</span>
        </p>
      )}
      <button type="button" className="worm-event-trade-cta" disabled={!tradable || market.state !== 'open'}
        onClick={() => onTrade({ market, side, amount })} data-worm-trade-submit>
        {en ? 'Trade' : 'Operar'}
      </button>
      {!tradable && (
        <p className="worm-event-trade-note">
          {en ? 'This contract is not trading on Devnet yet.' : 'Este contrato aún no opera en Devnet.'}
        </p>
      )}
      <p className="worm-event-trade-note">
        {en ? 'Devnet demo with test MXNP. Prices come from Worm.' : 'Demo en Devnet con MXNP de prueba. Precios de Worm.'}
      </p>
    </aside>
  );
}

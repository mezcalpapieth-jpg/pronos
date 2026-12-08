import React, { useId, useRef, useState } from 'react';
import { odds, time } from '@app/components/WormMarketReadout.jsx';
import { SOLANA_RECORDING_PURCHASE_MAX_MINOR, WORM_SOLANA_DEMO } from '../../../../shared/worm-solana-demo.js';
import { useSolanaRecordingSession } from '../lib/solanaRecordingSession.jsx';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { wormLastYesTrade } from '../lib/wormMarketDisplay.js';
import { wormOutcomeOptions } from '../lib/wormOutcomePreview.js';
import { wormDisplayedQuote } from '../lib/wormQuoteCache.js';
import { Button, Input, Tabs } from '../ui/index.jsx';
import './WormRecordingTrade.css';

const BUY_AMOUNTS = [10, 25, 50, 100];
const PRICE_SCALE = 10_000;

const ERRORS = {
  recording_login_required: ['Vuelve a iniciar tu sesión de demo.', 'Sign in to the demo again.'],
  recording_admin_required: ['Esta operación requiere acceso de presentador.', 'This trade requires presenter access.'],
  recording_wallet_approval_required: ['Autoriza tu cartera de demo desde Saldo.', 'Approve your demo wallet under Balance.'],
  recording_insufficient_demo_funds: ['Saldo de demo insuficiente.', 'Insufficient demo funds.'],
  recording_insufficient_shares: ['La cantidad supera tu posición de demo.', 'That quantity exceeds your demo position.'],
  recording_market_unavailable: ['Este mercado ya no está disponible para operar en la demo.', 'This market is no longer available for demo trading.'],
  recording_position_limit: ['Vende una posición de demo antes de abrir otra.', 'Sell a demo position before opening another.'],
  recording_invalid_amount: ['Revisa el importe de la operación.', 'Check the trade amount.'],
};

function priceBps(value) {
  if (value == null || value === '') return null;
  const bps = Math.round(Number(value) * PRICE_SCALE);
  return Number.isInteger(bps) && bps > 0 && bps < PRICE_SCALE ? bps : null;
}

function recordingPrice(market, book, outcome, field) {
  const quote = wormDisplayedQuote(book, outcome, field);
  const bps = priceBps(quote?.price);
  if (bps != null) return { bps, kind: quote.reference ? 'observed' : 'worm', observedAt: quote.observedAt };

  const probability = priceBps(outcome === 'yes' ? market.probabilityYes : market.probabilityNo);
  const reference = probability ?? (outcome === 'yes' ? priceBps(wormLastYesTrade(market)) : null);
  if (reference != null) return { bps: reference, kind: 'reference' };
  if (market.id === WORM_SOLANA_DEMO.marketId) return { bps: 5_000, kind: 'replay' };
  return null;
}

function parseMinor(value) {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return 0;
  const minor = Math.round(Number(value.replace(',', '.')) * 100);
  return Number.isSafeInteger(minor) ? minor : 0;
}

export default function WormRecordingTrade({ market, lang, quotes, side, onSide, outcome, onOutcome, onOpenLogin, showMarketTitle }) {
  const en = lang === 'en';
  const ref = useRef(null);
  const inputId = useId();
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const { session, pending, unavailable, act } = useSolanaRecordingSession();
  const panelBook = useWormCardBook(quotes === undefined && market.state === 'open' ? market.id : null, ref);
  const book = quotes === undefined ? panelBook : quotes;
  const selling = side === 'sell';
  const field = selling ? 'bestBid' : 'bestAsk';
  const options = wormOutcomeOptions(market, lang).map(option => ({ ...option, price: recordingPrice(market, book, option.side, field) }));
  const selectedPrice = options.find(option => option.side === outcome)?.price;
  const quantity = parseMinor(amount);
  const sharesMinor = selectedPrice && !selling ? Math.floor(quantity * PRICE_SCALE / selectedPrice.bps) : 0;
  const proceedsMinor = selectedPrice && selling ? Number(BigInt(quantity) * BigInt(selectedPrice.bps) / BigInt(PRICE_SCALE)) : 0;
  const position = session?.positions?.find(item => item.marketId === market.id && item.side === outcome);
  const lastTrade = session?.lastTrade?.marketId === market.id ? session.lastTrade : null;
  const money = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' });
  const shares = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 2 });
  const formatMoney = minor => money.format(minor / 100);
  const formatShares = minor => shares.format(minor / 100);
  const presenter = session?.role === 'admin';
  const canTrade = presenter && session.walletApproved && (selling ? position?.sharesMinor > 0 : session.funded);
  const validQuantity = selling
    ? quantity > 0 && quantity <= (position?.sharesMinor ?? 0)
    : quantity > 0 && quantity <= Math.min(SOLANA_RECORDING_PURCHASE_MAX_MINOR, session?.balanceMinor ?? 0);

  function chooseSide(next) {
    setAmount('');
    setError('');
    onSide(next);
  }

  function chooseOutcome(next) {
    setError('');
    onOutcome(next);
  }

  async function submit(event) {
    event.preventDefault();
    if (pending || unavailable) return;
    if (!session) {
      onOpenLogin?.();
      return;
    }
    if (!canTrade || !validQuantity || !selectedPrice) return;
    setError('');
    try {
      await act(selling ? 'trade_sell' : 'trade_buy', {
        marketId: market.id, side: outcome, priceBps: selectedPrice.bps,
        ...(selling ? { sharesMinor: quantity } : { amountMinor: quantity }),
      });
      setAmount('');
    } catch (failure) {
      const label = ERRORS[failure.code ?? failure.message];
      setError(label?.[en ? 1 : 0] ?? (en ? 'The simulated trade could not be completed.' : 'No se pudo completar la operación simulada.'));
    }
  }

  return (
    <div className="worm-recording-trade" ref={ref} data-worm-recording-trade={market.id}>
      <header className="worm-recording-trade-heading">
        <h2>{en ? 'Trade' : 'Operar'}</h2>
        <span>{en ? 'Simulation' : 'Simulación'}</span>
      </header>
      {showMarketTitle && <p className="worm-recording-trade-contract">{market.title}</p>}
      <form className="worm-recording-trade-controls" onSubmit={submit} aria-busy={pending}>
        <Tabs label={en ? 'Trade type' : 'Tipo de operación'} options={[
          { value: 'buy', label: en ? 'Buy' : 'Comprar' }, { value: 'sell', label: en ? 'Sell' : 'Vender' },
        ]} value={side} onChange={chooseSide} />
        <div className="worm-recording-trade-outcomes" role="group" aria-label={en ? 'Outcome' : 'Resultado'}>
          {options.map(option => (
            <button type="button" className={`worm-recording-trade-outcome--${option.side}`} key={option.side}
              aria-pressed={outcome === option.side} onClick={() => chooseOutcome(option.side)}>
              <span>{option.label}</span>
              <strong>{option.price ? odds(option.price.bps / PRICE_SCALE, lang) : '—'}</strong>
            </button>
          ))}
        </div>
        <PriceSource price={selectedPrice} lang={lang} />
        <div className="worm-recording-trade-amount">
          <label htmlFor={inputId}>{selling ? (en ? 'Shares to sell' : 'Participaciones a vender') : (en ? 'Amount in MXN' : 'Monto en MXN')}</label>
          <Input id={inputId} type="text" inputMode="decimal" value={amount} placeholder="0.00"
            onChange={event => { setAmount(event.target.value); setError(''); }} disabled={!canTrade || pending} />
          {canTrade && <div className="worm-recording-trade-presets">
            {selling ? (
              <Button type="button" disabled={pending} onClick={() => setAmount(String(position.sharesMinor / 100))}>
                {en ? 'Sell all' : 'Vender todo'}
              </Button>
            ) : BUY_AMOUNTS.map(value => (
              <Button type="button" key={value} disabled={pending || value * 100 > session.balanceMinor}
                onClick={() => setAmount(String(value))}>{value} MXN</Button>
            ))}
          </div>}
        </div>
        {presenter && <dl className="worm-recording-trade-totals">
          <div><dt>{en ? 'Demo balance' : 'Saldo de demo'}</dt><dd>{formatMoney(session.balanceMinor)}</dd></div>
          {position && <div><dt>{en ? 'Open position' : 'Posición abierta'}</dt>
            <dd>{formatShares(position.sharesMinor)} {en ? 'shares' : 'participaciones'}</dd></div>}
          {canTrade && selling && validQuantity && selectedPrice && <div>
            <dt>{en ? 'Estimated proceeds' : 'Recibirías'}</dt><dd>{formatMoney(proceedsMinor)}</dd>
          </div>}
          {canTrade && !selling && validQuantity && sharesMinor > 0 && <>
            <div><dt>{en ? 'Shares' : 'Participaciones'}</dt><dd>{formatShares(sharesMinor)}</dd></div>
            <div><dt>{en ? 'Payout if correct' : 'Cobro si aciertas'}</dt><dd>{formatMoney(sharesMinor)}</dd></div>
            <div><dt>{en ? 'Profit if correct' : 'Ganancia si aciertas'}</dt><dd>{formatMoney(sharesMinor - quantity)}</dd></div>
          </>}
        </dl>}
        <TradeGuidance session={session} selling={selling} position={position} quantity={quantity} lang={lang} />
        {unavailable && <p className="worm-recording-trade-note" role="status">
          {en ? 'Demo sign-in is unavailable.' : 'El acceso a la demo no está disponible.'}
        </p>}
        <Button type="submit" variant="primary" disabled={pending || unavailable || Boolean(session && (!canTrade || !validQuantity || !selectedPrice))}
          data-worm-trade-submit>
          {!session ? (en ? 'Sign in to trade' : 'Inicia sesión para operar')
            : selling ? (en ? 'Confirm simulated sell' : 'Confirmar venta simulada')
              : (en ? 'Confirm simulated buy' : 'Confirmar compra simulada')}
        </Button>
        {error && <p className="worm-recording-trade-note" role="alert">{error}</p>}
      </form>
      <div role="status">
        {lastTrade && <p className="worm-recording-trade-receipt">
          <strong>{lastTrade.kind === 'sell' ? (en ? 'Simulated sell confirmed' : 'Venta simulada confirmada')
            : (en ? 'Simulated buy confirmed' : 'Compra simulada confirmada')}</strong>
          <span>{options.find(option => option.side === lastTrade.side)?.label} · {formatShares(lastTrade.sharesMinor)}{' '}
            {en ? 'shares' : 'participaciones'} · {formatMoney(lastTrade.amountMinor)}</span>
        </p>}
      </div>
    </div>
  );
}

function PriceSource({ price, lang }) {
  const en = lang === 'en';
  const source = {
    worm: en ? 'Worm price' : 'Precio de Worm',
    observed: en ? 'Last observed Worm quote' : 'Último precio observado de Worm',
    reference: en ? 'Worm reference price' : 'Precio de referencia de Worm',
    replay: en ? '50% price for the $50 SOL replay' : 'Precio de 50% para la repetición de SOL a 50 USD',
  };
  return <p className="worm-recording-trade-note">
    {price ? source[price.kind] : (en ? 'Worm has no price for this order.' : 'Worm no muestra un precio para esta orden.')}
    {price?.observedAt && <> · <time dateTime={price.observedAt}>{time(price.observedAt, lang)}</time></>}
  </p>;
}

function TradeGuidance({ session, selling, position, quantity, lang }) {
  if (!session) return null;
  const en = lang === 'en';
  let note;
  if (session.role !== 'admin') note = en ? 'Guest demo balances are 0 MXN. Presenters can simulate trades.' : 'El saldo de invitados es de 0 MXN. Los presentadores pueden simular operaciones.';
  else if (!session.walletApproved) note = en ? 'Approve your demo wallet under Balance.' : 'Autoriza tu cartera de demo desde Saldo.';
  else if (!session.funded) note = en ? 'Add demo funds under Balance to get started.' : 'Agrega fondos de demo desde Saldo para empezar.';
  else if (selling && !position?.sharesMinor) note = en ? 'You have no shares of this outcome to sell.' : 'No tienes participaciones de este resultado para vender.';
  else if (selling && quantity > position.sharesMinor) note = en ? 'Your position has fewer shares.' : 'Tu posición tiene menos participaciones.';
  else if (!selling && quantity > SOLANA_RECORDING_PURCHASE_MAX_MINOR) {
    const maximum = SOLANA_RECORDING_PURCHASE_MAX_MINOR / 100;
    note = en ? `The limit is MXN ${maximum} per simulated purchase.` : `El límite es de ${maximum} MXN por compra simulada.`;
  }
  else if (!selling && (session.balanceMinor === 0 || quantity > session.balanceMinor)) note = en ? 'Your demo balance is insufficient.' : 'Tu saldo de demo es insuficiente.';
  return note ? <p className="worm-recording-trade-note" role="status">{note}</p> : null;
}

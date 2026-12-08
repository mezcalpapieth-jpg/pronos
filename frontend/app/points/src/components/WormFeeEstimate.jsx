import React, { useEffect, useRef, useState } from 'react';
import { WORM_TICKETS_MXN } from '@app/lib/wormPreview.js';
import { isWormMaxSpendMxn, isWormShareAmount, WORM_MAX_SPEND_MXN, WORM_MAX_SHARE_AMOUNT } from '../../../../shared/worm-trade-amounts.js';
import { wormTradeEstimate } from '@app/lib/wormTradeEstimate.js';
import { odds, time } from '@app/components/WormMarketReadout.jsx';
import { WormTradeAmount, WormTradeCurrencyNote } from '@app/components/WormTradeEstimateRows.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { Button, Input, Tabs } from '../ui/index.jsx';

function amount(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function FeeBreakdown({ quote, estimate, lang }) {
  const en = lang === 'en';
  const locale = en ? 'en-US' : 'es-MX';
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const fee = amount(quote.fees?.providerFeeAmount);
  const selling = quote.side === 'sell';
  const providerEstimate = quote.kind === 'provider_estimate';
  const gross = amount(quote.estimatedGrossUSDC);
  const average = amount(quote.averagePrice);
  const shares = amount(quote.shares);
  const debit = amount(quote.fees?.providerFundsNeeded);
  const budget = amount(quote.usdcAmount);
  const feeRate = amount(quote.disclosedFeeBps);
  const cap = amount(quote.feeCapBps);
  const unverified = en ? 'Unverified' : 'Sin verificar';

  return (
    <details className="worm-fee-breakdown">
      <summary>{en ? 'Fees and calculations' : 'Comisiones y cálculos'}</summary>
      <dl>
        {selling && quote.shareAmount && <div>
          <dt>{en ? 'Requested shares' : 'Participaciones solicitadas'}</dt>
          <dd>{decimal.format(quote.shareAmount)}</dd>
        </div>}
        {!selling && budget != null && <div>
          <dt>{en ? 'Maximum spend in USDC' : 'Gasto máximo en USDC'}</dt>
          <dd>{decimal.format(budget)} USDC</dd>
        </div>}
        <div>
          <dt>{selling ? (en ? 'Estimated shares sold' : 'Participaciones de venta estimadas')
            : (en ? 'Estimated shares bought' : 'Participaciones de compra estimadas')}</dt>
          <dd>{shares == null ? '—' : decimal.format(shares)}</dd>
        </div>
        {average != null && <div>
          <dt>{en ? 'Average price' : 'Precio promedio'}</dt>
          <dd>{odds(average, lang)}</dd>
        </div>}
        {!selling && gross != null && <div>
          <dt>{en ? 'Estimated filled notional' : 'Importe estimado de ejecución'}</dt>
          <dd><WormTradeAmount value={gross} rate={estimate.fxRate} lang={lang} /></dd>
        </div>}
        <div>
          <dt>{selling ? (en ? 'Closing fee' : 'Comisión de cierre') : (en ? 'Reported opening fee' : 'Comisión de apertura reportada')}</dt>
          <dd><WormTradeAmount value={fee} rate={estimate.fxRate} lang={lang} missing={unverified} /></dd>
        </div>
        {!selling && <div>
          <dt>{en ? 'Reported opening debit' : 'Cargo total de apertura reportado'}</dt>
          <dd><WormTradeAmount value={debit} rate={estimate.fxRate} lang={lang} missing={unverified} /></dd>
        </div>}
        {feeRate != null && <div>
          <dt>{en ? 'Opening fee / filled notional' : 'Comisión de apertura / importe ejecutado'}</dt>
          <dd>{odds(feeRate / 10_000, lang)}</dd>
        </div>}
        {!selling && <div>
          <dt>{en ? 'Payout per winning share' : 'Pago por participación ganadora'}</dt>
          <dd><WormTradeAmount value={1} rate={estimate.fxRate} lang={lang} /></dd>
        </div>}
        {cap != null && <div>
          <dt>{en ? 'Combined trading fee cap' : 'Límite total de comisiones de negociación'}</dt>
          <dd>{odds(cap / 10_000, lang)} · {quote.feeCapStatus === 'disclosed_fee_exceeds_cap'
            ? (en ? 'Reported fee exceeds cap' : 'La comisión reportada supera el límite')
            : unverified}</dd>
        </div>}
      </dl>
      <p className="external-panel-note">
        {selling
          ? (en ? 'The estimate uses visible bids. Net proceeds need a closing fee. Profit or loss also needs the purchase cost of the shares sold.'
            : 'La estimación usa las órdenes de compra visibles. El importe neto requiere la comisión de cierre. La ganancia o pérdida también requiere el costo de compra de las participaciones vendidas.')
          : providerEstimate
            ? (en ? 'Net profit depends on the fees that apply at settlement. Worm’s estimate only reports the opening amounts.'
              : 'La ganancia neta depende de las comisiones que se apliquen al liquidar. La estimación de Worm solo informa los montos de apertura.')
            : (en ? 'Uses visible asks. Fees and total costs are still unverified.' : 'Usa las órdenes de venta visibles. Las comisiones y el costo total están por confirmar.')}
      </p>
      <WormTradeCurrencyNote rate={estimate.fxRate} lang={lang} className="external-panel-note" />
    </details>
  );
}

function PayoutSummary({ quote, pending, selling, lang }) {
  const en = lang === 'en';
  const estimate = wormTradeEstimate(quote);
  const unavailable = quote?.status === 'unavailable';
  return (
    <>
      <div className="worm-fee-payout" aria-live="polite">
        <div>
          <strong>{selling ? (en ? 'Estimated gross proceeds' : 'Importe bruto estimado de la venta')
            : (en ? 'Total payout if correct' : 'Pago total si aciertas')}</strong>
          <small>{selling ? (en ? 'Before closing fees' : 'Antes de comisiones de cierre')
            : (en ? 'Gross estimate before settlement fees' : 'Estimación bruta antes de comisiones de liquidación')}</small>
        </div>
        {pending ? <span>{en ? 'Calculating…' : 'Calculando…'}</span>
          : <WormTradeAmount value={estimate.gross} rate={estimate.fxRate} lang={lang} missing="—" />}
      </div>
      {quote?.status === 'partial' && <p className="external-panel-note" role="status">{en
        ? 'Available liquidity only covers part of this amount.' : 'La liquidez disponible cubre solo parte de este monto.'}</p>}
      {unavailable && <p className="external-panel-note" role="status">{quote.budgetStatus === 'exceeds_budget'
        ? (en ? 'Worm could not estimate a purchase within your maximum spend.' : 'Worm no pudo estimar una compra dentro de tu gasto máximo.')
        : (en ? 'Worm has no estimate for this selection.' : 'Worm no ofrece una estimación para esta selección.')}</p>}
      {quote && !unavailable && quote.budgetStatus === 'unverified' && <p className="external-panel-note" role="status">{en
        ? 'The total wallet debit is unverified.' : 'El cargo total a tu cartera está por confirmar.'}</p>}
      {quote && !unavailable && <FeeBreakdown quote={quote} estimate={estimate} lang={lang} />}
    </>
  );
}

export default function WormFeeEstimate({ marketId, lang, side, onSideChange, outcome, onOutcomeChange, outcomes }) {
  const en = lang === 'en';
  const [maxSpend, setMaxSpend] = useState(String(WORM_TICKETS_MXN[0]));
  const [shareAmount, setShareAmount] = useState('');
  const [result, setResult] = useState(null);
  const request = useRef(null);
  const active = result?.side === side && result.outcome === outcome ? result : null;
  const selling = side === 'sell';
  const inputValue = selling ? shareAmount : maxSpend;
  useEffect(() => {
    setResult(null);
    return () => request.current?.abort();
  }, [side, outcome]);

  function changeSelection(setValue, current, value) {
    if (value === current) return;
    request.current?.abort();
    setResult(null);
    setValue(value);
  }

  async function estimate(event) {
    event.preventDefault();
    request.current?.abort();
    const selection = { side, outcome };
    const decimal = inputValue.trim().replace(',', '.').replace(/^\./, '0.');
    if (!(selling ? isWormShareAmount(decimal) : isWormMaxSpendMxn(decimal))) {
      setResult({ ...selection, invalidAmount: true });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setResult({ ...selection, pending: true });
    try {
      const ticket = selling ? { shareAmount: decimal } : { maxSpendMxn: decimal };
      const quote = await wormClient.trade({ marketId, side, outcome, ...ticket }, { signal: controller.signal });
      if (!controller.signal.aborted) setResult({ ...selection, quote });
    } catch {
      if (!controller.signal.aborted) setResult({ ...selection, failed: true });
    }
  }

  const amounts = new Intl.NumberFormat(en ? 'en-US' : 'es-MX');
  const sides = [{ value: 'buy', label: en ? 'Buy' : 'Compra' }, { value: 'sell', label: en ? 'Sell' : 'Venta' }];
  const max = amounts.format(selling ? WORM_MAX_SHARE_AMOUNT : WORM_MAX_SPEND_MXN);
  const inputError = selling
    ? (en ? `Enter 0.000001 to ${max} shares with up to 6 decimal places.`
      : `Ingresa de 0.000001 a ${max} participaciones con hasta 6 decimales.`)
    : (en ? `Enter 0.01 to ${max} MXNB with up to 2 decimal places.`
      : `Ingresa de 0.01 a ${max} MXNB con hasta 2 decimales.`);

  return (
    <section className="worm-market-facts worm-fee-estimate" aria-labelledby="worm-fee-heading">
      <h2 id="worm-fee-heading">{en ? 'Trade estimate' : 'Estimación de operación'}</h2>
      <form className="worm-fee-controls" onSubmit={estimate} aria-busy={Boolean(active?.pending)}>
        <Tabs label={en ? 'Trade type' : 'Tipo de operación'} options={sides} value={side}
          onChange={value => changeSelection(onSideChange, side, value)} />
        <div className="worm-fee-outcomes" role="group" aria-label={en ? 'Outcome to estimate' : 'Resultado para estimar'}>
          {outcomes.map(option => {
            const quote = selling ? option.sellQuote : option.buyQuote;
            return (
              <button key={option.side} type="button" className={`worm-fee-outcome--${option.side}`}
                aria-pressed={option.side === outcome}
                onClick={() => changeSelection(onOutcomeChange, outcome, option.side)}>
                <span>{option.label}</span>
                {quote && <strong>{odds(quote.price, lang)}</strong>}
                {quote?.reference && <small title={time(quote.observedAt, lang)}>{en ? 'Last' : 'Último'}</small>}
              </button>
            );
          })}
        </div>
        <label className="worm-fee-input">
          <span>{selling ? (en ? 'Shares to sell' : 'Participaciones a vender')
            : (en ? 'Maximum spend (MXNB)' : 'Gasto máximo (MXNB)')}</span>
          <Input value={inputValue} onChange={event => changeSelection(selling ? setShareAmount : setMaxSpend, inputValue, event.target.value)}
            inputMode="decimal" maxLength={14} autoComplete="off" placeholder={selling ? '0.000000' : '0.00'}
            aria-invalid={active?.invalidAmount || undefined} aria-describedby={active?.invalidAmount ? 'worm-fee-amount-error' : undefined} />
        </label>
        {active?.invalidAmount && <p id="worm-fee-amount-error" role="alert" className="external-panel-note">{inputError}</p>}
        {!selling && <Tabs label={en ? 'Quick amounts in MXNB' : 'Montos rápidos en MXNB'} value={maxSpend}
          options={WORM_TICKETS_MXN.map(value => ({ value: String(value), label: amounts.format(value) + ' MXNB' }))}
          onChange={value => changeSelection(setMaxSpend, maxSpend, value)} />}
        <Button type="submit" variant="primary" disabled={active?.pending}>
          {active?.pending ? (en ? 'Calculating…' : 'Calculando…')
            : selling ? (en ? 'Estimate sell' : 'Estimar venta') : (en ? 'Estimate buy' : 'Estimar compra')}
        </Button>
      </form>
      <PayoutSummary quote={active?.quote} pending={active?.pending} selling={selling} lang={lang} />
      <p className="external-panel-note">
        {en ? '1× simulation. No order is placed.' : 'Simulación a 1×. No se envía ninguna orden.'}
      </p>
      {active?.failed && <p role="alert">{en ? 'Trade estimate is temporarily unavailable.' : 'La estimación de operación no está disponible por ahora.'}</p>}
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { WORM_TICKETS_MXN } from '@app/lib/wormPreview.js';
import { odds } from '@app/components/WormMarketReadout.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import { wormOutcomeOptions } from '../lib/wormOutcomePreview.js';
import { Button, Tabs } from '../ui/index.jsx';

function amount(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function FeeBreakdown({ quote, lang }) {
  const en = lang === 'en';
  const locale = en ? 'en-US' : 'es-MX';
  const pesos = new Intl.NumberFormat(locale, { style: 'currency', currency: 'MXN', currencyDisplay: 'code' });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const fee = amount(quote.fees?.providerFeeAmount);
  const fx = amount(quote.fxRate);
  const selling = quote.side === 'sell';
  const providerEstimate = quote.kind === 'provider_estimate';
  const gross = amount(quote.estimatedGrossUSDC);
  const debit = amount(quote.fees?.providerFundsNeeded);
  const feeRate = amount(quote.disclosedFeeBps);
  const cap = amount(quote.feeCapBps);
  const unverified = en ? 'Unverified' : 'Sin verificar';
  const usdc = value => value == null ? '—' : decimal.format(value) + ' USDC';

  if (quote.status === 'unavailable') {
    return <p role="status">{en ? 'Worm has no estimate for this selection.' : 'Worm no ofrece una estimación para esta selección.'}</p>;
  }

  return (
    <div className="worm-fee-breakdown" aria-live="polite">
      {quote.status === 'partial' && <p role="status">{en ? 'Available liquidity only covers part of this amount.' : 'La liquidez disponible cubre solo parte de este monto.'}</p>}
      <dl>
        <div>
          <dt>{selling ? (en ? 'Simulated gross proceeds' : 'Venta bruta simulada') : (en ? 'Estimated filled notional' : 'Importe estimado de ejecución')}</dt>
          <dd>{usdc(gross)}</dd>
        </div>
        <div>
          <dt>{selling ? (en ? 'Closing fee' : 'Comisión de cierre') : (en ? 'Reported opening fee' : 'Comisión de apertura reportada')}</dt>
          <dd>{fee == null ? unverified : <>{usdc(fee)}{fx > 0 && <> · ≈ {pesos.format(fee * fx)}</>}</>}</dd>
        </div>
        {debit != null && <div>
          <dt>{en ? 'Reported opening debit' : 'Cargo total de apertura reportado'}</dt>
          <dd>{usdc(debit)}</dd>
        </div>}
        {feeRate != null && <div>
          <dt>{en ? 'Opening fee / filled notional' : 'Comisión de apertura / importe ejecutado'}</dt>
          <dd>{odds(feeRate / 10_000, lang)}</dd>
        </div>}
        {fx > 0 && <div>
          <dt>{en ? 'Bitso reference exchange rate' : 'Tipo de cambio de referencia de Bitso'}</dt>
          <dd>{decimal.format(fx)} MXN/USD</dd>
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
          ? (en ? 'Uses visible bids. The closing fee and net proceeds are unknown.' : 'Usa las órdenes de compra visibles. La comisión de cierre y el importe neto están por confirmar.')
          : providerEstimate
            ? (en ? 'Worm reports the opening fee and debit separately. The total cost including venue, closing and funding remains unverified.'
              : 'Worm informa la comisión y el cargo de apertura por separado. El costo total con plataforma, cierre y fondeo sigue sin verificarse.')
            : (en ? 'Uses visible asks. Fees and total costs are still unverified.' : 'Usa las órdenes de venta visibles. Las comisiones y el costo total están por confirmar.')}
      </p>
    </div>
  );
}

export default function WormFeeEstimate({ market, lang, initialOutcome }) {
  const en = lang === 'en';
  const [side, setSide] = useState('buy');
  const [outcome, setOutcome] = useState(initialOutcome ?? 'yes');
  const [mxnAmount, setMxnAmount] = useState(WORM_TICKETS_MXN[0]);
  const [result, setResult] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  function changeSelection(setValue, value) {
    request.current?.abort();
    setResult(null);
    setValue(value);
  }

  async function estimate(event) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setResult({ pending: true });
    try {
      const quote = await wormClient.trade({ marketId: market.id, side, outcome, mxnAmount }, { signal: controller.signal });
      if (!controller.signal.aborted) setResult({ quote });
    } catch {
      if (!controller.signal.aborted) setResult({ failed: true });
    }
  }

  const amounts = new Intl.NumberFormat(en ? 'en-US' : 'es-MX');
  const outcomes = wormOutcomeOptions(market, lang).map(({ side, label }) => ({ value: side, label }));
  const sides = [{ value: 'buy', label: en ? 'Buy' : 'Compra' }, { value: 'sell', label: en ? 'Sell' : 'Venta' }];

  return (
    <section className="external-panel worm-market-facts worm-fee-estimate" aria-labelledby="worm-fee-heading">
      <h2 id="worm-fee-heading">{en ? 'Fee estimate' : 'Estimación de comisiones'}</h2>
      <p className="external-panel-note">
        {en ? '1× simulation. No order is placed.' : 'Simulación a 1×. No se envía ninguna orden.'}
      </p>
      <form className="worm-fee-controls" onSubmit={estimate} aria-busy={Boolean(result?.pending)}>
        <Tabs label={en ? 'Trade type' : 'Tipo de operación'} options={sides} value={side}
          onChange={value => changeSelection(setSide, value)} />
        <Tabs label={en ? 'Outcome to estimate' : 'Resultado para estimar'} options={outcomes} value={outcome}
          onChange={value => changeSelection(setOutcome, value)} />
        <Tabs label={en ? 'Amount in MXN' : 'Monto en MXN'} value={mxnAmount}
          options={WORM_TICKETS_MXN.map(value => ({ value, label: amounts.format(value) + ' MXN' }))}
          onChange={value => changeSelection(setMxnAmount, value)} />
        <Button type="submit" disabled={result?.pending}>
          {result?.pending ? (en ? 'Calculating…' : 'Calculando…') : (en ? 'Calculate' : 'Calcular')}
        </Button>
      </form>
      {result?.failed && <p role="alert">{en ? 'Fee estimate is temporarily unavailable.' : 'La estimación de comisiones no está disponible por ahora.'}</p>}
      {result?.quote && <FeeBreakdown quote={result.quote} lang={lang} />}
    </section>
  );
}

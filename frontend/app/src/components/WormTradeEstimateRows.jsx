import React from 'react';
import './WormTradeEstimateRows.css';

export function WormTradeAmount({ value, rate, lang, signed = false, missing }) {
  const en = lang === 'en';
  const locale = en ? 'en-US' : 'es-MX';
  if (value == null) return missing ?? (en ? 'Unavailable' : 'No disponible');

  const sign = signed && value > 0 ? '+' : '';
  const usdc = `${sign}${new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value)} USDC`;
  if (rate == null) return usdc;

  const converted = value * rate;
  const subcent = converted !== 0 && Math.abs(converted) < 0.01;
  const mxnb = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: subcent ? 6 : 2 });
  return (
    <span className="worm-trade-amount">
      <strong>≈ {sign}{mxnb.format(converted)} MXNB</strong>
      <small>{usdc}</small>
    </span>
  );
}

export default function WormTradeEstimateRows({ estimate, side, lang }) {
  const en = lang === 'en';
  const { gross, closingFee, net, pnl, fxRate } = estimate;
  return side === 'sell' ? <>
    <div><dt>{en ? 'Estimated gross proceeds' : 'Importe bruto estimado de la venta'}</dt>
      <dd><WormTradeAmount value={gross} rate={fxRate} lang={lang} /></dd></div>
    <div><dt>{en ? 'Estimated net proceeds' : 'Importe neto estimado de la venta'}</dt>
      <dd><WormTradeAmount value={net} rate={fxRate} lang={lang} /></dd></div>
    <div><dt>{en ? 'Profit or loss' : 'Ganancia o pérdida'}</dt>
      <dd><WormTradeAmount value={pnl} rate={fxRate} lang={lang} signed /></dd></div>
  </> : <>
    <div><dt>{en ? 'Gross payout if correct' : 'Pago bruto si aciertas'}</dt>
      <dd><WormTradeAmount value={gross} rate={fxRate} lang={lang} /></dd></div>
    {closingFee != null && <div><dt>{en ? 'Estimated closing fee if correct' : 'Comisión de cierre estimada si aciertas'}</dt>
      <dd><WormTradeAmount value={closingFee} rate={fxRate} lang={lang} /></dd></div>}
    <div><dt>{en ? 'Net profit if correct' : 'Ganancia neta si aciertas'}</dt>
      <dd><WormTradeAmount value={pnl} rate={fxRate} lang={lang} signed /></dd></div>
  </>;
}

export function WormTradeCurrencyNote({ rate, lang, className }) {
  const en = lang === 'en';
  if (rate == null) return <p className={className}>{en
    ? 'MXNB conversion is unavailable for this quote. Amounts are shown in USDC.'
    : 'La conversión a MXNB no está disponible para esta cotización. Los montos se muestran en USDC.'}</p>;
  const decimal = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  return <p className={className}>{en
    ? `Estimated MXNB uses Bitso’s quote-time rate of ${decimal.format(rate)} MXN/USD, with 1 USDC ≈ 1 USD and 1 MXNB ≈ 1 MXN. Worm settles in USDC.`
    : `El MXNB estimado usa el tipo de cambio de Bitso al cotizar de ${decimal.format(rate)} MXN/USD, con 1 USDC ≈ 1 USD y 1 MXNB ≈ 1 MXN. Worm liquida en USDC.`}</p>;
}

import React from 'react';
import './WormTradeEstimateRows.css';

export function WormTradeAmount({ value, rate, lang, missing }) {
  const en = lang === 'en';
  const locale = en ? 'en-US' : 'es-MX';
  if (value == null) return missing ?? (en ? 'Unavailable' : 'No disponible');

  const usdc = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value)} USDC`;
  if (rate == null) return usdc;

  const converted = value * rate;
  const subcent = converted !== 0 && Math.abs(converted) < 0.01;
  const mxnb = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: subcent ? 6 : 2 });
  return (
    <span className="worm-trade-amount">
      <strong>≈ {mxnb.format(converted)} MXNB</strong>
      <small>{usdc}</small>
    </span>
  );
}

export default function WormTradeEstimateRows({ estimate, side, lang }) {
  const en = lang === 'en';
  const selling = side === 'sell';
  return <div>
    <dt>{selling
      ? (en ? 'Estimated gross proceeds' : 'Importe bruto estimado de la venta')
      : (en ? 'Gross payout if correct' : 'Pago bruto si aciertas')}</dt>
    <dd><WormTradeAmount value={estimate.gross} rate={estimate.fxRate} lang={lang} /></dd>
  </div>;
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

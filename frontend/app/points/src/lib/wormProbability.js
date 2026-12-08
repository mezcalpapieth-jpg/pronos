// Polymarket-style cents with one decimal: 0.375 -> "37.5¢".
export function wormCents(price) {
  if (!Number.isFinite(price)) return '—';
  if (price > 0 && price < 0.001) return '<0.1¢';
  const cents = Math.round(price * 1000) / 10;
  return `${cents.toFixed(1).replace(/\.0$/, '')}¢`;
}

// Solana recording mode shows every amount as its peso equivalent: balances
// are USDC underneath, and Worm volumes and prices are in USD(C).
let mxnPerUsd = null;

export function setWormMxnRate(rate) {
  mxnPerUsd = Number(rate) > 0 ? Number(rate) : null;
}

export const wormShowsPesos = () => mxnPerUsd != null;

export function wormDollars(amount, lang) {
  if (!Number.isFinite(amount)) return '—';
  if (mxnPerUsd) {
    const pesos = amount * mxnPerUsd;
    return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'es-MX', {
      style: 'currency', currency: 'MXN', currencyDisplay: 'code',
      maximumFractionDigits: pesos >= 100 ? 0 : 2, minimumFractionDigits: 0,
    }).format(pesos);
  }
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'es-MX', {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: amount >= 100 ? 0 : 2, minimumFractionDigits: 0,
  }).format(amount);
}

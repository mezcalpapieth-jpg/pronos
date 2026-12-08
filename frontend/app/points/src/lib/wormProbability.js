// Polymarket-style cents with one decimal: 0.375 -> "37.5¢".
export function wormCents(price) {
  if (!Number.isFinite(price)) return '—';
  if (price > 0 && price < 0.001) return '<0.1¢';
  const cents = Math.round(price * 1000) / 10;
  return `${cents.toFixed(1).replace(/\.0$/, '')}¢`;
}

export function wormDollars(amount, lang) {
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'es-MX', {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: amount >= 100 ? 0 : 2, minimumFractionDigits: 0,
  }).format(amount);
}

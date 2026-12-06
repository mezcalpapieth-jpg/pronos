const MAX_FX_AGE_MS = 120_000;

function amount(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (!/^\d{1,15}(?:\.\d{1,12})?$/.test(String(value))) return null;
  return Number(value);
}

export function wormTradeEstimate(quote) {
  if (!quote || !['buy', 'sell'].includes(quote.side) || !['estimated', 'partial'].includes(quote.status)) {
    return { gross: null, fxRate: null };
  }

  const rate = amount(quote.fxRate);
  const age = Date.parse(quote.observedAt) - Date.parse(quote.fxObservedAt);
  const fxRate = rate > 0 && age >= -5_000 && age < MAX_FX_AGE_MS ? rate : null;
  const shares = amount(quote.shares);
  if (!(shares > 0)) return { gross: null, fxRate };

  // The gross winning payout assumes $1 per share for a full binary win at 1×.
  const gross = quote.side === 'sell' ? amount(quote.estimatedGrossUSDC) : quote.leverage === 1 ? shares : null;
  return { gross, fxRate };
}

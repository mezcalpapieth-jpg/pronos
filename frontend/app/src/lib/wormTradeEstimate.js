const SCALE = 1_000_000_000_000n;
const MAX_FX_AGE_MS = 120_000;

function units(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d{1,15})(?:\.(\d{1,12}))?$/.exec(String(value));
  if (!match) return null;
  return BigInt(match[1]) * SCALE + BigInt((match[2] ?? '').padEnd(12, '0'));
}

function number(value) {
  return value == null ? null : Number(value) / Number(SCALE);
}

function closingRate(quote) {
  // The provider estimate is requested from the market's default backend.
  const { config, fees, provider, venues } = quote.market ?? {};
  if (!provider || provider === 'orderbook') return null;
  const published = [
    ...(Array.isArray(venues) ? venues.filter(venue => venue.venue === provider).map(venue => venue.fees?.closing) : []),
    config?.kind === provider ? fees?.closing : null,
  ].filter(rate => rate != null).map(units);
  const rate = published[0];
  return rate != null && rate <= SCALE && published.every(value => value === rate) ? rate : null;
}

function referenceFx(quote) {
  const rate = units(quote.fxRate);
  const age = Date.parse(quote.observedAt) - Date.parse(quote.fxObservedAt);
  return rate != null && rate > 0n && age >= -5_000 && age < MAX_FX_AGE_MS ? number(rate) : null;
}

export function wormTradeEstimate(quote) {
  const empty = { gross: null, closingFee: null, net: null, pnl: null, fxRate: null };
  if (!quote || !['buy', 'sell'].includes(quote.side) || !['estimated', 'partial'].includes(quote.status)) return empty;

  const fxRate = referenceFx(quote);
  const shares = units(quote.shares);
  if (shares == null || shares === 0n) return { ...empty, fxRate };
  if (quote.side === 'sell') {
    // Visible bids omit executed venue, fees, and the basis of the shares sold.
    return { ...empty, gross: number(units(quote.estimatedGrossUSDC)), fxRate };
  }
  const result = { ...empty, gross: quote.leverage === 1 ? number(shares) : null, fxRate };
  if (result.gross === null || quote.kind !== 'provider_estimate' || quote.status !== 'estimated') return result;

  const funds = units(quote.fees?.providerFundsNeeded);
  const openingFee = units(quote.fees?.providerFeeAmount);
  const rate = closingRate(quote);
  if (funds == null || funds === 0n || funds !== units(quote.usdcAmount)
    || openingFee == null || openingFee > funds || rate == null) return result;

  // Worm includes the opening fee in funds needed. Its closing rate applies to winning proceeds.
  const closingFee = shares * rate / SCALE;
  const net = shares - closingFee;
  return { ...result, closingFee: number(closingFee), net: number(net), pnl: number(net - funds) };
}

// Worm defines the catalog's last_trade_price as the last traded YES price.
export function wormYesReference(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
  const price = Number(value);
  return Number.isFinite(price) && price >= 0 && price <= 1 ? price : null;
}

export function rankWormMarkets(markets, score) {
  return markets.map(market => ({ market, rank: score(market) ?? -Infinity }))
    .sort((a, b) => a.rank === b.rank ? 0 : b.rank - a.rank)
    .map(row => row.market);
}

export function wormContractIsOpen(market, now) {
  return market?.state === 'open' && [market.endAt, market.resolutionAt].every(value => {
    const time = Date.parse(value);
    return !Number.isFinite(time) || time > now;
  });
}

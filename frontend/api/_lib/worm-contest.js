// For a binary contract the distance from even odds is the same on either side.
function contestDistance(value) {
  if (typeof value !== 'string' || !/^(?:0(?:\.\d{1,12})?|1(?:\.0{1,12})?)$/.test(value)) return Infinity;
  return Math.abs(Math.round(Number(value) * 1e12) - 5e11);
}

export function orderWormMarketsByContest(markets, price = market => market.lastTradePrice) {
  return markets.map(market => ({ market, distance: contestDistance(price(market)) }))
    .sort((a, b) => a.distance === b.distance ? 0 : a.distance - b.distance)
    .map(row => row.market);
}

export function wormContractIsOpen(market, now) {
  return market?.state === 'open' && [market.endAt, market.resolutionAt].every(value => {
    const time = Date.parse(value);
    return !Number.isFinite(time) || time > now;
  });
}

export function wormLastYesTrade(market) {
  const raw = market?.lastTradePrice ?? market?.last_trade_price;
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw))) return null;
  const price = Number(raw);
  return Number.isFinite(price) && price >= 0 && price <= 1 ? price : null;
}

export function hasWormMarketVolume(amount) {
  return Number.isFinite(amount) && amount > 0;
}

export function wormEventVolume(markets, rows) {
  const ids = new Set(markets.map(market => market.id));
  let total = 0;
  let known = 0;
  let stale = false;
  for (const id of ids) {
    const row = rows?.get(id);
    if (!hasWormMarketVolume(row?.totalVolume)) continue;
    total += row.totalVolume;
    known += 1;
    stale ||= row.stale === true;
  }
  return { totalVolume: known && Number.isFinite(total) ? total : null, known, count: ids.size, stale };
}

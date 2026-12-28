/**
 * Example account for visitors without one, built from the live markets so
 * the questions, prices and links are real. The holdings are invented and
 * the pages that use this label them as an example.
 */
export const SAMPLE_USER = { username: 'tu_usuario', displayName: 'Tu nombre', balance: 1240 };

const DAY_SECONDS = 24 * 60 * 60;
// [amount put in, entry price relative to today's price]
const OPEN_TRADES = [[300, 0.8], [200, 1.12], [150, 0.9]];
const CLOSED_TRADES = [
  { cost: 200, entryPrice: 0.58, won: true },
  { cost: 100, entryPrice: 0.45, won: false },
  { cost: 250, entryPrice: 0.7, won: true },
];

function tradable(market) {
  const legId = market.legIds?.[0];
  if (market.ammMode === 'parallel' && !legId) return null;
  const price = Number(market.prices?.[0]);
  if (!(price >= 0.05 && price <= 0.9) || !market.outcomes?.[0]) return null;
  return {
    marketId: legId || market.id,
    parentMarketId: legId ? market.id : null,
    question: market.question,
    outcomeLabel: market.outcomes[0],
    price,
  };
}

export function buildSamplePortfolio(activeMarkets, resolvedMarkets, nowMs = Date.now()) {
  const positions = activeMarkets.map(tradable).filter(Boolean).slice(0, OPEN_TRADES.length)
    .map(({ price, ...market }, i) => {
      const [costBasis, entry] = OPEN_TRADES[i];
      const shares = costBasis / Math.min(0.95, price * entry);
      const currentValue = shares * price;
      return {
        ...market,
        outcomeIndex: 0,
        status: 'active',
        shares,
        costBasis,
        currentPrice: price,
        currentValue,
        pnl: currentValue - costBasis,
      };
    });

  const history = resolvedMarkets
    .filter(m => m.outcomes?.length === 2 && m.outcome != null && [0, 1].includes(Number(m.outcome)))
    .slice(0, CLOSED_TRADES.length)
    .map((m, i) => {
      const { cost, entryPrice, won } = CLOSED_TRADES[i];
      return {
        marketId: m.id,
        question: m.question,
        status: 'resolved',
        outcomeStatus: won ? 'won' : 'lost',
        pickedOutcomeLabel: m.outcomes[won ? Number(m.outcome) : 1 - Number(m.outcome)],
        totalInvested: cost,
        netPnl: won ? cost / entryPrice - cost : -cost,
        transactions: [{ side: 'buy' }],
        sample: true,
      };
    });

  const openPnl = positions.reduce((sum, p) => sum + p.pnl, 0);
  const totalPnl = openPnl + history.reduce((sum, m) => sum + m.netPnl, 0);
  const now = Math.floor(nowMs / 1000);
  const steps = 30;

  return {
    positions,
    summary: { currentValue: positions.reduce((sum, p) => sum + p.currentValue, 0), pnl: openPnl },
    history,
    historySummary: {
      marketsTotal: positions.length + history.length,
      marketsWon: history.filter(m => m.outcomeStatus === 'won').length,
      marketsLost: history.filter(m => m.outcomeStatus === 'lost').length,
      totalPnl,
    },
    pnlSeries: positions.length + history.length === 0 ? [] : Array.from({ length: steps + 1 }, (_, i) => {
      const progress = i / steps;
      return {
        t: now - (steps - i) * DAY_SECONDS,
        v: totalPnl * progress + Math.sin(i * 1.3) * totalPnl * 0.12 * Math.sin(Math.PI * progress),
      };
    }),
  };
}

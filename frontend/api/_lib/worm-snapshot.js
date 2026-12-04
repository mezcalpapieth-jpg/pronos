import { getWormBook, getWormHistoryForWindow, getWormMarket } from './worm-public.js';

const DAY_SECONDS = 86_400;
const BUCKET_SECONDS = 1800;
const BOOK_DEPTH = 100;
const CACHE_MS = 15_000;
const CACHE_ENTRIES = 40;
const UNIT = 1_000_000_000_000n;
const BAND = UNIT * 5n / 100n;
const MIN_DEPTH = 500n * UNIT * UNIT;

function units(value) {
  const match = /^(\d+)(?:\.(\d{1,12}))?$/.exec(String(value ?? ''));
  if (!match) return null;
  return BigInt(match[1]) * UNIT + BigInt((match[2] ?? '').padEnd(12, '0'));
}

function price(value) {
  const scaled = units(value);
  return scaled != null && scaled <= UNIT ? scaled : null;
}

function scaledNumber(value, decimals = 12) {
  return value == null ? null : Number(`${value}e-${decimals}`);
}

function bandDepth(levels, middleTwice, limit) {
  let total = 0n;
  let distance = 0n;
  for (const level of levels) {
    // Levels arrive sorted away from the top of the book. Twice the
    // distance preserves precision when the midpoint falls between ticks.
    const levelPrice = price(level.price);
    const difference = 2n * levelPrice - middleTwice;
    distance = difference < 0n ? -difference : difference;
    if (distance > 2n * BAND) break;
    total += levelPrice * units(level.shares);
  }
  return { total, limited: levels.length === limit && distance < 2n * BAND };
}

function readBook(book, lastTradePrice, scope) {
  const bestBid = price(book?.bestBid);
  const bestAsk = price(book?.bestAsk);
  const spread = bestBid != null && bestAsk != null ? bestAsk - bestBid : null;
  if (spread != null && spread <= 0n) {
    throw Object.assign(new Error('worm_invalid_data'), { code: 'worm_invalid_data' });
  }
  const mid = spread == null ? null : scaledNumber((bestBid + bestAsk) * 5n, 13);
  const quality = spread != null ? (spread <= BAND ? 'ok' : 'wide')
    : (bestBid != null || bestAsk != null ? 'one_sided' : 'no_book');

  const bid = spread == null ? null : bandDepth(book.bids, bestBid + bestAsk, book.depthLimit);
  const ask = spread == null ? null : bandDepth(book.asks, bestBid + bestAsk, book.depthLimit);
  return {
    price: {
      mid, bestBid: scaledNumber(bestBid), bestAsk: scaledNumber(bestAsk),
      spread: scaledNumber(spread), lastTrade: scaledNumber(price(lastTradePrice)), quality,
    },
    liquidity: {
      bidUsdc: scaledNumber(bid?.total, 24), askUsdc: scaledNumber(ask?.total, 24),
      bandPoints: 5, scope, depthLimited: Boolean(bid?.limited || ask?.limited),
      sufficient: quality === 'ok' && bid.total >= MIN_DEPTH && ask.total >= MIN_DEPTH,
    },
  };
}

function readMovement(candles, endTime, priceSnapshot) {
  const movement = days => {
    if (priceSnapshot.quality !== 'ok') return null;
    const target = endTime - days * DAY_SECONDS;
    // Worm timestamps mark the start of the bucket. A candle only
    // supplies a time-eligible closing price once the interval ends.
    const reference = candles.findLast(candle => candle.t + BUCKET_SECONDS <= target);
    return reference ? Number(((priceSnapshot.mid - reference.close) * 100).toFixed(8)) : null;
  };
  const lastDay = candles.filter(candle => candle.t >= endTime - DAY_SECONDS);
  const last = candles.at(-1);
  return {
    change24hPoints: movement(1), change7dPoints: movement(7),
    volume24hShares: lastDay.length ? lastDay.reduce((sum, candle) => sum + candle.volumeShares, 0) : null,
    lastCandleAt: last ? new Date((last.t + BUCKET_SECONDS) * 1000).toISOString() : null,
  };
}

export function createWormSnapshotService({
  market = getWormMarket,
  book = getWormBook,
  history = getWormHistoryForWindow,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const cached = new Map();
  const pending = new Map();

  async function load(marketId) {
    const marketData = await market({ marketId, fetchImpl, includeEventSchedule: false });
    const requestedAt = now();
    const endTime = Math.floor(requestedAt / 1000);
    const [bookData, historyData] = await Promise.all([
      marketData.state === 'open' ? book({ marketId, outcome: 'yes', depth: BOOK_DEPTH, fetchImpl }) : null,
      history({
        marketId, startTime: endTime - 10 * DAY_SECONDS, endTime, interval: '30m',
        fetchImpl, now: () => requestedAt,
      }),
    ]);
    const { provider, eventTitle, title, state, lastTradePrice } = marketData;
    // Worm names the margin book's primary venue through config.kind and venues.
    const primaryVenue = marketData.venues?.find(entry => entry.venue === provider)?.venue ?? null;
    const venue = provider === 'orderbook' ? 'worm' : primaryVenue;
    const scope = provider === 'orderbook' ? 'worm' : primaryVenue ? 'primary_venue' : null;
    const readings = readBook(bookData, lastTradePrice, scope);
    return {
      marketId, eventTitle, title, state, venue,
      source: 'worm', readOnly: true, quoteOutcome: 'yes',
      ...readings,
      movement: readMovement(historyData.candles, endTime, readings.price),
      sparkline: historyData.series.find(line => line.key === 'yes').data
        .filter(point => point.t >= endTime - 7 * DAY_SECONDS),
      observedAt: bookData?.observedAt ?? new Date(requestedAt).toISOString(),
    };
  }

  return async ({ marketId }) => {
    const previous = cached.get(marketId);
    if (previous?.expiresAt > now()) return previous.data;
    const inFlight = pending.get(marketId);
    if (inFlight) return inFlight;
    const request = load(marketId).then(data => {
      cached.delete(marketId);
      cached.set(marketId, { data, expiresAt: now() + CACHE_MS });
      if (cached.size > CACHE_ENTRIES) cached.delete(cached.keys().next().value);
      return data;
    }).finally(() => pending.delete(marketId));
    pending.set(marketId, request);
    return request;
  };
}

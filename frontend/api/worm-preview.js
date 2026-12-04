import { applyCors } from './_lib/cors.js';
import { checkoutData } from './_lib/mxn-checkout-data.js';
import { checkoutError, FEE_CAP_BPS, FX_TTL_MS, TICKETS_MXN, units } from './_lib/mxn-checkout-quote.js';
import {
  getWormBook, getWormEvent, getWormHistory, getWormMarket, getWormMarkets, getWormSoccerCard, getWormSportsEvent, getWormSportsEvents, getWormTradeEstimate, getWormWeatherEvent,
  getWormWeatherEvents, wormCatalogParameters,
} from './_lib/worm-public.js';
import { getWormFundingOptions } from './_lib/worm-funding.js';
import { getWormSportsCatalog } from './_lib/worm-sports-catalog.js';
import { createWormTranslator } from './_lib/worm-translation.js';
import { WORM_HISTORY_RANGES } from '../shared/worm-history.js';
import { WORM_CARD_BOOK_BATCH_SIZE } from '../shared/worm-card-books.js';
import { createWormCardBooks } from './_lib/worm-card-books.js';
import { createWormSnapshotService } from './_lib/worm-snapshot.js';
import { createWormStreamService } from './_lib/worm-stream.js';
import { readSession } from './_lib/session.js';

const POLICY = Object.freeze({
  mode: 'read_only', tradingEnabled: false, fundingEnabled: false, leverage: 1,
  feeCapBps: FEE_CAP_BPS, subsidizesVenueFees: false, subsidizesFunding: false,
  contractedPayoutBps: null, creditedPayoutMxn: '0',
});
const KEYS = {
  markets: ['view'],
  market: ['view', 'marketId'],
  event: ['view', 'eventId'],
  weather_events: ['view'],
  weather_event: ['view', 'eventId'],
  sports_catalog: ['view'],
  soccer_card: ['view', 'eventId'],
  sports_events: ['view', 'sport'],
  sports_event: ['view', 'eventId'],
  history: ['view', 'marketId'],
  book: ['view', 'marketId', 'outcome'],
  card_books: ['view', 'marketIds'],
  snapshot: ['view', 'marketId'],
  stream: ['view'],
  trade: ['view', 'marketId', 'outcome', 'side', 'mxnAmount'],
  funding: ['view', 'direction', 'mxnAmount'],
};
const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const AMOUNTS = TICKETS_MXN.map(String);
const MARKET_LIST_VIEWS = ['markets', 'event', 'weather_events', 'weather_event', 'sports_events', 'sports_event'];
const CATALOG_CACHE_SECONDS = Object.fromEntries([
  ...[...MARKET_LIST_VIEWS, 'market'].map(view => [view, 30]),
  ['history', 120],
  ['sports_catalog', 300],
  ['soccer_card', 30],
]);
const UNIT = 1_000_000n;

function readQuery(req) {
  const search = new URL(req.url || '/', 'http://localhost').searchParams;
  const query = req.query ?? Object.fromEntries(search);
  const keys = Object.hasOwn(KEYS, query.view) && [...KEYS[query.view]];
  if ((query.view === 'market' || MARKET_LIST_VIEWS.includes(query.view))
    && Object.hasOwn(query, 'lang')) keys.push('lang');
  if (query.view === 'markets') {
    for (const key of ['limit', 'cursor', 'category', 'q', 'sort', 'sport', 'league', 'tag', 'resolutionAfter']) {
      if (Object.hasOwn(query, key)) keys.push(key);
    }
  }
  if (query.view === 'weather_events') {
    for (const key of ['limit', 'cursor', 'resolutionAfter']) if (Object.hasOwn(query, key)) keys.push(key);
  }
  if (query.view === 'sports_events') {
    for (const key of ['limit', 'cursor', 'league', 'sort', 'resolutionAfter']) if (Object.hasOwn(query, key)) keys.push(key);
  }
  if (query.view === 'funding' && Object.hasOwn(query, 'usdcAmount')) keys.push('usdcAmount');
  if (query.view === 'history' && Object.hasOwn(query, 'range')) keys.push('range');
  if (query.view === 'book' && Object.hasOwn(query, 'depth')) keys.push('depth');
  if (query.view === 'snapshot' && Object.hasOwn(query, 'live')) keys.push('live');
  if (query.view === 'stream' && Object.hasOwn(query, 'only')) keys.push('only');
  if (search.size !== new Set(search.keys()).size || !keys || Object.keys(query).length !== keys.length
    || keys.some(key => !Object.hasOwn(query, key) || typeof query[key] !== 'string')) {
    throw checkoutError('invalid_query');
  }
  const { marketId, eventId, outcome, side, direction, mxnAmount, usdcAmount, lang, range, depth, live, only } = query;
  if ((marketId != null && !MARKET_ID.test(marketId))
    || (eventId != null && !MARKET_ID.test(eventId))
    || (outcome != null && !['yes', 'no'].includes(outcome))
    || (side != null && !['buy', 'sell'].includes(side))
    || (lang != null && !['es', 'en'].includes(lang))
    || (range != null && !Object.hasOwn(WORM_HISTORY_RANGES, range))
    || (depth != null && !/^(?:[1-9]\d?|100)$/.test(depth))
    || (query.resolutionAfter != null && !/^[1-9]\d{0,11}$/.test(query.resolutionAfter))
    || (live != null && live !== '1')
    || (only != null && only !== 'onair')
    || (direction != null && !['deposit', 'cashout'].includes(direction))
    || (mxnAmount != null && !AMOUNTS.includes(mxnAmount))
    || (usdcAmount != null && (direction !== 'cashout' || !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,6})?$/.test(usdcAmount) || Number(usdcAmount) <= 0))) {
    throw checkoutError('invalid_query');
  }
  if (query.view === 'card_books') {
    const marketIds = query.marketIds.split(',');
    if (marketIds.length > WORM_CARD_BOOK_BATCH_SIZE || marketIds.some(id => !MARKET_ID.test(id))
      || new Set(marketIds).size !== marketIds.length) throw checkoutError('invalid_query');
    return { ...query, marketIds };
  }
  if (query.view === 'markets') {
    if (query.limit != null && !/^(?:[1-9]\d?|100)$/.test(query.limit)) throw checkoutError('invalid_query');
    return { ...query, ...wormCatalogParameters({
      ...(query.limit != null ? { limit: Number(query.limit) } : {}), cursor: query.cursor ?? null,
      category: query.category ?? null, q: query.q ?? null, sort: query.sort ?? null,
      sport: query.sport ?? null, league: query.league ?? null,
      tag: query.tag, resolutionAfter: query.resolutionAfter == null ? null : Number(query.resolutionAfter),
    }) };
  }
  if (query.view === 'weather_events' || query.view === 'sports_events') {
    if (query.limit != null && !/^(?:[1-9]\d?|100)$/.test(query.limit)) throw checkoutError('invalid_query');
    const { limit, cursor, sort, sport, league, resolutionAfter } = wormCatalogParameters({
      category: query.view === 'sports_events' ? 'sports' : 'weather',
      limit: Number(query.limit ?? 100), cursor: query.cursor, sport: query.sport,
      league: query.league, sort: query.sort ?? 'ending_soon',
      resolutionAfter: query.resolutionAfter == null ? null : Number(query.resolutionAfter),
    });
    return { ...query, limit, cursor, sort, sport, league, resolutionAfter };
  }
  return query;
}

function tradeFx(fx, side, mxnAmount, now) {
  const { timeMs } = fx ?? {};
  if (!Number.isSafeInteger(timeMs) || timeMs > now + 5_000 || now - timeMs >= FX_TTL_MS) {
    throw checkoutError('stale_fx');
  }
  const bid = units(fx.bid, 'invalid_fx');
  const ask = units(fx.ask, 'invalid_fx');
  if (bid > ask) throw checkoutError('invalid_fx');
  const price = side === 'buy' ? ask : bid;
  const amount = mxnAmount * UNIT * UNIT / price;
  const decimal = value => `${value / UNIT}.${(value % UNIT).toString().padStart(6, '0')}`;
  return { usdcAmount: decimal(amount), fxRate: decimal(price), fxObservedAt: new Date(timeMs).toISOString() };
}

// No builder payment is inferred from a fee Worm charges the customer.
function tradePreview(estimate, fx, mxnAmount) {
  let disclosedFeeBps = null;
  let feeCapStatus = 'unverified';
  if (estimate.fees?.providerFeeAmount != null) {
    try {
      const gross = units(estimate.estimatedGrossUSDC, 'invalid_trade_estimate');
      const fee = units(estimate.fees.providerFeeAmount, 'invalid_trade_estimate', { zero: true }) * 10_000n;
      disclosedFeeBps = Number(fee) / Number(gross);
      if (fee > BigInt(FEE_CAP_BPS) * gross) feeCapStatus = 'disclosed_fee_exceeds_cap';
    } catch {
      // An unavailable or unusually precise fee floor cannot verify the cap.
    }
  }
  return {
    ...estimate, ...fx, mxnAmount, feeCapBps: FEE_CAP_BPS, disclosedFeeBps, feeCapStatus,
    matchingBuilderRevenueMxn: '0', executable: false,
  };
}

export function createWormPreviewHandler({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  fx = checkoutData({ fetchImpl, now }).fx,
  localizeMarkets = createWormTranslator({ env, fetchImpl, now }),
  markets = getWormMarkets,
  market = getWormMarket,
  event = getWormEvent,
  weatherEvents = getWormWeatherEvents,
  weatherEvent = getWormWeatherEvent,
  sportsCatalog = getWormSportsCatalog,
  soccerCard = getWormSoccerCard,
  sportsEvents = getWormSportsEvents,
  sportsEvent = getWormSportsEvent,
  history = getWormHistory,
  book = getWormBook,
  trade = getWormTradeEstimate,
  funding = getWormFundingOptions,
  session = readSession,
  snapshot = createWormSnapshotService({ market, book, fetchImpl, now }),
  stream = createWormStreamService({ snapshot, now }),
} = {}) {
  const cardBooks = createWormCardBooks({ book, fetchImpl, now });
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (applyCors(req, res, { methods: 'GET, OPTIONS' })) return;
    if (env.WORM_PREVIEW_ENABLED !== 'true') {
      return res.status(404).json({ ok: false, error: 'worm_preview_disabled' });
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, OPTIONS');
      return res.status(405).json({ ok: false, error: 'read_only_preview' });
    }
    try {
      const { view, marketId, marketIds, eventId, outcome, side, direction, mxnAmount, usdcAmount, cursor, limit, category,
        q, sort, lang, sport, league, tag, resolutionAfter, range, depth, live, only } = readQuery(req);
      const ticket = Number(mxnAmount);
      let data;
      switch (view) {
        case 'markets':
          data = await markets({ fetchImpl, now, limit, cursor, category, q, sort, sport, league,
            ...(tag ? { tag } : {}), ...(resolutionAfter != null ? { resolutionAfter } : {}) });
          break;
        case 'event':
          data = await event({ fetchImpl, eventId });
          break;
        case 'weather_events':
          data = await weatherEvents({ fetchImpl, now, limit, cursor, resolutionAfter });
          break;
        case 'weather_event':
          data = await weatherEvent({ fetchImpl, eventId });
          break;
        case 'sports_catalog':
          data = await sportsCatalog({ fetchImpl });
          break;
        case 'soccer_card':
          data = await soccerCard({ eventId, fetchImpl, now });
          break;
        case 'sports_events':
          data = await sportsEvents({ fetchImpl, now, limit, cursor, sport, league, sort, resolutionAfter });
          break;
        case 'sports_event':
          data = await sportsEvent({ fetchImpl, eventId });
          break;
        case 'market':
          data = await market({ marketId, fetchImpl });
          if (lang === 'es') [data] = await localizeMarkets([data], { detail: true });
          break;
        case 'history':
          data = await history({ marketId, range, fetchImpl, now });
          break;
        case 'book':
          data = await book({ marketId, outcome, depth: depth != null ? Number(depth) : undefined, fetchImpl });
          break;
        case 'card_books':
          data = await cardBooks(marketIds);
          break;
        case 'snapshot':
          if (live === '1' && (await stream({ only: 'onair' })).onAir?.marketId !== marketId) {
            throw checkoutError('invalid_query');
          }
          data = await snapshot({ marketId });
          break;
        case 'stream':
          data = await stream({ only });
          break;
        case 'trade': {
          const conversion = tradeFx(await fx(), side, BigInt(mxnAmount), now());
          const estimate = await trade({ marketId, outcome, side, usdcAmount: conversion.usdcAmount, fetchImpl });
          data = tradePreview(estimate, conversion, ticket);
          break;
        }
        case 'funding':
          data = await funding({ direction, mxnAmount: ticket, usdcAmount, fetchImpl, env, now, fx,
            allowMeldQuote: env.WORM_MELD_ENABLED === 'true' && Boolean(session(req, res)?.sub) });
          break;
      }
      if (lang === 'es' && MARKET_LIST_VIEWS.includes(view) && Array.isArray(data.markets)) {
        const localizedMarkets = await localizeMarkets(data.markets);
        const localizedTitle = view === 'event'
          ? localizedMarkets.find(market => market.translations?.es?.eventTitle)?.translations.es.eventTitle
          : null;
        data = { ...data, markets: localizedMarkets, ...(localizedTitle ? { localizedTitle } : {}) };
      }
      const shortHistory = view === 'history' && WORM_HISTORY_RANGES[range]?.interval === '5m';
      const snapshotTtl = view === 'snapshot' ? (live ? 15 : 30) : null;
      const streamTtl = view === 'stream' && !only ? 60 : null;
      const freshBookTtl = view === 'card_books' && data.books.every(row => row.observedAt != null) ? 10 : null;
      const freshTtl = freshBookTtl ?? snapshotTtl ?? streamTtl ?? (shortHistory ? 30 : null);
      const ttl = freshTtl ?? CATALOG_CACHE_SECONDS[view];
      if (ttl) {
        const stale = freshTtl == null ? `, stale-while-revalidate=${ttl}` : '';
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        res.setHeader('Vercel-CDN-Cache-Control', `public, s-maxage=${ttl}${stale}`);
      }
      return res.status(200).json({ ok: true, data, policy: POLICY });
    } catch (error) {
      if (error?.code === 'invalid_query') return res.status(400).json({ ok: false, error: error.code });
      if (['invalid_fx', 'stale_fx', 'market_not_trading', 'market_not_found'].includes(error?.code)) {
        return res.status(422).json({ ok: false, error: error.code });
      }
      return res.status(502).json({ ok: false, error: 'upstream_unavailable' });
    }
  };
}

export default createWormPreviewHandler();

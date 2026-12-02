import { applyCors } from './_lib/cors.js';
import { checkoutData } from './_lib/mxn-checkout-data.js';
import { checkoutError, FEE_CAP_BPS, FX_TTL_MS, TICKETS_MXN, units } from './_lib/mxn-checkout-quote.js';
import {
  getWormBook, getWormHistory, getWormMarket, getWormMarkets, getWormTradeEstimate, getWormWeatherEvent,
  getWormWeatherEvents, WORM_HISTORY_WINDOWS, wormCatalogParameters,
} from './_lib/worm-public.js';
import { getWormFundingOptions } from './_lib/worm-funding.js';
import { createWormTranslator } from './_lib/worm-translation.js';
import { readSession } from './_lib/session.js';

const POLICY = Object.freeze({
  mode: 'read_only', tradingEnabled: false, fundingEnabled: false, leverage: 1,
  feeCapBps: FEE_CAP_BPS, subsidizesVenueFees: false, subsidizesFunding: false,
  contractedPayoutBps: null, creditedPayoutMxn: '0',
});
const KEYS = {
  markets: ['view'],
  market: ['view', 'marketId'],
  weather_events: ['view'],
  weather_event: ['view', 'eventId'],
  history: ['view', 'marketId'],
  book: ['view', 'marketId', 'outcome'],
  trade: ['view', 'marketId', 'outcome', 'side', 'mxnAmount'],
  funding: ['view', 'direction', 'mxnAmount'],
};
const AMOUNTS = TICKETS_MXN.map(String);
const CATALOG_CACHE_SECONDS = { markets: 30, market: 30, weather_events: 30, weather_event: 30, history: 120 };
const UNIT = 1_000_000n;

function readQuery(req) {
  const search = new URL(req.url || '/', 'http://localhost').searchParams;
  const query = req.query ?? Object.fromEntries(search);
  const keys = Object.hasOwn(KEYS, query.view) && [...KEYS[query.view]];
  if (['markets', 'market', 'weather_events', 'weather_event'].includes(query.view)
    && Object.hasOwn(query, 'lang')) keys.push('lang');
  if (query.view === 'markets') {
    for (const key of ['limit', 'cursor', 'category', 'q', 'sort', 'sport', 'league']) if (Object.hasOwn(query, key)) keys.push(key);
  }
  if (query.view === 'weather_events') {
    for (const key of ['limit', 'cursor']) if (Object.hasOwn(query, key)) keys.push(key);
  }
  if (query.view === 'funding' && Object.hasOwn(query, 'usdcAmount')) keys.push('usdcAmount');
  if (query.view === 'history' && Object.hasOwn(query, 'range')) keys.push('range');
  if (query.view === 'book' && Object.hasOwn(query, 'depth')) keys.push('depth');
  if (search.size !== new Set(search.keys()).size || !keys || Object.keys(query).length !== keys.length
    || keys.some(key => !Object.hasOwn(query, key) || typeof query[key] !== 'string')) {
    throw checkoutError('invalid_query');
  }
  const { marketId, eventId, outcome, side, direction, mxnAmount, usdcAmount, lang, range, depth } = query;
  if ((marketId != null && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(marketId))
    || (eventId != null && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(eventId))
    || (outcome != null && !['yes', 'no'].includes(outcome))
    || (side != null && !['buy', 'sell'].includes(side))
    || (lang != null && !['es', 'en'].includes(lang))
    || (range != null && !Object.hasOwn(WORM_HISTORY_WINDOWS, range))
    || (depth != null && !/^(?:[1-9]\d?|100)$/.test(depth))
    || (direction != null && !['deposit', 'cashout'].includes(direction))
    || (mxnAmount != null && !AMOUNTS.includes(mxnAmount))
    || (usdcAmount != null && (direction !== 'cashout' || !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,6})?$/.test(usdcAmount) || Number(usdcAmount) <= 0))) {
    throw checkoutError('invalid_query');
  }
  if (query.view === 'markets') {
    if (query.limit != null && !/^(?:[1-9]\d?|100)$/.test(query.limit)) throw checkoutError('invalid_query');
    return { ...query, ...wormCatalogParameters({
      ...(query.limit != null ? { limit: Number(query.limit) } : {}), cursor: query.cursor ?? null,
      category: query.category ?? null, q: query.q ?? null, sort: query.sort ?? null,
      sport: query.sport ?? null, league: query.league ?? null,
    }) };
  }
  if (query.view === 'weather_events') {
    if (query.limit != null && !/^(?:[1-9]\d?|100)$/.test(query.limit)) throw checkoutError('invalid_query');
    const { limit, cursor } = wormCatalogParameters({ limit: Number(query.limit ?? 100), cursor: query.cursor });
    return { ...query, limit, cursor };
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
  weatherEvents = getWormWeatherEvents,
  weatherEvent = getWormWeatherEvent,
  history = getWormHistory,
  book = getWormBook,
  trade = getWormTradeEstimate,
  funding = getWormFundingOptions,
  session = readSession,
} = {}) {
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
      const { view, marketId, eventId, outcome, side, direction, mxnAmount, usdcAmount, cursor, limit, category,
        q, sort, lang, sport, league, range, depth } = readQuery(req);
      const ticket = Number(mxnAmount);
      let data;
      switch (view) {
        case 'markets':
          data = await markets({ fetchImpl, limit, cursor, category, q, sort, sport, league });
          break;
        case 'weather_events':
          data = await weatherEvents({ fetchImpl, limit, cursor });
          break;
        case 'weather_event':
          data = await weatherEvent({ fetchImpl, eventId });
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
      if (lang === 'es' && ['markets', 'weather_events', 'weather_event'].includes(view) && Array.isArray(data.markets)) {
        data = { ...data, markets: await localizeMarkets(data.markets) };
      }
      const ttl = Object.hasOwn(CATALOG_CACHE_SECONDS, view) ? CATALOG_CACHE_SECONDS[view] : null;
      if (ttl) {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        res.setHeader('Vercel-CDN-Cache-Control', `public, s-maxage=${ttl}, stale-while-revalidate=${ttl}`);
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

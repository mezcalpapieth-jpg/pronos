import { applyCors } from './_lib/cors.js';
import { checkoutData } from './_lib/mxn-checkout-data.js';
import { checkoutError, FEE_CAP_BPS, FX_TTL_MS, TICKETS_MXN, units } from './_lib/mxn-checkout-quote.js';
import {
  getWormBook, getWormEvent, getWormHistory, getWormMarket, getWormMarkets, getWormResolvedMarkets, getWormSoccerCard, getWormSportsEvent, getWormSportsEvents, getWormTradeEstimate, getWormWeatherEvent,
  getWormWeatherEvents, wormCatalogParameters,
} from './_lib/worm-public.js';
import { getWormFundingOptions } from './_lib/worm-funding.js';
import { getWormSportsCatalog } from './_lib/worm-sports-catalog.js';
import { createWormTranslator } from './_lib/worm-translation.js';
import { WORM_HISTORY_RANGES } from '../shared/worm-history.js';
import { WORM_CARD_BOOK_BATCH_SIZE, WORM_MARKET_VOLUME_BATCH_SIZE } from '../shared/worm-card-books.js';
import { createWormCardBooks } from './_lib/worm-card-books.js';
import { createWormSnapshotService } from './_lib/worm-snapshot.js';
import { createWormStreamService } from './_lib/worm-stream.js';
import { readSession } from './_lib/session.js';
import { createWormSharedStore } from './_lib/worm-shared-store.js';
import { createWormNeonStore } from './_lib/worm-neon-store.js';
import { createWormResolvedArchive, WORM_ARCHIVE_FRESH_MS } from './_lib/worm-resolved-archive.js';
import { createWormStorefrontFeaturedPins } from './_lib/worm-storefront-admin-data.js';
import { getWormStorefrontMode } from './_lib/worm-storefront-mode.js';
import { createWormBudgetFetch, createWormSharedReads, wormSharedStoreUnavailable } from './_lib/worm-shared-reads.js';
import { getWormFeaturedFeed } from './_lib/worm-featured-feed.js';
import { getWormTournamentFeature } from '../shared/worm-solana-demo.js';
import { isCatalogMarket } from './_lib/worm-devnet-catalog.js';
import { orderWormMarketsByContest, wormContractIsOpen } from './_lib/worm-contest.js';
import { createWormEventVolumes, createWormMarketVolumes, WORM_EVENT_VOLUME_BATCH_SIZE } from './_lib/worm-event-volumes.js';
import { createWormTournamentCatalog } from './_lib/worm-tournament-catalog.js';
import tournamentSnapshot from './_lib/worm-tournament-catalog.data.json' with { type: 'json' };
import tournamentSpanish from './_lib/worm-tournament-spanish.json' with { type: 'json' };
import tournamentSpanishReference from './_lib/worm-tournament-spanish-reference.json' with { type: 'json' };

const POLICY = Object.freeze({
  mode: 'read_only', tradingEnabled: false, fundingEnabled: false, leverage: 1,
  feeCapBps: FEE_CAP_BPS, subsidizesVenueFees: false, subsidizesFunding: false,
  contractedPayoutBps: null, creditedPayoutMxn: '0',
});
const KEYS = {
  markets: ['view'],
  resolved_markets: ['view'],
  featured: ['view'],
  market: ['view', 'marketId'],
  event: ['view', 'eventId'],
  ranked_event: ['view', 'eventId'],
  event_volumes: ['view', 'eventId'],
  market_volumes: ['view', 'marketIds'],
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
const MARKET_LIST_VIEWS = ['markets', 'resolved_markets', 'featured', 'event', 'ranked_event', 'weather_events', 'weather_event', 'sports_events', 'sports_event'];
const FROZEN_LIST_VIEWS = ['markets', 'resolved_markets', 'weather_events', 'sports_events'];
const CATALOG_CACHE_SECONDS = Object.fromEntries([
  ...[...MARKET_LIST_VIEWS, 'market'].map(view => [view, 30]),
  ['ranked_event', 180],
  ['resolved_markets', WORM_ARCHIVE_FRESH_MS / 1000],
  ['history', 600],
  ['sports_catalog', 300],
  ['soccer_card', 30],
]);
const UNIT = 1_000_000n;

function responseCacheSeconds({ view, range, live, only }, data) {
  if (view === 'history' && WORM_HISTORY_RANGES[range]?.interval === '5m') return 60;
  if (view === 'snapshot') return live ? 15 : 30;
  if (view === 'stream' && !only) return 60;
  if (view === 'card_books' && !data?.retryAfterMs && data?.books.length
    && data.books.every(row => row.observedAt != null && !row.stale)) return 10;
  return CATALOG_CACHE_SECONDS[view];
}

function sharedReadPolicy(query, storefront) {
  if (query.view === 'book') return { freshMs: 5_000 };
  if (query.view === 'stream') return query.only ? null : { freshMs: 60_000 };
  if (query.view === 'snapshot') return { freshMs: 15_000 };
  if (storefront && query.view === 'trade') return { freshMs: 5_000 };
  const ttl = CATALOG_CACHE_SECONDS[query.view] && responseCacheSeconds(query);
  if (!ttl) return null;
  const freshMs = ttl * 1000;
  const retentionMs = storefront ? 3_600_000 : freshMs + 120_000;
  return { freshMs, retentionMs };
}

function publicReadKey(query) {
  // Translation is applied after the read, so both languages reuse the same data.
  const fields = Object.keys(query).filter(key => key !== 'lang').sort();
  return 'public-read:' + JSON.stringify(fields.map(key => [key, query[key]]));
}

function readQuery(req) {
  const search = new URL(req.url || '/', 'http://localhost').searchParams;
  const query = req.query ?? Object.fromEntries(search);
  const keys = Object.hasOwn(KEYS, query.view) && [...KEYS[query.view]];
  if ((query.view === 'market' || MARKET_LIST_VIEWS.includes(query.view))
    && Object.hasOwn(query, 'lang')) keys.push('lang');
  if (query.view === 'markets') {
    for (const key of ['limit', 'cursor', 'category', 'q', 'sort', 'sport', 'league', 'tag', 'group', 'geo', 'resolutionAfter']) {
      if (Object.hasOwn(query, key)) keys.push(key);
    }
  }
  if (query.view === 'resolved_markets') {
    for (const key of ['limit', 'cursor', 'category', 'q', 'sort', 'sport', 'league', 'geo']) {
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
  if (query.view === 'event_volumes' && Object.hasOwn(query, 'offset')) keys.push('offset');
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
    || (query.offset != null && (!/^(?:0|[1-9]\d{0,5})$/.test(query.offset)
      || Number(query.offset) % WORM_EVENT_VOLUME_BATCH_SIZE !== 0))
    || (query.resolutionAfter != null && !/^[1-9]\d{0,11}$/.test(query.resolutionAfter))
    || (live != null && live !== '1')
    || (only != null && only !== 'onair')
    || (direction != null && !['deposit', 'cashout'].includes(direction))
    || (mxnAmount != null && !AMOUNTS.includes(mxnAmount))
    || (usdcAmount != null && (direction !== 'cashout' || !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,6})?$/.test(usdcAmount) || Number(usdcAmount) <= 0))) {
    throw checkoutError('invalid_query');
  }
  if (query.view === 'card_books' || query.view === 'market_volumes') {
    const maxIds = query.view === 'card_books' ? WORM_CARD_BOOK_BATCH_SIZE : WORM_MARKET_VOLUME_BATCH_SIZE;
    const marketIds = query.marketIds.split(',');
    if (marketIds.length > maxIds || marketIds.some(id => !MARKET_ID.test(id))
      || new Set(marketIds).size !== marketIds.length) throw checkoutError('invalid_query');
    return { ...query, marketIds };
  }
  if (query.view === 'markets' || query.view === 'resolved_markets') {
    if (query.limit != null && !/^(?:[1-9]\d?|100)$/.test(query.limit)) throw checkoutError('invalid_query');
    return { ...query, ...wormCatalogParameters({
      ...(query.limit != null ? { limit: Number(query.limit) } : {}), cursor: query.cursor ?? null,
      category: query.category ?? null, q: query.q ?? null, sort: query.sort ?? null,
      sport: query.sport ?? null, league: query.league ?? null,
      tag: query.tag, group: query.group, geo: query.geo, resolutionAfter: query.resolutionAfter == null ? null : Number(query.resolutionAfter),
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
  localizeMarkets,
  markets = getWormMarkets,
  resolvedMarkets = getWormResolvedMarkets,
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
  snapshot,
  stream,
  sharedStore,
  featuredPins,
  catalogSnapshot = tournamentSnapshot,
} = {}) {
  const storefront = getWormStorefrontMode(env);
  const pinsForFeatured = featuredPins ?? (storefront ? createWormStorefrontFeaturedPins(env) : undefined);
  const freezeEnabled = env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'worm-tournament'
    && env.WORM_TOURNAMENT_CATALOG_FROZEN === 'true';
  const translationOptions = freezeEnabled || storefront
    ? { env: {}, now, reviewedCopy: tournamentSpanish, referenceCopy: tournamentSpanishReference }
    : { env, fetchImpl, now };
  const localize = (freezeEnabled ? null : localizeMarkets) ?? createWormTranslator(translationOptions);
  let frozenCatalog;
  function getFrozenCatalog() {
    if (!freezeEnabled) return null;
    frozenCatalog ??= localize(catalogSnapshot.markets).then(markets => createWormTournamentCatalog({
      snapshot: { ...catalogSnapshot, markets }, now,
    }));
    return frozenCatalog;
  }
  let store = sharedStore;
  let requiresStore = storefront || env.VERCEL === '1';
  if (store === undefined && (storefront || env.WORM_PREVIEW_ENABLED === 'true')) {
    try {
      store = storefront ? createWormNeonStore({ env }) : createWormSharedStore({ env, fetchImpl });
    } catch {
      requiresStore = true;
    }
  }
  const budgetFetch = store && createWormBudgetFetch({ store, fetchImpl, now });
  const pagesFetch = budgetFetch ? budgetFetch('pages') : fetchImpl;
  const cardsFetch = budgetFetch ? budgetFetch('cards') : fetchImpl;
  const readShared = store && createWormSharedReads({ store, now });
  const resolvedArchive = storefront && readShared && createWormResolvedArchive({
    readShared, loadMarkets: filters => resolvedMarkets({ fetchImpl: pagesFetch, now, ...filters }), now,
  });
  const cardBooks = createWormCardBooks({ book, fetchImpl: cardsFetch, now, readShared });
  function filterEvent(data, catalog) {
    if (!catalog) return data;
    const eligible = catalog.filterEvent(data);
    if (!eligible) throw checkoutError('market_not_found');
    return eligible;
  }
  async function loadEvent(eventId, fetchImpl = pagesFetch) {
    const data = await event({ fetchImpl, eventId });
    return filterEvent(data, await getFrozenCatalog());
  }
  const cacheKeyFor = query => {
    const format = ['resolved_markets', 'event', 'market'].includes(query.view) ? ':archive-v1' : '';
    return `${freezeEnabled ? `frozen:${catalogSnapshot.version}${format}:` : ''}${publicReadKey(query)}`;
  };
  async function loadSharedEvent(eventId, fetchImpl) {
    const load = () => loadEvent(eventId, fetchImpl);
    const query = { view: 'event', eventId };
    return readShared ? (await readShared(cacheKeyFor(query), load, sharedReadPolicy(query, storefront))).data : load();
  }
  const eventVolumes = createWormEventVolumes({
    event: loadSharedEvent, fetchImpl: cardsFetch, now, readShared,
  });
  const marketVolumes = createWormMarketVolumes({ fetchImpl: cardsFetch, now, readShared });
  const loadSnapshot = snapshot ?? createWormSnapshotService({ market, book, fetchImpl: pagesFetch, now });
  const loadStream = stream ?? createWormStreamService({ snapshot: async args => {
    const catalog = await getFrozenCatalog();
    if (catalog && !catalog.hasMarket(args.marketId)) throw checkoutError('market_not_found');
    return loadSnapshot(args);
  }, now });

  async function readView(query, req, res, catalog) {
    const { view, marketId, marketIds, eventId, outcome, side, direction, mxnAmount, usdcAmount,
      cursor, limit, category, q, sort, sport, league, tag, group, geo, resolutionAfter, range, depth, live, only, offset } = query;
    if (catalog && FROZEN_LIST_VIEWS.includes(view)) return catalog.list(query);
    switch (view) {
      case 'markets':
        return markets({ fetchImpl: pagesFetch, now, limit, cursor, category, q, sort, sport, league,
          ...(tag ? { tag } : {}), ...(group ? { group } : {}), ...(geo ? { geo } : {}),
          ...(resolutionAfter != null ? { resolutionAfter } : {}) });
      case 'resolved_markets':
        return resolvedMarkets({ fetchImpl: pagesFetch, now, limit, cursor, category, q, sort, sport, league, geo });
      case 'featured': {
        const data = await getWormFeaturedFeed({ env: storefront ? {} : env, featuredPins: pinsForFeatured, market,
          event: catalog ? args => loadEvent(args.eventId, args.fetchImpl) : event,
          fetchImpl: pagesFetch, readShared, now, catalog });
        return catalog ? catalog.filterFeatured(data) : data;
      }
      case 'event':
        return loadEvent(eventId);
      case 'ranked_event': {
        const parent = await loadSharedEvent(eventId, cardsFetch);
        const observed = now();
        const ended = Date.parse(parent.endAt) <= observed;
        const active = ended ? [] : parent.markets.filter(row => wormContractIsOpen(row, observed));
        return { source: 'worm', readOnly: true, eventId, markets: orderWormMarketsByContest(active).slice(0, 8) };
      }
      case 'event_volumes':
        return eventVolumes(eventId, Number(offset ?? 0));
      case 'market_volumes':
        return marketVolumes(marketIds);
      case 'weather_events':
        return weatherEvents({ fetchImpl: pagesFetch, now, limit, cursor, resolutionAfter });
      case 'weather_event':
        return filterEvent(await weatherEvent({ fetchImpl: pagesFetch, eventId }), catalog);
      case 'sports_catalog':
        return catalog ? { source: 'worm', readOnly: true, sports: catalogSnapshot.sports ?? [] }
          : sportsCatalog({ fetchImpl: pagesFetch });
      case 'soccer_card': {
        const frozenCard = catalog?.soccerCard(eventId);
        const liveCard = await soccerCard({ eventId, fetchImpl: pagesFetch, now }).catch(error => {
          if (!frozenCard) throw error;
          return null;
        });
        const eligible = liveCard && filterEvent(liveCard, catalog);
        return eligible?.outcomes?.length ? eligible : frozenCard ?? eligible;
      }
      case 'sports_events':
        return sportsEvents({ fetchImpl: pagesFetch, now, limit, cursor, sport, league, sort, resolutionAfter });
      case 'sports_event':
        return filterEvent(await sportsEvent({ fetchImpl: pagesFetch, eventId }), catalog);
      case 'market': {
        const detail = await market({ marketId, fetchImpl: pagesFetch });
        return catalog ? catalog.withCapturedSettlement(detail) : detail;
      }
      case 'history':
        return history({ marketId, range, fetchImpl: pagesFetch, now });
      case 'book':
        return book({ marketId, outcome, depth: depth != null ? Number(depth) : undefined, fetchImpl: pagesFetch });
      case 'card_books':
        return cardBooks(marketIds);
      case 'snapshot':
        if (live === '1' && (await loadStream({ only: 'onair' })).onAir?.marketId !== marketId) {
          throw checkoutError('invalid_query');
        }
        return loadSnapshot({ marketId });
      case 'stream': {
        const data = await loadStream({ only });
        return catalog ? catalog.filterStream(data) : data;
      }
      case 'trade': {
        const conversion = tradeFx(await fx(), side, BigInt(mxnAmount), now());
        const estimate = await trade({ marketId, outcome, side, usdcAmount: conversion.usdcAmount, fetchImpl: pagesFetch });
        return tradePreview(estimate, conversion, Number(mxnAmount));
      }
      case 'funding':
        return funding({ direction, mxnAmount: Number(mxnAmount), usdcAmount, fetchImpl, env, now, fx,
          allowMeldQuote: env.WORM_MELD_ENABLED === 'true' && Boolean(session(req, res)?.sub) });
    }
  }
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (storefront) res.setHeader('X-Pronos-Worm-Storefront', storefront);
    if (applyCors(req, res, { methods: 'GET, OPTIONS' })) return;
    if (!storefront && env.WORM_PREVIEW_ENABLED !== 'true') {
      return res.status(404).json({ ok: false, error: 'worm_preview_disabled' });
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, OPTIONS');
      return res.status(405).json({ ok: false, error: 'read_only_preview' });
    }
    try {
      const query = readQuery(req);
      const { view, lang, range } = query;
      if (storefront && (view === 'funding' || view === 'stream' || (view === 'snapshot' && query.live === '1'))) {
        return res.status(404).json({ ok: false, error: 'worm_preview_view_disabled' });
      }
      const catalog = await getFrozenCatalog();
      if (catalog && ((query.marketId && !catalog.hasMarket(query.marketId))
        || query.marketIds?.some(id => !catalog.hasMarket(id))
        || (query.eventId && !catalog.hasEvent(query.eventId)))) {
        return res.status(404).json({ ok: false, error: 'market_not_found' });
      }
      if (requiresStore && !store && view !== 'funding') throw wormSharedStoreUnavailable();
      const demo = storefront ? null : getWormTournamentFeature(env);
      const policy = sharedReadPolicy(query, storefront);
      const cacheKey = cacheKeyFor(query);
      const scopedKey = demo && view === 'featured' ? `${cacheKey}:tournament-feature:${demo.eventId}` : cacheKey;
      let result;
      if (view === 'resolved_markets' && resolvedArchive && !catalog) {
        result = await resolvedArchive(query);
      } else if (readShared && policy) {
        result = await readShared(scopedKey, () => readView(query, req, res, catalog), policy);
      } else {
        result = { data: await readView(query, req, res, catalog) };
      }
      let { data } = result;
      if (storefront && policy && result.freshUntil && data && !data.observedAt) {
        data = { ...data, observedAt: new Date(result.freshUntil - policy.freshMs).toISOString() };
      }
      if (lang === 'es' && view === 'market') [data] = await localize([data], { detail: true });
      if (lang === 'es' && MARKET_LIST_VIEWS.includes(view) && Array.isArray(data.markets)) {
        const localizedMarkets = await localize(data.markets);
        const localizedTitle = view === 'event' || view === 'ranked_event'
          ? localizedMarkets.find(market => market.translations?.es?.eventTitle)?.translations.es.eventTitle
          : null;
        data = { ...data, markets: localizedMarkets, ...(localizedTitle ? { localizedTitle } : {}) };
      }
      if (demo && (
        (view === 'event' && data.eventId === demo.eventId && data.markets.some(market => market.id === demo.marketId))
        || (view === 'market' && data.id === demo.marketId && data.eventId === demo.eventId)
      )) {
        data = { ...data, solanaDemo: { marketId: demo.marketId } };
      } else if (demo && view === 'market' && isCatalogMarket(data.id)) {
        data = { ...data, solanaDemo: { marketId: data.id } };
      }
      if (demo && view === 'event' && Array.isArray(data.markets)) {
        const marketIds = data.markets.map(market => market.id).filter(id => isCatalogMarket(id));
        if (marketIds.length) data = { ...data, solanaDemo: { ...(data.solanaDemo ?? {}), marketIds } };
      }
      const seconds = responseCacheSeconds(query, data);
      const remaining = result.freshUntil ? Math.floor((result.freshUntil - now()) / 1000) : seconds;
      const ttl = result.stale ? 0 : Math.min(seconds, remaining);
      if (ttl > 0) {
        const shortHistory = view === 'history' && WORM_HISTORY_RANGES[range]?.interval === '5m';
        const revalidate = !shortHistory && CATALOG_CACHE_SECONDS[view] != null;
        const stale = revalidate ? `, stale-while-revalidate=${ttl}` : '';
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        res.setHeader('Vercel-CDN-Cache-Control', `public, s-maxage=${ttl}${stale}`);
      }
      if (result.stale) data = { ...data, stale: true, ...(result.retryAfterMs ? { retryAfterMs: result.retryAfterMs } : {}) };
      return res.status(200).json({ ok: true, data, policy: POLICY });
    } catch (error) {
      if (['worm_rate_limited', 'worm_store_unavailable', 'worm_read_pending'].includes(error?.code)) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
        return res.status(error.code === 'worm_rate_limited' ? 429 : 503).json({ ok: false, error: error.code });
      }
      if (error?.code === 'invalid_query') return res.status(400).json({ ok: false, error: error.code });
      if (['invalid_fx', 'stale_fx', 'market_not_trading', 'market_not_found'].includes(error?.code)) {
        return res.status(422).json({ ok: false, error: error.code });
      }
      return res.status(502).json({ ok: false, error: 'upstream_unavailable' });
    }
  };
}

export default createWormPreviewHandler();

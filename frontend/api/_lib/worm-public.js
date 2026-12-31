// Public Worm data only. No wallet, key, draft, order or execution endpoints.
import { validWormGeoFilter, wormGeoSearchTags, WORM_LATAM_SOCCER_LEAGUES } from '../../shared/worm-geography.js';
import { WORM_HISTORY_RANGES } from '../../shared/worm-history.js';
import { wormSoccerArtworkScope, wormSoccerFixtureIsFullTime, wormSoccerFixtureNames, wormSoccerFixtureRole } from '../../shared/worm-soccer-artwork.js';
import { validWormTopicCutoff, wormTopicFilter } from '../../shared/worm-topic-filters.js';
import { publicJson } from './mxn-checkout-data.js';
import { readWormOddsHistory } from './worm-odds-history.js';
import { wormSportsSchedule } from './worm-schedule.js';
import { orderWormMarketsByContest } from './worm-contest.js';

const BASE = 'https://api.worm.wtf';
const SCALE = 1_000_000_000_000n;
const EXTERNAL_BACKENDS = new Set(['polymarket', 'hyperliquid', 'kalshi', 'betdex']);
const CONFIG_FIELDS = [
  'kind', 'min_price', 'max_price', 'min_amount', 'max_amount', 'min_funds', 'max_funds',
  'price_precision', 'amount_precision', 'funds_precision', 'maker_fee_rate', 'taker_fee_rate',
  'default_slippage_rate', 'max_leverage_yes', 'max_leverage_no', 'max_side_leverage',
  'is_leverage_available', 'opening_fee', 'closing_fee', 'annual_fee_rate', 'order_min_size',
  'price_decimals', 'shares_decimals', 'supports_tp_sl',
];
const ESTIMATE_FIELDS = [
  'average_price', 'total_shares', 'total_cost', 'best_ask', 'worst_fill_price',
  'is_fully_filled', 'fee_amount', 'user_funds_needed', 'liquidation_price',
];

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function object(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function text(value, max = 32_000) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > max) fail('worm_invalid_data');
  return value;
}

function id(value) {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(value)) fail('invalid_query');
  return value;
}

function outcomeName(value) {
  if (!['yes', 'no'].includes(value)) fail('invalid_query');
  return value;
}

function fixed(value, { zero = false, max = SCALE * 1_000_000_000_000n } = {}) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,12})?$/.test(value)) fail('worm_invalid_data');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * SCALE + BigInt(fraction.padEnd(12, '0'));
  if (result > max || (!zero && result === 0n)) fail('worm_invalid_data');
  return result;
}

function wire(value) {
  const fraction = (value % SCALE).toString().padStart(12, '0').replace(/0+$/, '');
  return String(value / SCALE) + (fraction ? '.' + fraction : '');
}

function scalarFields(value, fields) {
  if (value == null) return null;
  if (!object(value)) fail('worm_invalid_data');
  const result = {};
  for (const field of fields) {
    const item = value[field];
    if (item === undefined) continue;
    if (item !== null && !['string', 'number', 'boolean'].includes(typeof item)) fail('worm_invalid_data');
    if (typeof item === 'string' && item.length > 128) fail('worm_invalid_data');
    if (typeof item === 'number' && !Number.isFinite(item)) fail('worm_invalid_data');
    result[field] = item;
  }
  return result;
}

function rules(value, depth = 0) {
  if (value == null) return null;
  if (typeof value === 'string') return text(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 5 || typeof value !== 'object') fail('worm_invalid_data');
  if (Array.isArray(value)) {
    if (value.length > 100) fail('worm_invalid_data');
    return value.map(item => rules(item, depth + 1));
  }
  const entries = Object.entries(value);
  if (entries.length > 100) fail('worm_invalid_data');
  return Object.fromEntries(entries.map(([key, item]) => [text(key, 128), rules(item, depth + 1)]));
}

const CATALOG_CATEGORIES = new Set(['politics', 'sports', 'crypto', 'wtf', 'tech', 'finance', 'weather']);
const CATALOG_SORTS = new Set(['trending', 'ending_soon', 'created', 'total_volume']);
const CATALOG_SPORT_SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const EVENT_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVENT_RESPONSE_BYTES = 4 * 1024 * 1024;

function cursorToken(value, code = 'invalid_query') {
  if (value == null) return null;
  // An opaque transport token: bound its size, never decode or rewrite it.
  if (typeof value !== 'string' || value.length > 2000 || !/^[\x21-\x7e]+$/.test(value)) fail(code);
  return value;
}

export function wormCatalogParameters({ limit = 20, cursor = null, category = null, q = null, sort = null,
  sport = null, league = null, tag = null, group = null, geo = null, resolutionAfter = null } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
      || (category != null && !CATALOG_CATEGORIES.has(category))
      || (sort != null && !CATALOG_SORTS.has(sort)) || (q != null && typeof q !== 'string')
      || (sport != null && (category !== 'sports' || typeof sport !== 'string' || !CATALOG_SPORT_SLUG.test(sport)))
      || (league != null && (sport == null || typeof league !== 'string' || !CATALOG_SPORT_SLUG.test(league)))
      || (tag != null && !wormTopicFilter(category, tag))
      || (geo != null && (!validWormGeoFilter({ geo, tag, group, sport, league })))
      || (group != null && (group !== 'event' || category !== 'wtf' || tag != null))
      || (resolutionAfter != null && !validWormTopicCutoff(resolutionAfter))) fail('invalid_query');
  const phrase = q == null ? null : q.replace(/\s+/gu, ' ').trim() || null;
  if (phrase != null && (phrase.length < 2 || phrase.length > 200 || /[\x00-\x1f\x7f]/.test(phrase))) fail('invalid_query');
  return { limit, cursor: cursorToken(cursor), category, q: phrase, sort, sport, league,
    ...(tag ? { tag } : {}), ...(group ? { group } : {}), ...(geo ? { geo } : {}),
    ...(resolutionAfter != null ? { resolutionAfter } : {}) };
}

function optionalString(value, max = 256) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value : null;
}

function secondsDate(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 253_402_300_799
    ? new Date(value * 1000).toISOString() : null;
}

function structuredGeography(value) {
  if (!object(value)) return null;
  const countryCode = optionalString(value.country_code ?? value.countryCode, 3);
  const city = optionalString(value.city);
  const region = optionalString(value.region);
  const country = optionalString(value.country);
  const coordinates = [value.latitude, value.longitude];
  const validCoordinates = coordinates.every(number => typeof number === 'number' && Number.isFinite(number))
    && Math.abs(coordinates[0]) <= 90 && Math.abs(coordinates[1]) <= 180;
  const location = { city, region, country, countryCode: countryCode && /^[A-Z]{2,3}$/.test(countryCode) ? countryCode : null,
    latitude: validCoordinates ? coordinates[0] : null, longitude: validCoordinates ? coordinates[1] : null };
  return Object.values(location).some(item => item != null) ? location : null;
}

function catalogMetadata(row) {
  const createdAt = secondsDate(row.created);
  const geography = structuredGeography(row.geography) ?? structuredGeography(row.location)
    ?? structuredGeography(row.event?.geography) ?? structuredGeography(row.event?.location);
  return {
    eventId: optionalString(row.event?.condition_id, 512), eventLogo: optionalString(row.event?.logo, 2000),
    eventThumbnail: optionalString(row.event?.thumbnail_url, 2000),
    createdAt, createdTimestamp: createdAt ? row.created : null,
    sport: optionalString(typeof row.sport === 'string' ? row.sport : row.sport?.slug, 64),
    league: optionalString(typeof row.league === 'string' ? row.league : row.league?.slug, 64),
    geography, location: structuredGeography(row.location),
  };
}

function feeFields(config, original) {
  const spot = config?.kind === 'orderbook';
  const result = {
    // Deprecated top-level spot rates never stand in for external venue fees.
    makerRate: spot ? config.maker_fee_rate ?? original.maker_fee ?? null : null,
    takerRate: spot ? config.taker_fee_rate ?? original.taker_fee ?? null : null,
    opening: config?.opening_fee ?? null,
    closing: config?.closing_fee ?? null,
    annual: config?.annual_fee_rate ?? null,
    source: config ? 'worm_market_config' : 'not_provided',
  };
  for (const field of ['makerRate', 'takerRate', 'opening', 'closing', 'annual']) {
    if (result[field] != null) fixed(result[field], { zero: true, max: SCALE });
  }
  return result;
}

function normalizedMarket(row) {
  if (!object(row)) fail('worm_invalid_data');
  const config = scalarFields(row.config, CONFIG_FIELDS);
  if (!Array.isArray(row.outcomes) || row.outcomes.length !== 2
    || !row.outcomes.some(o => o?.is_yes === true) || !row.outcomes.some(o => o?.is_yes === false)) fail('worm_invalid_data');
  const resolutionAt = secondsDate(row.resolution_date);
  if (row.resolution_date != null && !resolutionAt) fail('worm_invalid_data');
  const venues = row.venues ?? [];
  if (!Array.isArray(venues) || venues.length > 20) fail('worm_invalid_data');
  return {
    id: id(row.condition_id), title: text(row.title, 1000), eventTitle: text(row.event?.title, 1000),
    description: text(row.description), rules: rules(row.rules), state: text(row.state, 64),
    category: text(row.category, 128), logo: text(row.logo, 2000), lastTradePrice: text(row.last_trade_price, 64),
    outcomes: row.outcomes.map(o => ({ is_yes: o.is_yes, text: text(o.text, 1000) })),
    provider: config?.kind ?? null, providerRole: 'default_backend',
    resolutionAt,
    // Resolution date is preserved, never presented as kickoff or a guaranteed withdrawal time.
    resolutionTimestamp: resolutionAt ? row.resolution_date : null,
    marginEnabled: row.margin_enabled === true, config, fees: feeFields(config, row),
    venues: venues.map(v => {
      if (!object(v)) fail('worm_invalid_data');
      return { venue: text(v.venue, 64), marketKey: text(v.market_key, 256),
        fees: scalarFields(v.fees, ['opening', 'closing', 'annual']),
        marginEnabled: v.margin_enabled === true, maxLeverage: text(v.max_leverage, 64),
        settlement: scalarFields(v.settlement, ['state', 'outcome', 'price']), rules: rules(v.settlement_rules) };
    }),
    source: 'worm', readOnly: true, observedAt: new Date().toISOString(),
    ...wormSportsSchedule(row),
    ...catalogMetadata(row),
  };
}

async function get(path, query, fetchImpl, options) {
  if (typeof fetchImpl !== 'function') fail('worm_data_unavailable');
  const url = new URL(path, BASE);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));
  const envelope = await publicJson(fetchImpl, url.toString(), undefined, options);
  if (!object(envelope) || envelope.error != null || !Object.hasOwn(envelope, 'data')) fail('worm_upstream_error');
  return { data: envelope.data, meta: envelope.meta ?? {} };
}

function catalogResolutionCutoff(resolutionAfter, observedTime) {
  // Keep the search filter stable within a cache interval, even on an older catalog link.
  // Check exact market dates against the current time below.
  return Math.max(resolutionAfter ?? 0, Math.floor(observedTime / 300_000) * 300);
}

function searchSummary(hit, type) {
  if (!object(hit) || hit.result_type !== type || !object(hit.summary)) fail('worm_invalid_data');
  return hit.summary;
}

function futureResolution(row, observedTime) {
  return secondsDate(row?.resolution_date) != null && row.resolution_date * 1000 > observedTime;
}

export async function getWormMarkets({ fetchImpl = globalThis.fetch, now = Date.now, ...input } = {}) {
  const { limit, cursor, category, q, sort, sport, league, tag, group, geo, resolutionAfter } = wormCatalogParameters(input);
  const observedTime = now();
  const sportsFilters = { ...(sport ? { sport } : {}), ...(league ? { league } : {}) };
  const latamSoccer = sport === 'soccer' && geo === 'latam';
  const upstreamLeague = latamSoccer ? WORM_LATAM_SOCCER_LEAGUES.join(',') : league;
  // Worm omits gubernatorial races from mexico-election but includes them under mexico.
  const searchTag = latamSoccer ? null : wormGeoSearchTags(geo ?? (tag === 'mexico-election' ? 'mexico' : null)) ?? tag;
  const eventResults = Boolean(searchTag || group === 'event');
  const query = { state: 'open', limit, ...(cursor ? { cursor } : {}), ...(category ? { category } : {}),
    ...(sport ? { sport } : {}), ...(upstreamLeague ? { league: upstreamLeague } : {}),
    ...(sort ? { sort } : {}), ...(q ? { q } : {}),
    ...(searchTag ? { tag: searchTag } : {}), mode: 'keyword', result_type: eventResults ? 'event' : 'market',
    resolution_time_gt: catalogResolutionCutoff(resolutionAfter, observedTime) };
  // Keep the provider cursor with the filters and sort that produced it.
  const { data, meta } = await get('/search/', query, fetchImpl, { maxBytes: EVENT_RESPONSE_BYTES });
  if (!Array.isArray(data) || data.length > limit) fail('worm_invalid_data');
  const rows = data.map(hit => searchSummary(hit, query.result_type));
  const markets = eventResults ? rows.flatMap(event => {
    const eventCategory = geo && !category && CATALOG_CATEGORIES.has(event.category) ? event.category : category;
    return eventCategory ? catalogEventMarkets(event, eventCategory, observedTime) : [];
  })
    .map(market => tag === 'oscars' ? { ...market, catalogTag: tag } : market)
    : rows.filter(row => row.state === 'open' && futureResolution(row, observedTime)).map(row => {
    const market = normalizedMarket(row);
    // A scoped request supplies sport and league membership when the
    // public market summary omits those fields.
    if (market.category === 'sports') {
      market.sport ??= sport;
      market.league ??= league;
      if (latamSoccer) market.catalogGeo = geo;
    }
    return market;
  });
  assertUniqueMarketIds(markets);
  const nextCursor = cursorToken(meta.next_cursor, 'worm_invalid_data');
  return { source: 'worm', readOnly: true, observedAt: new Date(observedTime).toISOString(),
    markets, nextCursor, hasMore: nextCursor != null, pageSize: limit,
    filters: { category, q, ...sportsFilters, ...(tag ? { tag } : {}), ...(group ? { group } : {}), ...(geo ? { geo } : {}) }, sort, detailRequired: true };
}

export async function getWormResolvedMarkets({ fetchImpl = globalThis.fetch, now = Date.now, recentEnd = null,
  tolerant = false, ...input } = {}) {
  const { limit, cursor, category, q, sort, sport, league, geo } = wormCatalogParameters(input);
  const latamSoccer = sport === 'soccer' && geo === 'latam';
  const upstreamLeague = latamSoccer ? WORM_LATAM_SOCCER_LEAGUES.join(',') : league;
  const tag = latamSoccer ? null : wormGeoSearchTags(geo);
  const { data, meta } = await get('/search/', {
    state: 'resolved', mode: 'keyword', result_type: 'market', limit,
    ...(cursor ? { cursor } : {}), ...(category ? { category } : {}), ...(q ? { q } : {}),
    ...(sort && sort !== 'ending_soon' ? { sort } : {}),
    ...(sport ? { sport } : {}), ...(upstreamLeague ? { league: upstreamLeague } : {}), ...(tag ? { tag } : {}),
    ...(recentEnd == null ? {} : { resolution_time_gt: recentEnd - 3 * 86_400, resolution_time_lt: recentEnd }),
  }, fetchImpl, { maxBytes: EVENT_RESPONSE_BYTES });
  if (!Array.isArray(data) || data.length > limit) fail('worm_invalid_data');
  const markets = new Map();
  for (const hit of data) {
    try {
      const row = searchSummary(hit, 'market');
      if (row.state !== 'resolved' || (category && row.category !== category)) continue;
      const market = normalizedMarket(row);
      if (tolerant && (!market.title || market.outcomes.some(outcome => !outcome.text))) fail('worm_invalid_data');
      if (market.category === 'sports') {
        market.sport ??= sport;
        market.league ??= league;
        if (latamSoccer) market.catalogGeo = geo;
      }
      if (!tolerant && markets.has(market.id)) fail('worm_invalid_data');
      markets.set(market.id, market);
    } catch (error) {
      // A malformed search hit should not take down the storefront archive.
      if (!tolerant || error.code !== 'worm_invalid_data') throw error;
    }
  }
  const nextCursor = cursorToken(meta.next_cursor, 'worm_invalid_data');
  return { source: 'worm', readOnly: true, observedAt: new Date(now()).toISOString(), markets: [...markets.values()],
    nextCursor, hasMore: nextCursor != null, pageSize: limit };
}

export async function searchWormAdminEvents({ fetchImpl = globalThis.fetch, now = Date.now, ...input } = {}) {
  const { limit, cursor, category, q, sport, league, tag } = wormCatalogParameters(input);
  const { data, meta } = await get('/search/', {
    state: 'open', limit, mode: 'keyword', result_type: 'event',
    ...(q ? { q } : { sort: 'trending' }), ...(cursor ? { cursor } : {}), ...(category ? { category } : {}),
    ...(sport ? { sport } : {}), ...(league ? { league } : {}), ...(tag ? { tag: tag === 'mexico-election' ? 'mexico' : tag } : {}),
    resolution_time_gt: catalogResolutionCutoff(null, now()),
  }, fetchImpl, { maxBytes: EVENT_RESPONSE_BYTES });
  if (!Array.isArray(data) || data.length > limit) fail('worm_invalid_data');
  const events = data.flatMap(hit => {
    const raw = searchSummary(hit, 'event');
    const parent = eventParent(raw);
    const markets = raw.markets.filter(row => row?.state === 'open');
    if (!parent.title || !markets.length) return [];
    return [{ eventId: parent.condition_id, title: parent.title, category: text(raw.category, 128),
      league: catalogMetadata(raw).league ?? league,
      ...wormSportsSchedule({ category: raw.category, event: parent }),
      markets: markets.map(row => ({ id: id(row.condition_id), title: text(row.title, 1000),
        state: row.state, resolutionAt: secondsDate(row.resolution_date) })) }];
  });
  return { events, nextCursor: cursorToken(meta.next_cursor, 'worm_invalid_data') };
}

export async function getWormMarket({ marketId, fetchImpl = globalThis.fetch, includeEventSchedule = true } = {}) {
  const key = id(marketId);
  const { data } = await get(`/markets/${key}/`, null, fetchImpl);
  if (data?.condition_id !== key) fail('worm_invalid_data');
  const market = normalizedMarket(data);
  if (!includeEventSchedule || market.category !== 'sports' || market.startAt || !EVENT_ID.test(market.eventId ?? '')) {
    return market;
  }
  // Some venues publish kickoff only in the linked event description. Loading it is optional.
  const event = await get(`/events/${market.eventId}/`, null, fetchImpl).catch(() => null);
  if (event?.data?.condition_id === market.eventId && event.data.category === 'sports') {
    Object.assign(market, wormSportsSchedule({ ...data, event: event.data }));
  }
  return market;
}

function eventParent(event) {
  if (!object(event)) fail('worm_invalid_data');
  if (typeof event.condition_id !== 'string' || !EVENT_ID.test(event.condition_id) || !Array.isArray(event.markets)) {
    fail('worm_invalid_data');
  }
  return { condition_id: event.condition_id, title: text(event.title, 1000), logo: text(event.logo, 2000),
    description: text(event.description), thumbnail_url: text(event.thumbnail_url, 2000),
    geography: event.geography, location: event.location };
}

function eventMarkets(parent, rows) {
  return rows.map(row => {
    if (!object(row) || (row.event?.condition_id != null && row.event.condition_id !== parent.condition_id)) {
      fail('worm_invalid_data');
    }
    return normalizedMarket({ ...row, event: parent });
  });
}

function openEventMarkets(event, category, limit) {
  if (!object(event)) fail('worm_invalid_data');
  if (event.category !== category) return [];
  const parent = eventParent(event);
  const open = event.markets.filter(row => row?.state === 'open' && row.category === category);
  return eventMarkets(parent, open.slice(0, limit));
}

function catalogEventMarkets(event, category, observedTime) {
  if (event.category !== category) return [];
  const parent = eventParent(event);
  const series = event.live?.kind === 'crypto_series' ? event.live.market_spec : null;
  const endAt = secondsDate(series?.schedule?.expires_at);
  if (endAt && Date.parse(endAt) <= observedTime) return [];
  // Keyword search verifies the group is upcoming. Its compact children normally omit their individual dates.
  const samples = event.markets.filter(row => row?.state === 'open' && (row.category == null || row.category === category)
    && (row.resolution_date == null || futureResolution(row, observedTime)));
  const ranked = category === 'sports' || category === 'weather'
    ? samples : orderWormMarketsByContest(samples, row => row.last_trade_price);
  return eventMarkets(parent, ranked.slice(0, 2).map(row => ({ ...row, category, created: row.created ?? event.created,
    ...(category === 'weather' ? { description: row.description ?? parent.description } : {}) })))
    .map(market => ({ ...market, upcomingEvent: true, ...(endAt ? { endAt } : {}),
      ...(series?.condition?.period === 'm5' ? { crypto5min: true } : {}) }));
}

function assertUniqueMarketIds(markets) {
  if (new Set(markets.map(market => market.id)).size !== markets.length) fail('worm_invalid_data');
}

export async function getWormWeatherEvents({ limit = 100, cursor = null, resolutionAfter = null,
  now = Date.now, fetchImpl = globalThis.fetch } = {}) {
  const parameters = wormCatalogParameters({ limit, cursor, category: 'weather', resolutionAfter });
  const observedTime = now();
  // The event index includes daily weather series missing from Worm's market index.
  const { data, meta } = await get('/search/', {
    state: 'open', category: 'weather', limit, sort: 'ending_soon',
    ...(parameters.cursor ? { cursor: parameters.cursor } : {}),
    mode: 'keyword', result_type: 'event', resolution_time_gt: catalogResolutionCutoff(resolutionAfter, observedTime),
  }, fetchImpl, { maxBytes: EVENT_RESPONSE_BYTES });
  if (!Array.isArray(data) || data.length > limit) fail('worm_invalid_data');
  const markets = data.flatMap(hit => catalogEventMarkets(searchSummary(hit, 'event'), 'weather', observedTime));
  assertUniqueMarketIds(markets);
  const nextCursor = cursorToken(meta.next_cursor, 'worm_invalid_data');
  return { source: 'worm', readOnly: true, observedAt: new Date(observedTime).toISOString(),
    markets, nextCursor, hasMore: nextCursor != null, pageSize: limit };
}

export async function getWormSportsEvents({ sport, league, sort, limit = 100, ...input } = {}) {
  // A future group index entry can still include open contracts whose exact resolution date has passed.
  const { source, readOnly, observedAt, markets, nextCursor, hasMore, pageSize } = await getWormMarkets({
    ...input, category: 'sports', sport, league, sort: sort ?? 'ending_soon', limit,
  });
  return { source, readOnly, observedAt, nextCursor, hasMore, pageSize, markets: markets.filter(market =>
    market.category === 'sports' && market.sport === sport && (!league || market.league === league)
    && EVENT_ID.test(market.eventId ?? '')) };
}

async function readWormEvent({ eventId, fetchImpl = globalThis.fetch } = {}) {
  if (typeof eventId !== 'string' || !EVENT_ID.test(eventId)) fail('invalid_query');
  const { data } = await get(`/events/${eventId}/`, null, fetchImpl, { maxBytes: EVENT_RESPONSE_BYTES });
  if (data?.condition_id !== eventId) fail('worm_invalid_data');
  return data;
}

export function wormSoccerFixtureOutcomePrice(value) {
  if (typeof value !== 'string' || !/^(?:0(?:\.\d{1,12})?|1(?:\.0{1,12})?)$/.test(value)) {
    return { yesPrice: null, noPrice: null };
  }
  const yes = fixed(value, { zero: true, max: SCALE });
  return { yesPrice: Number(wire(yes)), noPrice: Number(wire(SCALE - yes)) };
}

function fixtureOutcomes(event, parent) {
  const sport = catalogMetadata(event).sport ?? event.live?.sports_event?.sport?.slug;
  // The event detail often omits sport. Use known Worm soccer league assets only when taxonomy is absent.
  if (event.category !== 'sports' || (sport ?? wormSoccerArtworkScope(parent.logo)?.sport) !== 'soccer') return [];
  const names = wormSoccerFixtureNames(parent.title);
  if (names.length !== 2) return [];
  const result = new Map();
  for (const row of event.markets) {
    const role = row?.category === 'sports' && wormSoccerFixtureRole(names, row.title, row.outcomes);
    if (!role) continue;
    // The main fixture contracts lead the event collection, optionally interleaved with a total.
    // A repeated exact title before all three roles appear makes the result ambiguous.
    if (result.has(role) || (row.event?.condition_id != null && row.event.condition_id !== parent.condition_id)) return [];
    const firstRules = Array.isArray(row.venues) ? row.venues.map(venue => venue?.settlement_rules?.[0]) : [];
    if (!wormSoccerFixtureIsFullTime(firstRules)) return [];
    const logo = text(row.logo, 2000);
    result.set(role, { role, marketId: id(row.condition_id), title: row.title,
      logo: logo === parent.logo ? null : logo, state: text(row.state, 64),
      ...wormSoccerFixtureOutcomePrice(row.last_trade_price) });
    if (result.size === 3) break;
  }
  if (result.size !== 3 || new Set([...result.values()].map(item => item.marketId)).size !== 3) return [];
  return ['home', 'draw', 'away'].map(role => result.get(role));
}

export async function getWormSoccerCard({ eventId, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const data = await readWormEvent({ eventId, fetchImpl });
  const parent = eventParent(data);
  return { source: 'worm', readOnly: true, eventId, title: parent.title, league: catalogMetadata(data).league,
    observedAt: new Date(now()).toISOString(), priceSource: 'last_trade', outcomes: fixtureOutcomes(data, parent) };
}

async function getWormCategoryEvent(category, input) {
  const data = await readWormEvent(input);
  const markets = openEventMarkets(data, category);
  assertUniqueMarketIds(markets);
  return { source: 'worm', readOnly: true, observedAt: new Date().toISOString(), eventId: data.condition_id, markets };
}

export async function getWormEvent(input) {
  const data = await readWormEvent(input);
  const parent = eventParent(data);
  const category = text(data.category, 128);
  if (!parent.title || !category) fail('worm_invalid_data');
  const markets = eventMarkets(parent, data.markets);
  assertUniqueMarketIds(markets);
  const matchOutcomes = fixtureOutcomes(data, parent);
  const { sport, league } = catalogMetadata(data);
  const expiresAt = data.live?.kind === 'crypto_series' ? secondsDate(data.live.market_spec?.schedule?.expires_at) : null;
  return { source: 'worm', readOnly: true, observedAt: new Date().toISOString(),
    eventId: parent.condition_id, title: parent.title, description: parent.description, logo: parent.logo,
    category, createdAt: secondsDate(data.created), ...wormSportsSchedule({ category, event: parent }), markets,
    ...(sport ? { sport } : {}), ...(league ? { league } : {}),
    ...(matchOutcomes.length ? { matchOutcomes } : {}) };
}

export function getWormWeatherEvent(input) {
  return getWormCategoryEvent('weather', input);
}

export function getWormSportsEvent(input) {
  return getWormCategoryEvent('sports', input);
}

export function getWormHistoryForWindow({ marketId, startTime, endTime, interval, fetchImpl = globalThis.fetch,
  now = Date.now } = {}) {
  const conditionId = id(marketId);
  return readWormOddsHistory({ conditionId, startTime, endTime, interval, now,
    getJson: path => get(path, null, fetchImpl) });
}

export async function getWormHistory({ marketId, range = '24h', fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (typeof range !== 'string' || !Object.hasOwn(WORM_HISTORY_RANGES, range)) fail('invalid_query');
  const { seconds, interval } = WORM_HISTORY_RANGES[range];
  const observed = now();
  const endTime = Math.floor(observed / 1000);
  const history = await getWormHistoryForWindow({
    marketId, startTime: endTime - seconds, endTime, interval, fetchImpl, now: () => observed,
  });
  return { ...history, range };
}

function levels(rows, buy, depth) {
  if (!Array.isArray(rows) || rows.length > depth) fail('worm_invalid_data');
  const parsed = rows.map(row => ({ price: fixed(row?.price, { max: SCALE - 1n }), shares: fixed(row?.total_amount) }));
  parsed.sort((a, b) => a.price === b.price ? 0 : (a.price < b.price ? -1 : 1) * (buy ? 1 : -1));
  if (parsed.some((row, i) => i > 0 && row.price === parsed[i - 1].price)) fail('worm_invalid_data');
  return parsed.map(row => ({ price: wire(row.price), shares: wire(row.shares) }));
}

export async function getWormBook({ marketId, outcome = 'yes', depth = 100, fetchImpl = globalThis.fetch } = {}) {
  const key = id(marketId);
  const selected = outcomeName(outcome);
  if (!Number.isInteger(depth) || depth < 1 || depth > 100) fail('invalid_query');
  const { data } = await get(`/markets/${key}/book/`, { depth, is_yes: selected === 'yes' }, fetchImpl);
  if (data?.market !== key || data.is_yes !== (selected === 'yes')) fail('worm_invalid_data');
  const bids = levels(data.bid, false, depth);
  const asks = levels(data.ask, true, depth);
  if (bids.length && asks.length && fixed(bids[0].price) >= fixed(asks[0].price)) fail('worm_invalid_data');
  return { source: 'worm', readOnly: true, marketId: key, outcome: selected,
    bids, asks, bestBid: bids[0]?.price ?? null, bestAsk: asks[0]?.price ?? null,
    observedAt: new Date().toISOString(), upstreamTimestamp: null, expiresAt: null,
    freshness: 'receipt_time_only', depthLimit: depth };
}

// Worm returns one outcome per book request. Opposite bids and asks are
// complementary levels of the same book, with the same observation time.
export function mirrorWormBookTop({ bestBid, bestAsk, observedAt }) {
  const complement = price => price == null ? null : wire(SCALE - fixed(price, { max: SCALE - 1n }));
  return { bestBid: complement(bestAsk), bestAsk: complement(bestBid), observedAt };
}

function sweepCash(rows, target) {
  let remaining = target;
  let shares = 0n;
  let gross = 0n;
  for (const row of rows) {
    const price = fixed(row.price);
    const available = fixed(row.shares);
    const taken = available < remaining * SCALE / price ? available : remaining * SCALE / price;
    const cash = taken * price / SCALE;
    shares += taken;
    gross += cash;
    remaining -= cash;
    if (remaining <= 1n) break;
  }
  return { shares: wire(shares), gross: wire(gross), average: shares ? wire(gross * SCALE / shares) : null,
    full: remaining <= 1n };
}

export async function getWormTradeEstimate({ marketId, outcome = 'yes', side = 'buy', usdcAmount,
  fetchImpl = globalThis.fetch } = {}) {
  const key = id(marketId);
  const selected = outcomeName(outcome);
  if (!['buy', 'sell'].includes(side)) fail('invalid_query');
  let funds;
  try { funds = fixed(usdcAmount, { max: SCALE * 100_000n }); } catch { fail('invalid_query'); }
  const market = await getWormMarket({ marketId: key, fetchImpl, includeEventSchedule: false });
  const external = EXTERNAL_BACKENDS.has(market.provider);
  const open = market.state === 'open' && (external || market.provider === 'orderbook');
  const usesProviderEstimate = open && side === 'buy' && external;
  const book = open && !usesProviderEstimate ? await getWormBook({ marketId: key, outcome: selected, fetchImpl }) : null;
  const fees = { ...market.fees, providerFeeAmount: null, providerFundsNeeded: null };
  const warnings = [
    'Read-only preview. Displayed liquidity and provider estimates can change before execution.',
    'Worm exposes no upstream timestamp or guaranteed expiry for this public book snapshot.',
    'Pronos builder revenue, net proceeds, FX costs and all-in fee totals are unverified.',
    'Default backend metadata and listed venues do not prove which venue would execute a trade.',
  ];
  const base = { source: 'worm', readOnly: true, executable: false, marketId: key, outcome: selected,
    side, leverage: 1, usdcAmount: wire(funds), observedAt: new Date().toISOString(), expiresAt: null,
    market, book, fees, warnings, providerEstimate: null, executionVenue: null,
    amountBasis: side === 'buy' ? 'input_funds' : 'target_gross_proceeds' };
  if (!open) return { ...base, status: 'unavailable', kind: 'unsupported',
    shares: null, averagePrice: null, estimatedGrossUSDC: null,
    warnings: [...warnings, 'Market is not open or has no supported trading backend.'] };

  if (usesProviderEstimate) {
    // The public estimate endpoint models an opening position. It is not a sell quote.
    const { data } = await get('/margin/positions/estimate/', { market_condition_id: key,
      funds: wire(funds), leverage: '1', is_yes: selected === 'yes', venue: market.provider }, fetchImpl);
    const estimate = scalarFields(data, ESTIMATE_FIELDS);
    if (!estimate || typeof estimate.is_fully_filled !== 'boolean') fail('worm_invalid_data');
    for (const field of ['average_price', 'total_shares', 'total_cost', 'fee_amount', 'user_funds_needed']) {
      fixed(estimate[field], { zero: true });
    }
    return { ...base, kind: 'provider_estimate', status: estimate.is_fully_filled ? 'estimated' : 'partial',
      shares: estimate.total_shares, averagePrice: estimate.average_price, estimatedGrossUSDC: estimate.total_cost,
      providerEstimate: estimate, fees: { ...fees, providerFeeAmount: estimate.fee_amount,
        providerFundsNeeded: estimate.user_funds_needed },
      warnings: [...warnings, 'Provider fee_amount, total_cost and user_funds_needed are separate reported fields. Their all-in accounting is unverified.'] };
  }

  const quote = sweepCash(side === 'buy' ? book.asks : book.bids, funds);
  return { ...base, kind: 'visible_book_simulation', status: quote.full ? 'estimated' : 'partial',
    shares: quote.shares, averagePrice: quote.average, estimatedGrossUSDC: quote.gross,
    warnings: [...warnings, side === 'sell'
      ? 'Sell preview sweeps visible bids toward the requested gross proceeds. Fees are excluded and owned shares are unverified.'
      : 'Buy preview sweeps visible asks with the input funds before fees. No provider execution quote was obtained.'] };
}

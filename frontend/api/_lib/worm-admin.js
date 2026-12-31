import { getWormEvent, getWormMarket, getWormMarkets, searchWormAdminEvents, wormCatalogParameters } from './worm-public.js';
import { listWormFeaturedPins, setWormFeaturedPin, wormFeaturedKey } from './worm-featured.js';
import { createWormSharedStore } from './worm-shared-store.js';
import { createWormBudgetFetch, createWormSharedReads, wormSharedStoreUnavailable } from './worm-shared-reads.js';

const DEFAULT_PAGE_SIZE = 30;

function adminError(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}

export function createWormAdminCatalogRead({ env, fetchImpl, now, store = createWormSharedStore({ env, fetchImpl }) }) {
  if (!store && env.VERCEL === '1') throw wormSharedStoreUnavailable();
  const readShared = store && createWormSharedReads({ store, now });
  const pages = store ? createWormBudgetFetch({ store, fetchImpl, now })('pages') : fetchImpl;
  return async (query, load) => {
    const read = () => load(async (url, options) => {
      const response = await pages(url, options);
      if (response.status === 404) throw adminError('worm_market_not_found', 404);
      return response;
    });
    if (!readShared) return read();
    const record = await readShared(`admin:worm:${JSON.stringify(query)}`, read, { freshMs: 30_000 });
    return record.data;
  };
}

function adminMarketRow(item, kind, now, { indexedEvent = false } = {}) {
  const isEvent = kind === 'event';
  const id = isEvent ? item.eventId : item.id;
  if (!wormFeaturedKey(kind, id) || !item.title) return null;
  const openMarkets = (isEvent ? item.markets : [item]).filter(market => market.state === 'open');
  const validDates = openMarkets.flatMap(market => {
    const dates = [market.endAt, market.resolutionAt].filter(value => Number.isFinite(Date.parse(value)));
    return dates.every(value => Date.parse(value) > now()) ? dates.slice(-1) : [];
  });
  const resolutionAt = validDates.sort().at(-1) ?? null;
  const open = resolutionAt != null || (indexedEvent && openMarkets.some(market =>
    ![market.endAt, market.resolutionAt].some(value => Number.isFinite(Date.parse(value)))));
  return {
    id, kind, question: item.title, category: item.category ?? null,
    league: item.league ?? null, eventId: isEvent ? id : item.eventId ?? null,
    startAt: item.startAt ?? null, resolutionAt, status: open ? 'active' : 'closed',
  };
}

async function loadWormAdminItem({ read, id, kind, now }) {
  const load = fetchImpl => kind === 'event'
    ? getWormEvent({ eventId: id, fetchImpl })
    : getWormMarket({ marketId: id, fetchImpl, includeEventSchedule: false });
  const item = await read([kind, id], load);
  const row = adminMarketRow(item, kind, now);
  if (!row || row.id !== id) throw adminError('worm_market_not_found', 404);
  return row;
}

export async function listWormAdminMarkets({
  query, sql, env = process.env, fetchImpl = globalThis.fetch, now = Date.now,
  enabled = env.WORM_PREVIEW_ENABLED === 'true', readCatalog,
  listPins = options => listWormFeaturedPins(sql, options),
}) {
  if (!enabled) throw adminError('worm_preview_disabled', 404);
  const { kind = 'event', featured, cursor, limit: limitParam, sport: sportParam, league: leagueParam, tag: tagParam } = query;
  if (!['event', 'market'].includes(kind) || (featured != null && featured !== '1')
    || (featured && [cursor, limitParam, sportParam, leagueParam, tagParam].some(value => value != null))
    || (kind !== 'event' && tagParam != null)
    || (limitParam != null && (typeof limitParam !== 'string' || !/^[1-9]\d{0,2}$/.test(limitParam)))
    || (query.q != null && typeof query.q !== 'string')) {
    throw adminError('invalid_query');
  }
  const q = (query.q ?? '').trim().replace(/\s+/gu, ' ');
  if ((q.length && q.length < 2) || q.length > 120 || /[\x00-\x1f\x7f]/.test(q)) throw adminError('invalid_query');
  const { category, limit, sport, league, tag } = wormCatalogParameters({ category: query.category,
    limit: limitParam == null ? DEFAULT_PAGE_SIZE : Number(limitParam), sport: sportParam, league: leagueParam, tag: tagParam });
  const matchesCategory = row => row && (category == null || row.category === category);

  const pins = await listPins({ includeDetails: Boolean(featured) });
  const pinnedKeys = new Set(pins.map(pin => wormFeaturedKey(pin.kind, pin.id)));
  if (featured) {
    const needle = q.toLocaleLowerCase();
    const markets = pins.map(pin => ({ ...pin.details, id: pin.id, kind: pin.kind,
      question: pin.details?.question ?? pin.id, status: 'saved', featured: true }));
    return { markets: markets.filter(row => matchesCategory(row) && (!needle || row.question?.toLocaleLowerCase().includes(needle)
      || row.id.includes(q))), nextCursor: null };
  }

  const read = readCatalog ?? createWormAdminCatalogRead({ env, fetchImpl, now });
  const markRows = rows => rows.filter(matchesCategory).map(row => ({ ...row,
    featured: pinnedKeys.has(wormFeaturedKey(row.kind, row.id)) }));
  const exactId = q.replace(/^#/, '');
  if (wormFeaturedKey(kind, exactId)) {
    const row = await loadWormAdminItem({ read, id: exactId, kind, now }).catch(error => {
      if (error.code === 'worm_market_not_found') return null;
      throw error;
    });
    return { markets: markRows([row]), nextCursor: null };
  }

  const filters = { q, category, limit, cursor: cursor ?? null, sport, league, ...(tag && { tag }) };
  const data = await read(['catalog', kind, filters], fetch => kind === 'event'
    ? searchWormAdminEvents({ fetchImpl: fetch, now, ...filters })
    : getWormMarkets({ fetchImpl: fetch, now, ...filters, sort: q ? null : 'trending' }),
  );
  const rows = (data.events ?? data.markets).map(item => adminMarketRow(item, kind, now, { indexedEvent: kind === 'event' }));
  return { markets: markRows(rows.filter(row => row?.status === 'active')), nextCursor: data.nextCursor };
}

export async function changeWormAdminFeature({
  body, admin, sql, env = process.env, fetchImpl = globalThis.fetch, now = Date.now,
  enabled = env.WORM_PREVIEW_ENABLED === 'true', readCatalog,
  setPin = value => setWormFeaturedPin(sql, value),
}) {
  if (!enabled) throw adminError('worm_preview_disabled', 404);
  const { kind, id, featured } = body;
  if (Object.keys(body).some(key => !['provider', 'kind', 'id', 'featured'].includes(key))
    || !wormFeaturedKey(kind, id) || typeof featured !== 'boolean') throw adminError('invalid_worm_feature');

  let details;
  if (featured) {
    const read = readCatalog ?? createWormAdminCatalogRead({ env, fetchImpl, now });
    details = await loadWormAdminItem({ read, id, kind, now });
    if (details.status !== 'active') throw adminError('worm_market_not_open', 409);
  }
  return { ok: true, ...(await setPin({ kind, id, featured, reviewer: admin.username, details })) };
}

export function sendWormAdminFailure(res, error) {
  if (error.code === 'worm_rate_limited' || error.code === 'worm_store_unavailable' || error.code === 'worm_read_pending') {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
    return res.status(error.code === 'worm_rate_limited' ? 429 : 503).json({ error: error.code });
  }
  if (error.status || error.code === 'invalid_query') {
    return res.status(error.status || 400).json({ error: error.code });
  }
  console.error('[admin/worm] error', { code: error?.code });
  return res.status(502).json({ error: 'worm_admin_unavailable' });
}

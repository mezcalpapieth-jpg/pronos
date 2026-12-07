import { createHash } from 'node:crypto';
import { wormRegionalSubject } from '../../shared/worm-geography.js';
import { orderWormMarketsByContest, wormContractIsOpen } from './worm-contest.js';
import { wormCatalogParameters } from './worm-public.js';

const ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const VERSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const VIEWS = new Set(['markets', 'resolved_markets', 'weather_events', 'sports_events']);

function invalidQuery() {
  return Object.assign(new Error('invalid_query'), { code: 'invalid_query' });
}

function searchable(text) {
  return typeof text === 'string'
    ? text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim()
    : '';
}

function marketSearch(row) {
  const es = row.translations?.es;
  return [row.title, row.eventTitle, row.description, es?.title, es?.eventTitle, es?.description,
    ...(row.outcomes ?? []).map(outcome => outcome.text), ...(es?.outcomes ?? []).map(outcome => outcome.text)]
    .map(searchable).join(' ');
}

function resolutionTime(row) {
  const dates = [row.endAt, row.resolutionAt].map(Date.parse).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : Infinity;
}

function createdTime(row) {
  return Number.isFinite(row.createdTimestamp) ? row.createdTimestamp : Date.parse(row.createdAt) / 1000 || 0;
}

function reportedVolume(row) {
  const value = Number(row.totalVolume);
  return row.totalVolume != null && Number.isFinite(value) && value >= 0 ? value : -1;
}

function groupByEvent(rows) {
  const events = new Map();
  for (const row of rows) {
    if (!ID.test(row.eventId ?? '')) continue;
    if (!events.has(row.eventId)) events.set(row.eventId, []);
    events.get(row.eventId).push(row);
  }
  return [...events.values()].map(markets => {
    return ['sports', 'weather'].includes(markets[0].category) ? markets : orderWormMarketsByContest(markets);
  });
}

function readPage(cursor, prefix, limit, observed) {
  if (cursor == null) return { asOf: observed, offset: 0 };
  const parts = cursor.startsWith(prefix) && /^(\d{1,16}):([1-9]\d{0,15})$/.exec(cursor.slice(prefix.length));
  if (!parts) throw invalidQuery();
  const asOf = Number(parts[1]);
  const offset = Number(parts[2]);
  if (!Number.isSafeInteger(asOf) || asOf > observed + 5_000 || !Number.isSafeInteger(offset) || offset % limit !== 0) {
    throw invalidQuery();
  }
  return { asOf, offset };
}

export function createWormTournamentCatalog({ snapshot, now = Date.now }) {
  const { version, markets, capturedAt = null } = snapshot ?? {};
  if (typeof version !== 'string' || !VERSION.test(version) || !Array.isArray(markets)) {
    throw new TypeError('invalid_worm_tournament_catalog');
  }

  const marketById = new Map();
  const eventIds = new Set();
  const searchById = new Map();
  const geoById = new Map();
  const tagsById = new Map();
  for (const row of markets) {
    if (typeof row?.id !== 'string' || !ID.test(row.id) || marketById.has(row.id)) {
      throw new TypeError('invalid_worm_tournament_catalog_market');
    }
    marketById.set(row.id, row);
    if (ID.test(row.eventId ?? '')) eventIds.add(row.eventId);
    searchById.set(row.id, marketSearch(row));
    geoById.set(row.id, new Set([...(row.catalogGeos ?? []), row.catalogGeo, wormRegionalSubject(row)].filter(Boolean)));
    tagsById.set(row.id, new Set([...(row.catalogTags ?? []), row.catalogTag].filter(Boolean)));
  }

  const hasMarket = id => marketById.has(id);
  const hasEvent = id => eventIds.has(id);
  const allowedMarket = row => hasMarket(row?.id);
  const allowedFixtureRows = (rows, eventId) => rows.length === 3
    && rows.every(row => marketById.get(row?.marketId)?.eventId === eventId) ? rows : [];

  function list(query) {
    const { view } = query;
    if (!VIEWS.has(view)) throw invalidQuery();
    const weather = view === 'weather_events';
    const sports = view === 'sports_events';
    const resolved = view === 'resolved_markets';
    const { cursor, ...filters } = wormCatalogParameters({ ...query,
      category: weather ? 'weather' : sports ? 'sports' : query.category,
      sort: query.sort ?? (weather || sports ? 'ending_soon' : null),
    });
    const { q, sort, category, sport, league, resolutionAfter, geo, tag, group, limit } = filters;
    const observed = now();
    const scope = createHash('sha256').update(JSON.stringify([view, filters])).digest('base64url').slice(0, 16);
    const prefix = `worm-freeze:${version}:${scope}:`;
    const { asOf, offset } = readPage(cursor, prefix, limit, observed);
    const terms = searchable(q).split(' ').filter(Boolean);
    const selected = markets.filter(row => {
      if (resolved ? row.state !== 'resolved' : !wormContractIsOpen(row, asOf)) return false;
      if ((category && row.category !== category) || (sport && row.sport !== sport) || (league && row.league !== league)
        || ((weather || sports) && !ID.test(row.eventId ?? ''))) return false;
      if (resolutionAfter != null && resolutionTime(row) <= resolutionAfter * 1000) return false;
      if (tag && !tagsById.get(row.id).has(tag)) return false;
      if (geo) {
        const regions = geoById.get(row.id);
        if (!regions.has(geo) && !(geo === 'mexico-latam' && (regions.has('mexico') || regions.has('latam')))) return false;
      }
      return terms.every(term => searchById.get(row.id).includes(term));
    });
    // Keep Worm's capture order for Trending and as the tie-break for other sorts.
    if (sort === 'ending_soon' && !resolved) selected.sort((a, b) => resolutionTime(a) - resolutionTime(b));
    if (sort === 'created') selected.sort((a, b) => createdTime(b) - createdTime(a));
    if (sort === 'total_volume') selected.sort((a, b) => reportedVolume(b) - reportedVolume(a));
    const grouped = !resolved && (weather || Boolean(tag || group || geo && !sport));
    const rows = grouped ? groupByEvent(selected) : selected;
    if (offset > rows.length) throw invalidQuery();
    const page = rows.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor = nextOffset < rows.length ? `${prefix}${asOf}:${nextOffset}` : null;
    // Keep offsets anchored to page one even when an eligible contract expires between requests.
    const stillOpen = row => wormContractIsOpen(row, observed);
    const pageMarkets = grouped ? page.flatMap(children => children.filter(stillOpen).slice(0, 2))
      : resolved ? page : page.filter(stillOpen);
    return { source: 'worm', readOnly: true, observedAt: capturedAt, markets: pageMarkets,
      nextCursor, hasMore: nextCursor !== null, pageSize: limit,
      ...(view === 'markets' ? { filters: { category, q, ...(sport ? { sport } : {}), ...(league ? { league } : {}),
        ...(tag ? { tag } : {}), ...(group ? { group } : {}), ...(geo ? { geo } : {}) }, sort, detailRequired: true } : {}) };
  }

  function filterEvent(data) {
    if (!hasEvent(data?.eventId)) return null;
    const { eventId } = data;
    return { ...data,
      ...(Array.isArray(data.markets) ? { markets: data.markets.filter(row => marketById.get(row?.id)?.eventId === eventId) } : {}),
      // The client expects either a complete three-way fixture or no fixture row.
      ...(Array.isArray(data.matchOutcomes) ? { matchOutcomes: allowedFixtureRows(data.matchOutcomes, eventId) } : {}),
      ...(Array.isArray(data.outcomes) ? { outcomes: allowedFixtureRows(data.outcomes, eventId) } : {}),
    };
  }

  function filterFeatured(data) {
    return { ...data, markets: data.markets.filter(allowedMarket),
      pins: data.pins.filter(pin => pin.kind === 'event' ? hasEvent(pin.id) : pin.kind === 'market' && hasMarket(pin.id)) };
  }

  function filterStream(data) {
    const { onAir, markets: streamMarkets, errors } = data;
    return { ...data,
      onAir: { ...onAir, marketId: hasMarket(onAir?.marketId) ? onAir.marketId : null },
      ...(Array.isArray(streamMarkets) ? { markets: streamMarkets.filter(row => hasMarket(row.marketId)) } : {}),
      ...(Array.isArray(errors) ? { errors: errors.filter(row => hasMarket(row.marketId)) } : {}),
    };
  }

  return { version, hasMarket, hasEvent, list, filterEvent, filterFeatured, filterStream };
}

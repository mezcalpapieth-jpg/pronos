import { createHash } from 'node:crypto';
import { wormEsportsArtworkLeague } from '../../shared/worm-esports-artwork.js';
import { wormRegionalSubject } from '../../shared/worm-geography.js';
import { verifiedWormSettlement } from '../../shared/worm-settlement.js';
import { wormSoccerArtworkScope, wormSoccerFixtureNames, wormSoccerFixtureRole } from '../../shared/worm-soccer-artwork.js';
import { orderWormMarketsByContest, wormContractIsOpen } from './worm-contest.js';
import { wormCatalogParameters, wormSoccerFixtureOutcomePrice } from './worm-public.js';

const ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const VERSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const VIEWS = new Set(['markets', 'resolved_markets', 'weather_events', 'sports_events']);
const TYREEK_HILL_CHIEFS = 'GDdh5WP6uskYnqEFXFMR85MAvNM1oa5UZkgGxoWLWsM';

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

function recoverSportsScope(row) {
  if (row.category !== 'sports' || (row.sport && row.league)) return row;
  if (row.id === TYREEK_HILL_CHIEFS && (!row.sport || row.sport === 'football') && (!row.league || row.league === 'nfl')) {
    return { ...row, sport: 'football', league: 'nfl' };
  }
  // Worm omits sport and league on some compact rows but keeps its game or league artwork.
  const game = (!row.sport || row.sport === 'esports') && wormEsportsArtworkLeague(row);
  if (game) return { ...row, sport: 'esports', league: row.league ?? game };
  const soccer = (!row.sport || row.sport === 'soccer') && wormSoccerArtworkScope(row.eventLogo ?? row.logo);
  return soccer ? { ...row, sport: soccer.sport, league: row.league ?? soccer.league } : row;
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

function archiveEvents(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = ID.test(row.eventId ?? '') ? `event:${row.eventId}` : `market:${row.id}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return [...grouped.values()];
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
  const { version, markets: capturedMarkets, capturedAt = null } = snapshot ?? {};
  if (typeof version !== 'string' || !VERSION.test(version) || !Array.isArray(capturedMarkets)) {
    throw new TypeError('invalid_worm_tournament_catalog');
  }

  const markets = [];
  const marketById = new Map();
  const marketsByEventId = new Map();
  const searchById = new Map();
  const geoById = new Map();
  const tagsById = new Map();
  for (const captured of capturedMarkets) {
    if (typeof captured?.id !== 'string' || !ID.test(captured.id) || marketById.has(captured.id)) {
      throw new TypeError('invalid_worm_tournament_catalog_market');
    }
    const row = recoverSportsScope(captured);
    markets.push(row);
    marketById.set(row.id, row);
    if (ID.test(row.eventId ?? '')) {
      if (!marketsByEventId.has(row.eventId)) marketsByEventId.set(row.eventId, []);
      marketsByEventId.get(row.eventId).push(row);
    }
    searchById.set(row.id, marketSearch(row));
    geoById.set(row.id, new Set([...(row.catalogGeos ?? []), row.catalogGeo, wormRegionalSubject(row)].filter(Boolean)));
    tagsById.set(row.id, new Set([...(row.catalogTags ?? []), row.catalogTag].filter(Boolean)));
  }

  const hasMarket = id => marketById.has(id);
  const hasEvent = id => marketsByEventId.has(id);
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
    const scope = createHash('sha256').update(JSON.stringify([resolved ? 'resolved_events' : view, filters]))
      .digest('base64url').slice(0, 16);
    const prefix = `worm-freeze:${version}:${scope}:`;
    const { asOf, offset } = readPage(cursor, prefix, limit, observed);
    const terms = searchable(q).split(' ').filter(Boolean);
    const selected = markets.filter(row => {
      if (resolved ? row.state !== 'resolved' : !wormContractIsOpen(row, asOf)) return false;
      if ((category && row.category !== category) || (sport && row.sport !== sport) || (league && row.league !== league)
        || ((weather || sports) && !ID.test(row.eventId ?? ''))) return false;
      if (category === 'sports' && !sport && row.sport === 'esports') return false;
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
    const rows = resolved ? archiveEvents(selected) : grouped ? groupByEvent(selected) : selected;
    if (offset > rows.length) throw invalidQuery();
    const page = rows.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor = nextOffset < rows.length ? `${prefix}${asOf}:${nextOffset}` : null;
    // Keep offsets anchored to page one even when an eligible contract expires between requests.
    const stillOpen = row => wormContractIsOpen(row, observed);
    const pageMarkets = resolved ? page.flatMap(children => children.map(row =>
      marketsByEventId.get(row.eventId)?.length > 1 ? { ...row, archiveEvent: true } : row))
      : grouped ? page.flatMap(children => children.filter(stillOpen).slice(0, 2)) : page.filter(stillOpen);
    const matchedIds = new Set(pageMarkets.map(row => row.id));
    // A search can match a losing child. Include winners as context for that event card.
    const archiveWinners = resolved ? page.flatMap(([sample]) => (marketsByEventId.get(sample.eventId) ?? [])
      .filter(row => !matchedIds.has(row.id) && verifiedWormSettlement(row)?.outcome === 'yes')) : [];
    return { source: 'worm', readOnly: true, observedAt: capturedAt, markets: pageMarkets,
      nextCursor, hasMore: nextCursor !== null, pageSize: limit,
      ...(resolved ? { pageUnit: 'event' } : {}),
      ...(archiveWinners.length ? { archiveWinners } : {}),
      ...(view === 'markets' ? { filters: { category, q, ...(sport ? { sport } : {}), ...(league ? { league } : {}),
        ...(tag ? { tag } : {}), ...(group ? { group } : {}), ...(geo ? { geo } : {}) }, sort, detailRequired: true } : {}) };
  }

  function withCapturedSettlement(row) {
    if (row?.state !== 'resolved' || verifiedWormSettlement(row)) return row;
    const captured = marketById.get(row.id);
    const settled = verifiedWormSettlement(captured);
    if (!settled || (row.eventId && row.eventId !== captured.eventId)
      || captured.outcomes?.length !== 2 || row.outcomes?.length !== 2
      || !captured.outcomes.every(outcome => row.outcomes.some(side => side.is_yes === outcome.is_yes && side.text === outcome.text))) return row;
    const venues = row.venues ?? [];
    const evidence = settled.venues.filter(venue => !row.provider || row.provider === venue.venue);
    const names = new Set(evidence.map(venue => venue.venue));
    if (!evidence.length || (!row.provider && venues.some(venue => !names.has(venue?.venue)))) return row;
    const confirmed = [];
    for (const venue of evidence) {
      const matches = venues.filter(item => item?.venue === venue.venue);
      const [match] = matches;
      if (!venue.marketKey || matches.length > 1 || (match?.marketKey && match.marketKey !== venue.marketKey)
        || (match?.settlement?.state && match.settlement.state !== 'settled')
        || (match?.settlement?.outcome != null && match.settlement.outcome !== settled.outcome)) return row;
      confirmed.push({ ...venue, ...match, marketKey: venue.marketKey, settlement: venue.settlement });
    }
    return { ...row, venues: [...venues.filter(item => !names.has(item?.venue)), ...confirmed] };
  }

  function filterEvent(data) {
    if (!hasEvent(data?.eventId)) return null;
    const { eventId } = data;
    return { ...data,
      ...(Array.isArray(data.markets) ? { markets: data.markets.filter(row => marketById.get(row?.id)?.eventId === eventId)
        .map(withCapturedSettlement) } : {}),
      // The client expects either a complete three-way fixture or no fixture row.
      ...(Array.isArray(data.matchOutcomes) ? { matchOutcomes: allowedFixtureRows(data.matchOutcomes, eventId) } : {}),
      ...(Array.isArray(data.outcomes) ? { outcomes: allowedFixtureRows(data.outcomes, eventId) } : {}),
    };
  }

  function soccerCard(eventId) {
    const contracts = marketsByEventId.get(eventId);
    const fixture = contracts?.find(row => row.category === 'sports' && row.sport === 'soccer');
    if (!fixture) return null;
    const { eventTitle: title, league, eventLogo: logo } = fixture;
    const names = wormSoccerFixtureNames(title);
    if (names.length !== 2) return null;
    const observed = now();
    const byRole = new Map();
    for (const row of contracts) {
      if (row.category !== 'sports' || row.sport !== 'soccer' || row.eventTitle !== title) continue;
      const role = wormSoccerFixtureRole(names, row.title, row.outcomes);
      if (!role) continue;
      if (byRole.has(role) || !wormContractIsOpen(row, observed)) return null;
      byRole.set(role, { role, marketId: row.id, title: row.title,
        logo: row.logo !== logo ? row.logo ?? null : null, state: row.state,
        ...wormSoccerFixtureOutcomePrice(row.lastTradePrice) });
    }
    if (byRole.size !== 3) return null;
    return { source: 'worm', readOnly: true, eventId, title, league, logo, observedAt: capturedAt,
      priceSource: 'last_trade', outcomes: ['home', 'draw', 'away'].map(role => byRole.get(role)) };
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

  return { version, hasMarket, hasEvent, list, filterEvent, withCapturedSettlement, soccerCard, filterFeatured, filterStream };
}

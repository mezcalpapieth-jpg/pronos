import { checkoutError } from './mxn-checkout-quote.js';

export const WORM_ARCHIVE_FRESH_MS = 120_000;
const RETENTION_MS = 48 * 60 * 60 * 1000;
const UPSTREAM_PAGE_SIZE = 64;
const CURSOR_FORMAT = /^archive-v1\.([1-9]\d{0,6})$/;

function archivedOn(entry) {
  // Worm's scheduled date can be missing or later than when a result was observed.
  const scheduledEnd = entry.market.resolutionTimestamp * 1000;
  return scheduledEnd > 0 ? Math.min(scheduledEnd, entry.firstSeen) : entry.firstSeen;
}

export function createWormResolvedArchive({ readShared, loadMarkets, now }) {
  return async function readArchive({ limit, cursor, category, sport, league, geo, q, sort }) {
    const match = cursor && CURSOR_FORMAT.exec(cursor);
    if (cursor && !match) throw checkoutError('invalid_query');
    const offset = match ? Number(match[1]) : 0;
    const upstreamSort = sort === 'total_volume' ? sort : 'trending';
    const key = 'resolved-archive-v1:' + JSON.stringify([category, sport, league, geo, q, upstreamSort]);
    const snapshot = await readShared(key, async previous => {
      const currentTime = now();
      const recentEnd = q ? null : Math.floor(currentTime / 1000) + 1;
      const filters = { category, sport, league, geo, q, sort: upstreamSort, limit: UPSTREAM_PAGE_SIZE, tolerant: true };
      const first = await loadMarkets({ ...filters, recentEnd });
      // Follow one continuation per refresh. Resume it with the original date filter,
      // since the upstream cursor belongs to that exact search.
      const scan = previous?.scan ?? { cursor: first.nextCursor, recentEnd };
      const latest = new Map();
      for (const market of first.markets) latest.set(market.id, market);
      let nextScan = null;
      if (scan.cursor) {
        try {
          const second = await loadMarkets({ ...filters, ...scan });
          for (const market of second.markets) {
            if (!latest.has(market.id)) latest.set(market.id, market);
          }
          if (second.nextCursor && second.nextCursor !== scan.cursor) nextScan = { ...scan, cursor: second.nextCursor };
        } catch (error) {
          if (!latest.size && !previous?.entries.some(entry => entry.expiresAt > currentTime)) throw error;
          // The first page may still be useful if a continuation expires or hits the request budget.
        }
      }

      const retained = new Map((previous?.entries ?? [])
        .filter(entry => entry.expiresAt > currentTime)
        .map(entry => [entry.market.id, entry]));
      const observed = now();
      const entries = [];
      for (const market of latest.values()) {
        if (market.state !== 'resolved') continue;
        entries.push({ market, firstSeen: retained.get(market.id)?.firstSeen ?? observed,
          expiresAt: observed + RETENTION_MS });
        retained.delete(market.id);
      }
      return { entries: [...entries, ...retained.values()], scan: nextScan, observedAt: new Date(observed).toISOString() };
    }, { freshMs: WORM_ARCHIVE_FRESH_MS, retentionMs: RETENTION_MS + WORM_ARCHIVE_FRESH_MS });

    const currentTime = now();
    const available = snapshot.data.entries.filter(entry => entry.expiresAt > currentTime);
    if (sort === 'created' || sort === 'ending_soon' || !sort) {
      available.sort((a, b) => archivedOn(b) - archivedOn(a) || a.market.id.localeCompare(b.market.id));
    }
    const markets = available.slice(offset, offset + limit).map(entry => entry.market);
    const hasMore = offset + limit < available.length;
    return { ...snapshot, data: { source: 'worm', readOnly: true, markets, hasMore,
      nextCursor: hasMore ? `archive-v1.${offset + limit}` : null, pageSize: limit, observedAt: snapshot.data.observedAt } };
  };
}

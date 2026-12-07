import { getWormTournamentFeature } from '../../shared/worm-solana-demo.js';
import { loadWormFeaturedPins } from './worm-featured.js';
import { orderWormMarketsByContest, wormContractIsOpen } from './worm-contest.js';

const MAX_HYDRATED_PINS = 10;
const MAX_CONTRACTS_PER_EVENT = 8;
const MAX_SCHEDULE_LOOKUPS = 2;
const PIN_CACHE_POLICY = { freshMs: 180_000, retentionMs: 900_000 };

export async function getWormFeaturedFeed({ env, featuredPins = loadWormFeaturedPins, market, event, fetchImpl, readShared, now, catalog }) {
  const tournament = getWormTournamentFeature(env);
  let storedPins = [];
  try {
    storedPins = await featuredPins({ env });
  } catch (error) {
    if (!tournament) throw error;
  }
  const allPins = tournament
    ? [{ kind: 'event', id: tournament.eventId, updatedAt: null, linkToEvent: true },
      ...storedPins.filter(pin => pin.kind !== 'event' || pin.id !== tournament.eventId)]
    : storedPins;
  const pins = catalog ? allPins.filter(pin => pin.kind === 'event' ? catalog.hasEvent(pin.id) : catalog.hasMarket(pin.id)) : allPins;
  const rows = new Map();
  const hydrated = await Promise.allSettled(pins.slice(0, MAX_HYDRATED_PINS).map(async pin => {
    const load = async () => {
      if (pin.kind === 'market') {
        return { markets: [await market({ marketId: pin.id, fetchImpl, includeEventSchedule: false })] };
      }
      const parent = await event({ eventId: pin.id, fetchImpl });
      const active = parent.markets.filter(row => wormContractIsOpen(row, now()));
      const ranked = parent.matchOutcomes?.length ? active : orderWormMarketsByContest(active);
      const markets = ranked.slice(0, MAX_CONTRACTS_PER_EVENT);
      if (!pin.linkToEvent) return { markets };

      // The SOL event summary omits resolution dates. Verify the dates of the
      // two card samples independently so Trending can expire them normally.
      const scheduled = await Promise.all(markets.slice(0, MAX_SCHEDULE_LOOKUPS).map(async row => {
        if ([row.endAt, row.resolutionAt].some(value => Number.isFinite(Date.parse(value)))) return row;
        const detail = await market({ marketId: row.id, fetchImpl, includeEventSchedule: false }).catch(() => null);
        return detail?.id === row.id && detail.eventId === pin.id ? detail : row;
      }));
      return { markets: [...scheduled, ...markets.slice(MAX_SCHEDULE_LOOKUPS)] };
    };
    const cacheKey = `featured:v2:${catalog ? `${catalog.version}:` : ''}${pin.linkToEvent ? 'tournament-event' : pin.kind}:${pin.id}`;
    return readShared
      ? (await readShared(cacheKey, load, PIN_CACHE_POLICY)).data.markets
      : (await load()).markets;
  }));
  for (const result of hydrated) {
    if (result.status !== 'fulfilled') continue;
    for (const row of result.value) {
      if (wormContractIsOpen(row, now())) rows.set(row.id, row);
    }
  }
  return { source: 'worm', readOnly: true, pins, markets: [...rows.values()] };
}

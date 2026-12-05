import { loadWormFeaturedPins } from './worm-featured.js';
import { rankWormMarkets, wormYesReference, wormContractIsOpen } from '../../shared/worm-child-markets.js';

const MAX_HYDRATED_PINS = 10;
const MAX_CONTRACTS_PER_EVENT = 8;
const PIN_CACHE_POLICY = { freshMs: 180_000, retentionMs: 900_000 };

export async function getWormFeaturedFeed({ env, featuredPins = loadWormFeaturedPins, market, event, fetchImpl, readShared, now }) {
  const pins = await featuredPins({ env });
  const rows = new Map();
  const hydrated = await Promise.allSettled(pins.slice(0, MAX_HYDRATED_PINS).map(async pin => {
    const load = async () => {
      if (pin.kind === 'market') {
        return { markets: [await market({ marketId: pin.id, fetchImpl, includeEventSchedule: false })] };
      }
      const parent = await event({ eventId: pin.id, fetchImpl });
      const active = parent.markets.filter(row => wormContractIsOpen(row, now()));
      const ranked = parent.matchOutcomes?.length ? active : rankWormMarkets(active, row => wormYesReference(row.lastTradePrice));
      return { markets: ranked.slice(0, MAX_CONTRACTS_PER_EVENT) };
    };
    return readShared
      ? (await readShared(`featured:highest-yes:${pin.kind}:${pin.id}`, load, PIN_CACHE_POLICY)).data.markets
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

import { loadWormFeaturedPins } from './worm-featured.js';

const MAX_HYDRATED_PINS = 10;
const MAX_CONTRACTS_PER_EVENT = 8;
const PIN_CACHE_POLICY = { freshMs: 180_000, retentionMs: 900_000 };

function isOpen(market, now) {
  return market?.state === 'open' && [market.endAt, market.resolutionAt].every(value => {
    const time = Date.parse(value);
    return !Number.isFinite(time) || time > now;
  });
}

export async function getWormFeaturedFeed({ env, featuredPins = loadWormFeaturedPins, market, event, fetchImpl, readShared, now }) {
  const pins = await featuredPins({ env });
  const rows = new Map();
  const hydrated = await Promise.allSettled(pins.slice(0, MAX_HYDRATED_PINS).map(async pin => {
    const load = async () => {
      if (pin.kind === 'market') {
        return { markets: [await market({ marketId: pin.id, fetchImpl, includeEventSchedule: false })] };
      }
      const parent = await event({ eventId: pin.id, fetchImpl });
      return { markets: parent.markets.filter(row => isOpen(row, now())).slice(0, MAX_CONTRACTS_PER_EVENT) };
    };
    return readShared
      ? (await readShared(`featured:${pin.kind}:${pin.id}`, load, PIN_CACHE_POLICY)).data.markets
      : (await load()).markets;
  }));
  for (const result of hydrated) {
    if (result.status !== 'fulfilled') continue;
    for (const row of result.value) {
      if (isOpen(row, now())) rows.set(row.id, row);
    }
  }
  return { source: 'worm', readOnly: true, pins, markets: [...rows.values()] };
}

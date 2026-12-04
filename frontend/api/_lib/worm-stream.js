const ROTATION_INTERVAL_MS = 60_000;
const MAX_STREAM_MARKETS = 20;
const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;

// A server-owned playlist keeps the preview bounded. Labels are editorial copy for the ticker.
const PILOT_MARKETS = [
  { marketId: '6QbvMDr1pRt9T6JQCfYNTNrcP5o3znnEFx3Fw56ciYAt',
    label: 'Extensión del T-MEC', category: 'finance', order: 0 },
  { marketId: 'EQnZEuytHmwnhDKFtWVf7wo8vcmduTjABuPMKCzisuvy',
    label: 'Banxico sin cambio', category: 'finance', order: 1 },
  { marketId: 'Emxvju7iUzoesUcjX5dpGeFKYLWDvA5yjheQ2KcJzUaB',
    label: 'Real Madrid gana Champions', category: 'sports', order: 2 },
  { marketId: '21dskM9zWnbr74DmTGthZ37XizFeLHthWKhk2ZVBCwNc',
    label: 'Bitcoin $100k antes de 2028', category: 'crypto', order: 3 },
];

function streamPlaylist(markets) {
  if (!Array.isArray(markets) || markets.length === 0 || markets.length > MAX_STREAM_MARKETS) {
    throw new TypeError('invalid_worm_stream_playlist');
  }
  const ids = new Set();
  const orders = new Set();
  return markets.map(entry => {
    const { marketId, label, category, order } = entry ?? {};
    if (typeof marketId !== 'string' || !MARKET_ID.test(marketId) || ids.has(marketId)
      || typeof label !== 'string' || label !== label.trim() || !label || label.length > 64
      || label.split(/\s+/).length > 5
      || typeof category !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(category)
      || !Number.isSafeInteger(order) || order < 0 || orders.has(order)) {
      throw new TypeError('invalid_worm_stream_playlist');
    }
    ids.add(marketId);
    orders.add(order);
    return { marketId, label, category, order };
  }).sort((a, b) => a.order - b.order);
}

export function createWormStreamService({ snapshot, now = Date.now, markets = PILOT_MARKETS } = {}) {
  if (typeof snapshot !== 'function') throw new TypeError('invalid_worm_stream_snapshot');
  const playlist = streamPlaylist(markets);
  let pending;

  async function readSnapshots() {
    const snapshots = await Promise.allSettled(playlist.map(async ({ marketId }) => {
      const result = await snapshot({ marketId });
      if (result?.marketId !== marketId) throw new Error('invalid_worm_stream_snapshot');
      return result;
    }));
    const markets = [];
    const errors = [];
    snapshots.forEach((result, index) => {
      const market = playlist[index];
      if (result.status === 'fulfilled') {
        markets.push({ ...market, snapshot: result.value });
      } else {
        errors.push({ marketId: market.marketId, error: 'snapshot_unavailable' });
      }
    });
    return { markets, errors, observedAt: new Date(now()).toISOString() };
  }

  function onAir() {
    const cursor = Math.floor(now() / ROTATION_INTERVAL_MS) % playlist.length;
    return { marketId: playlist[cursor].marketId, scene: 'stream', alertsEnabled: false };
  }

  return async function readWormStream({ only } = {}) {
    if (only === 'onair') return { onAir: onAir() };
    if (only !== undefined) throw new TypeError('invalid_worm_stream_view');

    // Warm concurrent misses share one refresh. The preview handler owns the CDN TTL.
    pending ??= readSnapshots().finally(() => { pending = undefined; });
    const data = await pending;
    return { source: 'worm', readOnly: true, ...data, onAir: onAir() };
  };
}

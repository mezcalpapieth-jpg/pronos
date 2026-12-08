import { WORM_HISTORY_RANGES } from '../../../../shared/worm-history.js';
import { wormClient } from './useWormCatalog.js';

const RETRYABLE = new Set(['worm_rate_limited', 'worm_read_pending', 'worm_store_unavailable']);

export async function loadWormHistory(id, range, signal, client = wormClient) {
  const load = () => client.history(id, { range, includeWindow: true, signal });
  try {
    return await load();
  } catch (error) {
    const delay = Math.max(1000, error.retryAfterMs ?? 3000);
    if (!RETRYABLE.has(error.code) || delay > 60_000 || signal.aborted) throw error;
    await new Promise((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
    return load();
  }
}

export function wormCandleCloses(history, outcome, range) {
  const series = history?.series.find(line => line.key === outcome);
  if (!series) return [];
  const { intervalSeconds } = WORM_HISTORY_RANGES[range];
  return series.data.map(point => ({ ...point, t: point.t + intervalSeconds }))
    .filter(point => point.t <= history.endTime);
}

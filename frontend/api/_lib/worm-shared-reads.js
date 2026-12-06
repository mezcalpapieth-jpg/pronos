import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const WORM_ORIGIN = 'https://api.worm.wtf';
const LEASE_MS = 15_000;
const PENDING_DELAYS_MS = [80, 160, 320, 500, 700];
const COOLDOWN_DEFAULT_MS = 60_000;
const COOLDOWN_MAX_MS = 86_400_000;
const STORE_RETRY_MS = 5_000;

function wormReadError(code, retryAfterMs = STORE_RETRY_MS) {
  return Object.assign(new Error(code), { code, retryAfterMs });
}

export function wormSharedStoreUnavailable() {
  return wormReadError('worm_store_unavailable');
}

export function wormSharedReadStoreKey(key) {
  return createHash('sha256').update(key).digest('hex');
}

function retryDelay(value, now) {
  if (value && /^\d+$/.test(value)) {
    const milliseconds = Number(value) * 1000;
    if (Number.isSafeInteger(milliseconds)) return Math.max(1000, milliseconds);
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(1000, date - now()) : COOLDOWN_DEFAULT_MS;
}

export function createWormBudgetFetch({ store, fetchImpl, now }) {
  let cooldownUntil = 0;

  return lane => async (target, options) => {
    if (new URL(target).origin !== WORM_ORIGIN) return fetchImpl(target, options);
    options?.signal?.throwIfAborted();
    const remaining = cooldownUntil - now();
    if (remaining > 0) throw wormReadError('worm_rate_limited', remaining);

    let reservation;
    try {
      reservation = await store.reserve(lane);
    } catch {
      throw wormSharedStoreUnavailable();
    }
    if (!reservation.ok) throw wormReadError('worm_rate_limited', reservation.retryAfterMs);

    options?.signal?.throwIfAborted();
    const response = await fetchImpl(target, options);
    if (response.status !== 429) return response;
    const delay = Math.min(retryDelay(response.headers.get('retry-after'), now), COOLDOWN_MAX_MS);
    await response.body?.cancel().catch(() => {});
    cooldownUntil = Math.max(cooldownUntil, now() + delay);
    try {
      await store.cooldown(delay);
    } catch {
      // This instance still honors the pause if persisting it fails.
    }
    throw wormReadError('worm_rate_limited', delay);
  };
}

export function createWormSharedReads({ store, now }) {
  const pending = new Map();

  async function storeCall(method, ...args) {
    try {
      return await store[method](...args);
    } catch {
      throw wormSharedStoreUnavailable();
    }
  }

  async function loadShared(key, load, { freshMs, retentionMs = freshMs }) {
    const reusable = record => record?.freshUntil > now();
    let previous = await storeCall('read', key);
    if (reusable(previous)) return previous;

    const owner = randomUUID();
    let locked = await storeCall('acquire', key, owner, LEASE_MS);
    for (const delay of PENDING_DELAYS_MS) {
      if (locked) break;
      if (previous?.staleUntil > now()) return { ...previous, stale: true };
      await wait(delay);
      previous = await storeCall('read', key);
      if (reusable(previous)) return previous;
      locked = await storeCall('acquire', key, owner, LEASE_MS);
    }
    if (!locked) throw wormReadError('worm_read_pending', 1000);

    let released = false;
    try {
      // Another instance may have finished between the first read and acquisition.
      previous = await storeCall('read', key) ?? previous;
      if (reusable(previous)) return previous;
      const data = await load(previous?.staleUntil > now() ? previous.data : null);
      const fetchedAt = now();
      const record = { data, freshUntil: fetchedAt + freshMs, staleUntil: fetchedAt + retentionMs };
      released = await storeCall('publish', key, owner, record, retentionMs).catch(() => false);
      return record;
    } catch (error) {
      if (previous?.staleUntil > now()) {
        return { ...previous, stale: true, retryAfterMs: error.retryAfterMs };
      }
      throw error;
    } finally {
      if (!released) {
        // The lease expires independently and only its owner can release it.
        await storeCall('release', key, owner).catch(() => {});
      }
    }
  }

  return (key, load, policy) => {
    const cacheKey = wormSharedReadStoreKey(key);
    if (!pending.has(cacheKey)) {
      const result = loadShared(cacheKey, load, policy).finally(() => pending.delete(cacheKey));
      pending.set(cacheKey, result);
    }
    return pending.get(cacheKey);
  };
}

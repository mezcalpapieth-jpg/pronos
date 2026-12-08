import { createHash, randomUUID } from 'node:crypto';

const WINDOW_MS = 60_000;
// Worm allows 120 public reads per minute per IP; keep the two lanes together under that.
const LIMITS = { cards: 60, pages: 45 };
const TIMEOUT_MS = 1_500;
const MAX_TTL_MS = 86_400_000;

const RESERVE = `
local cooldown = redis.call('PTTL', KEYS[2])
if cooldown >= 0 then return {0, math.max(1, cooldown)} end

local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, math.max(1, tonumber(oldest[2]) + window - now)}
end

redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return {1, 0}
`;

const COOLDOWN = `
local timeout = tonumber(ARGV[1])
local current = redis.call('PTTL', KEYS[1])
if timeout > current then
  redis.call('SET', KEYS[1], '1', 'PX', timeout)
end
return 1
`;

const PUBLISH = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3])
redis.call('DEL', KEYS[1])
return 1
`;

const RELEASE = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])
`;

function unavailable() {
  return new Error('worm_store_unavailable');
}

function ttl(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TTL_MS) {
    throw new TypeError('invalid_worm_store_ttl');
  }
  return value;
}

function cacheKeys(prefix, key) {
  if (typeof key !== 'string' || !key || key.length > 4_096) {
    throw new TypeError('invalid_worm_store_key');
  }
  const digest = createHash('sha256').update(key).digest('hex');
  return [`${prefix}:lease:${digest}`, `${prefix}:cache:${digest}`];
}

function leaseOwner(owner) {
  if (typeof owner !== 'string' || !owner || owner.length > 128) {
    throw new TypeError('invalid_worm_store_owner');
  }
  return owner;
}

export function createWormSharedStore({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const namespace = env.WORM_REDIS_NAMESPACE?.trim() || 'pronos-worm';
  if (env.VERCEL_GIT_COMMIT_REF === 'worm-tournament' && namespace !== 'pronos-worm-tournament') {
    throw unavailable();
  }
  // The Marketplace connection is shared with Worm. Only the tournament's explicit namespace may use it.
  const marketplaceUrl = env.KV_REST_API_URL?.trim();
  const marketplaceToken = env.KV_REST_API_TOKEN?.trim();
  const tournamentMarketplace = namespace === 'pronos-worm-tournament' && (marketplaceUrl || marketplaceToken);
  const rawUrl = tournamentMarketplace ? marketplaceUrl : env.WORM_REDIS_REST_URL?.trim();
  const token = tournamentMarketplace ? marketplaceToken : env.WORM_REDIS_REST_TOKEN?.trim();
  if (!rawUrl && !token) return null;

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw unavailable();
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.upstash.io') || url.port
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || !token || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || token.length > 4_096
      || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(namespace) || typeof fetchImpl !== 'function') {
    throw unavailable();
  }

  // Scope all keys to one stable deployment-independent namespace and Redis hash slot.
  const prefix = `worm:{${namespace}}`;
  const cooldownKey = `${prefix}:cooldown`;

  async function command(args) {
    try {
      const response = await fetchImpl(url.href, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw unavailable();
      const data = await response.json();
      if (!data || !Object.hasOwn(data, 'result') || data.error != null) throw unavailable();
      return data.result;
    } catch {
      // Avoid exposing Redis credentials or raw provider errors to callers.
      throw unavailable();
    }
  }

  function run(script, keys, args = []) {
    return command(['EVAL', script, keys.length, ...keys, ...args]);
  }

  return {
    async reserve(lane) {
      if (!Object.hasOwn(LIMITS, lane)) throw new TypeError('invalid_worm_store_lane');
      const result = await run(RESERVE, [`${prefix}:window:${lane}`, cooldownKey],
        [WINDOW_MS, LIMITS[lane], randomUUID()]);
      if (Array.isArray(result) && result.length === 2) {
        const [allowed, retryAfterMs] = result;
        if (allowed === 1 && retryAfterMs === 0) return { ok: true };
        if (allowed === 0 && Number.isSafeInteger(retryAfterMs) && retryAfterMs > 0) {
          return { ok: false, retryAfterMs };
        }
      }
      throw unavailable();
    },

    async cooldown(retryMs) {
      if (await run(COOLDOWN, [cooldownKey], [ttl(retryMs)]) !== 1) throw unavailable();
    },

    async read(key) {
      const [, cacheKey] = cacheKeys(prefix, key);
      // Route this read through the primary so a just-published value is visible across instances.
      const result = await run("return redis.call('GET', KEYS[1])", [cacheKey]);
      if (result === null) return null;
      if (typeof result !== 'string') throw unavailable();
      try {
        return JSON.parse(result);
      } catch {
        throw unavailable();
      }
    },

    async acquire(key, owner, ttlMs) {
      const [leaseKey] = cacheKeys(prefix, key);
      const result = await command(['SET', leaseKey, leaseOwner(owner), 'NX', 'PX', ttl(ttlMs)]);
      if (result === 'OK') return true;
      if (result === null) return false;
      throw unavailable();
    },

    async publish(key, owner, value, ttlMs) {
      const keys = cacheKeys(prefix, key);
      const encoded = JSON.stringify(value);
      if (typeof encoded !== 'string') throw new TypeError('invalid_worm_store_value');
      const result = await run(PUBLISH, keys, [leaseOwner(owner), encoded, ttl(ttlMs)]);
      if (result === 0 || result === 1) return result === 1;
      throw unavailable();
    },

    async release(key, owner) {
      const [leaseKey] = cacheKeys(prefix, key);
      const result = await run(RELEASE, [leaseKey], [leaseOwner(owner)]);
      if (result === 0 || result === 1) return result === 1;
      throw unavailable();
    },
  };
}

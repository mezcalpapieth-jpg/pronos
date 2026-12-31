import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { getWormStorefrontDatabaseUrl } from './worm-storefront-mode.js';

const MAX_TTL_MS = 86_400_000;
const MAX_CACHE_TTL_MS = 4 * MAX_TTL_MS;
const WINDOW_MS = 60_000;
const LIMITS = { cards: 60, pages: 20 };
const BUDGET_KEY = 'public-api';
const NOW_MS = 'floor(extract(epoch from statement_timestamp()) * 1000)::bigint';

function ttl(value, max = MAX_TTL_MS) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new TypeError('invalid_worm_store_ttl');
  }
  return value;
}

export function createWormNeonStore({ env = process.env, sqlFor = neon } = {}) {
  const connectionString = getWormStorefrontDatabaseUrl(env);
  if (!connectionString) return null;

  const sql = sqlFor(connectionString);
  const query = (statement, params, timeoutMs = 5_000) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(timeoutMs) },
  });

  function pruneExpired() {
    return query(`
      WITH expired_leases AS (
        SELECT cache_key FROM public.worm_storefront_leases
        WHERE expires_at <= statement_timestamp() LIMIT 2000 FOR UPDATE SKIP LOCKED
      ), removed_leases AS (
        DELETE FROM public.worm_storefront_leases
        USING expired_leases WHERE worm_storefront_leases.cache_key = expired_leases.cache_key
      ), expired_cache AS (
        SELECT cache_key FROM public.worm_storefront_cache
        WHERE expires_at <= statement_timestamp() LIMIT 2000 FOR UPDATE SKIP LOCKED
      )
      DELETE FROM public.worm_storefront_cache
      USING expired_cache WHERE worm_storefront_cache.cache_key = expired_cache.cache_key
    `, [], 1_000);
  }

  return {
    async reserve(lane) {
      if (!Object.hasOwn(LIMITS, lane)) throw new TypeError('invalid_worm_store_lane');
      // The conflict update serializes reservations across instances, including concurrent cold starts.
      const [reservation] = await query(`
        INSERT INTO public.worm_storefront_budget AS budget (budget_key, cards, pages, prune_after, prune_claim)
        VALUES ($1,
          CASE WHEN $2 = 'cards' THEN ARRAY[${NOW_MS}] ELSE '{}'::bigint[] END,
          CASE WHEN $2 = 'pages' THEN ARRAY[${NOW_MS}] ELSE '{}'::bigint[] END,
          statement_timestamp() + interval '15 minutes', $5)
        ON CONFLICT (budget_key) DO UPDATE SET
          cards = ARRAY(SELECT stamp FROM unnest(budget.cards) AS stamp WHERE stamp > ${NOW_MS} - $3::bigint) || EXCLUDED.cards,
          pages = ARRAY(SELECT stamp FROM unnest(budget.pages) AS stamp WHERE stamp > ${NOW_MS} - $3::bigint) || EXCLUDED.pages,
          prune_after = CASE WHEN budget.prune_after <= statement_timestamp() THEN EXCLUDED.prune_after ELSE budget.prune_after END,
          prune_claim = CASE WHEN budget.prune_after <= statement_timestamp() THEN EXCLUDED.prune_claim ELSE budget.prune_claim END
        WHERE budget.cooldown_until_ms <= ${NOW_MS}
          AND (SELECT count(*)
               FROM unnest(CASE WHEN $2 = 'cards' THEN budget.cards ELSE budget.pages END) AS stamp
               WHERE stamp > ${NOW_MS} - $3::bigint) < $4::integer
        RETURNING prune_claim = $5 AS prune_due
      `, [BUDGET_KEY, lane, WINDOW_MS, LIMITS[lane], randomUUID()]);
      if (reservation) {
        if (reservation.prune_due) await pruneExpired().catch(() => {});
        return { ok: true };
      }

      const [rejection] = await query(`
        SELECT greatest(1, budget.cooldown_until_ms - ${NOW_MS},
          (SELECT min(stamp) + $3::bigint - ${NOW_MS}
           FROM unnest(CASE WHEN $2 = 'cards' THEN budget.cards ELSE budget.pages END) AS stamp
           WHERE stamp > ${NOW_MS} - $3::bigint)) AS retry_after_ms
        FROM public.worm_storefront_budget AS budget WHERE budget_key = $1
      `, [BUDGET_KEY, lane, WINDOW_MS]);
      return { ok: false, retryAfterMs: Number(rejection?.retry_after_ms ?? WINDOW_MS) };
    },

    async cooldown(retryMs) {
      await query(`
        INSERT INTO public.worm_storefront_budget AS budget (budget_key, cooldown_until_ms)
        VALUES ($1, ${NOW_MS} + $2::bigint)
        ON CONFLICT (budget_key) DO UPDATE SET cooldown_until_ms = greatest(budget.cooldown_until_ms, EXCLUDED.cooldown_until_ms)
      `, [BUDGET_KEY, ttl(retryMs)]);
    },

    async read(key) {
      const [record] = await query(`
        SELECT payload FROM public.worm_storefront_cache WHERE cache_key = $1 AND expires_at > statement_timestamp()
      `, [key]);
      return record?.payload ?? null;
    },

    async acquire(key, owner, ttlMs) {
      const [lease] = await query(`
        INSERT INTO public.worm_storefront_leases AS lease (cache_key, owner, expires_at)
        VALUES ($1, $2, statement_timestamp() + $3::integer * interval '1 millisecond')
        ON CONFLICT (cache_key) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
        WHERE lease.expires_at <= statement_timestamp()
        RETURNING true AS acquired
      `, [key, owner, ttl(ttlMs)]);
      return Boolean(lease);
    },

    async publish(key, owner, value, ttlMs) {
      const [record] = await query(`
        WITH owned_lease AS (
          DELETE FROM public.worm_storefront_leases
          WHERE cache_key = $1 AND owner = $2 AND expires_at > statement_timestamp()
          RETURNING cache_key
        )
        INSERT INTO public.worm_storefront_cache (cache_key, payload, expires_at)
        SELECT cache_key, $3::jsonb, statement_timestamp() + $4::integer * interval '1 millisecond' FROM owned_lease
        ON CONFLICT (cache_key) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at
        RETURNING true AS published
      `, [key, owner, JSON.stringify(value), ttl(ttlMs, MAX_CACHE_TTL_MS)]);
      return Boolean(record);
    },

    async release(key, owner) {
      const [lease] = await query(`
        DELETE FROM public.worm_storefront_leases WHERE cache_key = $1 AND owner = $2 RETURNING true AS released
      `, [key, owner]);
      return Boolean(lease);
    },
  };
}

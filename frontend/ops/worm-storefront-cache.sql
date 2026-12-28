BEGIN;

CREATE TABLE IF NOT EXISTS public.worm_storefront_cache (
  cache_key text PRIMARY KEY,
  payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS worm_storefront_cache_expiration
  ON public.worm_storefront_cache (expires_at);

CREATE TABLE IF NOT EXISTS public.worm_storefront_leases (
  cache_key text PRIMARY KEY,
  owner text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS worm_storefront_lease_expiration
  ON public.worm_storefront_leases (expires_at);

CREATE TABLE IF NOT EXISTS public.worm_storefront_budget (
  budget_key text PRIMARY KEY,
  cards bigint[] NOT NULL DEFAULT '{}',
  pages bigint[] NOT NULL DEFAULT '{}',
  cooldown_until_ms bigint NOT NULL DEFAULT 0,
  prune_after timestamptz NOT NULL DEFAULT '-infinity',
  prune_claim text
);

COMMIT;

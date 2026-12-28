CREATE TABLE IF NOT EXISTS public.worm_storefront_waitlist (
  email text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS public.worm_storefront_waitlist_session (
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS worm_storefront_waitlist_session_expiry
  ON public.worm_storefront_waitlist_session (expires_at);

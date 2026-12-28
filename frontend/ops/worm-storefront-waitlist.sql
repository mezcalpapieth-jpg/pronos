CREATE TABLE IF NOT EXISTS public.worm_storefront_waitlist (
  email text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE public.worm_storefront_waitlist
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'es',
  ADD COLUMN IF NOT EXISTS email_sent boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.worm_storefront_waitlist_session (
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS worm_storefront_waitlist_session_expiry
  ON public.worm_storefront_waitlist_session (expires_at);

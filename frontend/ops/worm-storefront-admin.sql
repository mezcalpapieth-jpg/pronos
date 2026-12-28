CREATE TABLE IF NOT EXISTS public.worm_storefront_admin_staff (
  email text PRIMARY KEY CHECK (email = lower(email)),
  turnkey_sub_org_id uuid NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.worm_storefront_admin_challenge (
  email text PRIMARY KEY REFERENCES public.worm_storefront_admin_staff (email) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  otp_id text,
  requested_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  consumed boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.worm_storefront_admin_session (
  token_hash text PRIMARY KEY,
  email text NOT NULL REFERENCES public.worm_storefront_admin_staff (email) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS worm_storefront_admin_session_expiry
  ON public.worm_storefront_admin_session (expires_at);

CREATE TABLE IF NOT EXISTS public.worm_storefront_pins (
  market_id text PRIMARY KEY,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

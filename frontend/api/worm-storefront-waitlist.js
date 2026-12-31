import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { sendWormStorefrontWelcomeEmail } from './_lib/worm-storefront-email.js';
import { getWormStorefrontDatabaseUrl, getWormStorefrontMode } from './_lib/worm-storefront-mode.js';

const COOKIE = 'pronos_storefront_waitlist';
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const SOURCE = /^[a-z0-9_.-]{1,64}$/;
const COOKIE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function sessionToken(header) {
  for (const part of (header ?? '').split(';')) {
    const cookie = part.trim();
    if (!cookie.startsWith(`${COOKIE}=`)) continue;
    const value = cookie.slice(COOKIE.length + 1);
    if (COOKIE_TOKEN.test(value)) return value;
  }
  return null;
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function parseSignup(body) {
  try {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (email.length > 254 || !EMAIL.test(email)) return null;
    const source = typeof data.source === 'string' ? data.source.trim().toLowerCase() : '';
    const language = data.language ?? data.lang;
    return { email, source: SOURCE.test(source) ? source : 'direct', language: language === 'en' ? 'en' : 'es' };
  } catch {
    return null;
  }
}

export function createWormStorefrontWaitlist({
  env = process.env, sqlFor = neon, sendWelcomeEmail = sendWormStorefrontWelcomeEmail,
} = {}) {
  const mode = getWormStorefrontMode(env);
  const connectionString = mode && getWormStorefrontDatabaseUrl(env);
  const sql = connectionString && sqlFor(connectionString);
  const query = (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(5_000) },
  });
  const previewMailEnabled = mode === 'preview' && env.VERCEL_ENV === 'preview'
    && env.WORM_STOREFRONT_PREVIEW_EMAIL_ENABLED === 'true';
  const productionMailEnabled = mode === 'production' && env.WORM_STOREFRONT_PRODUCTION_EMAIL_ENABLED === 'true';
  const useProjectResend = productionMailEnabled
    || (previewMailEnabled && env.WORM_STOREFRONT_PREVIEW_USE_PROJECT_RESEND === 'true');
  const resendKey = env.WORM_STOREFRONT_RESEND_API_KEY?.trim()
    || (useProjectResend ? env.RESEND_API_KEY?.trim() : null);
  const previewRecipient = previewMailEnabled
    ? env.WORM_STOREFRONT_PREVIEW_EMAIL_TO?.trim().toLowerCase() : null;

  async function sendWelcome({ email, language }) {
    try {
      const accepted = await sendWelcomeEmail(email, language, { key: resendKey });
      if (!accepted) {
        console.error('[storefront-waitlist] welcome email was not accepted');
        return;
      }
      await query('UPDATE public.worm_storefront_waitlist SET email_sent = true WHERE email = $1', [email]);
    } catch {
      console.error('[storefront-waitlist] welcome email or tracking failed');
    }
  }

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!mode) return res.status(404).json({ error: 'not_found' });
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    if (!isSameOrigin(req)) return res.status(403).json({ error: 'invalid_origin' });
    if (!sql) return res.status(503).json({ error: 'waitlist_unavailable' });

    try {
      if (req.method === 'GET') {
        const token = sessionToken(req.headers.cookie);
        if (!token) return res.status(200).json({ joined: false });
        const [session] = await query(`
          SELECT 1 FROM public.worm_storefront_waitlist_session
          WHERE token_hash = $1 AND expires_at > statement_timestamp()
        `, [tokenHash(token)]);
        return res.status(200).json({ joined: Boolean(session) });
      }

      const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
      if (contentType !== 'application/json') return res.status(415).json({ error: 'invalid_content_type' });
      const signup = parseSignup(req.body);
      if (!signup) return res.status(400).json({ error: 'invalid_email' });
      const limited = rateLimit(req, res, {
        key: `storefront-waitlist:${clientIp(req)}`, limit: 120, windowMs: 60_000,
      });
      if (limited) return;

      const token = randomBytes(32).toString('base64url');
      const [saved] = await query(`
        WITH signup AS (
          INSERT INTO public.worm_storefront_waitlist (email, source, language)
          VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING email
        ), expired AS (
          SELECT token_hash FROM public.worm_storefront_waitlist_session
          WHERE expires_at <= statement_timestamp() LIMIT 50 FOR UPDATE SKIP LOCKED
        ), prune AS (
          DELETE FROM public.worm_storefront_waitlist_session AS session
          USING expired WHERE session.token_hash = expired.token_hash
        )
        INSERT INTO public.worm_storefront_waitlist_session (token_hash, expires_at)
        VALUES ($4, statement_timestamp() + $5::integer * interval '1 second')
        RETURNING EXISTS(SELECT 1 FROM signup) AS is_new
      `, [signup.email, signup.source, signup.language, tokenHash(token), SESSION_SECONDS]);
      // Reusing the form creates a new guest session. Welcome mail belongs to the first signup only.
      if (saved?.is_new && resendKey && (productionMailEnabled || signup.email === previewRecipient)) await sendWelcome(signup);
      const secure = env.VERCEL === '1' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure}`);
      return res.status(200).json({ ok: true });
    } catch (error) {
      console.error('[storefront-waitlist] database operation failed', { code: error.code });
      return res.status(503).json({ error: 'waitlist_unavailable' });
    }
  };
}

export default createWormStorefrontWaitlist();

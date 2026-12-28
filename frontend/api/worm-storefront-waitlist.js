import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { getWormStorefrontDatabaseUrl, isWormStorefrontPreview } from './_lib/worm-storefront-mode.js';

const COOKIE = 'pronos_storefront_waitlist';
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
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

function parseEmail(body) {
  try {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
    return email.length <= 254 && EMAIL.test(email) ? email : null;
  } catch {
    return null;
  }
}

export function createWormStorefrontWaitlist({ env = process.env, sqlFor = neon } = {}) {
  const connectionString = isWormStorefrontPreview(env) && getWormStorefrontDatabaseUrl(env);
  const sql = connectionString && sqlFor(connectionString);
  const query = (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(5_000) },
  });

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!isWormStorefrontPreview(env)) return res.status(404).json({ error: 'not_found' });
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
      const email = parseEmail(req.body);
      if (!email) return res.status(400).json({ error: 'invalid_email' });
      const limited = rateLimit(req, res, {
        key: `storefront-waitlist:${clientIp(req)}`, limit: 120, windowMs: 60_000,
      });
      if (limited) return;

      const token = randomBytes(32).toString('base64url');
      await query(`
        WITH signup AS (
          INSERT INTO public.worm_storefront_waitlist (email) VALUES ($1) ON CONFLICT DO NOTHING
        ), expired AS (
          SELECT token_hash FROM public.worm_storefront_waitlist_session
          WHERE expires_at <= statement_timestamp() LIMIT 50 FOR UPDATE SKIP LOCKED
        ), prune AS (
          DELETE FROM public.worm_storefront_waitlist_session AS session
          USING expired WHERE session.token_hash = expired.token_hash
        )
        INSERT INTO public.worm_storefront_waitlist_session (token_hash, expires_at)
        VALUES ($2, statement_timestamp() + $3::integer * interval '1 second')
      `, [email, tokenHash(token), SESSION_SECONDS]);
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

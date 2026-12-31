import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readCookie, safeEqual } from './_lib/mvp-access-gate.js';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { changeWormAdminFeature, createWormAdminCatalogRead, listWormAdminMarkets, sendWormAdminFailure } from './_lib/worm-admin.js';
import { wormContractIsOpen } from './_lib/worm-contest.js';
import { createWormNeonStore } from './_lib/worm-neon-store.js';
import { getWormMarket } from './_lib/worm-public.js';
import { createWormBudgetFetch } from './_lib/worm-shared-reads.js';
import { listWormStorefrontPins, setWormStorefrontPin, wormStorefrontQuery } from './_lib/worm-storefront-admin-data.js';
import { getWormStorefrontMode } from './_lib/worm-storefront-mode.js';
import { createWormStorefrontTurnkey } from './_lib/worm-storefront-turnkey.js';

const COOKIE = 'pronos_storefront_staff';
const PASSWORD_COOKIE = 'pronos_storefront_staff_access';
const SESSION_SECONDS = 8 * 60 * 60;
const MIN_PASSWORD_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 256;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WAITLIST_PAGE_SIZE = 50;

function hash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function sessionHash(headers) {
  const token = readCookie(headers, COOKIE);
  return token && TOKEN.test(token) ? hash(token) : null;
}

function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return null;
  }
  try {
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return null;
  }
}

function sameOrigin(req, hosted) {
  const origin = req.headers.origin;
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite === 'cross-site') return false;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.host === req.headers.host && (!hosted || url.protocol === 'https:');
  } catch {
    return false;
  }
}

export function createWormStorefrontAdmin({
  env = process.env,
  sqlFor,
  auth: suppliedAuth,
  fetchImpl = globalThis.fetch,
  market = getWormMarket,
  now = Date.now,
} = {}) {
  const mode = getWormStorefrontMode(env);
  const query = mode && wormStorefrontQuery(env, sqlFor);
  const store = query && createWormNeonStore({ env, sqlFor });
  const readCatalog = store && createWormAdminCatalogRead({ env, fetchImpl, now, store });
  const budgetFetch = store && createWormBudgetFetch({ store, fetchImpl, now });
  const password = env.WORM_STOREFRONT_ADMIN_PASSWORD;
  const passwordHash = password && password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH
    ? hash(password) : null;
  let auth = suppliedAuth;
  const cookie = (name, value, maxAge) => `${name}=${value}; Path=/api/worm-storefront-admin; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${env.VERCEL === '1' ? '; Secure' : ''}`;

  function signPasswordExpiry(expiry) {
    return createHmac('sha256', password).update(`${PASSWORD_COOKIE}:${expiry}`).digest('base64url');
  }

  function passwordAccepted(req) {
    const token = readCookie(req.headers, PASSWORD_COOKIE);
    const match = /^(\d{10,12})\.([A-Za-z0-9_-]{43})$/.exec(token ?? '');
    return Boolean(match && Number(match[1]) > Math.floor(now() / 1000)
      && safeEqual(match[2], signPasswordExpiry(match[1])));
  }

  function unlock(req, res, body) {
    if (rateLimit(req, res, { key: `storefront-staff-password:${clientIp(req)}`, limit: 6, windowMs: 60_000 })) return;
    if (typeof body.password !== 'string' || body.password.length > MAX_PASSWORD_LENGTH
      || !safeEqual(hash(body.password), passwordHash)) {
      return res.status(401).json({ error: 'invalid_admin_password' });
    }
    const expiry = Math.floor(now() / 1000) + SESSION_SECONDS;
    res.setHeader('Set-Cookie', cookie(PASSWORD_COOKIE, `${expiry}.${signPasswordExpiry(expiry)}`, SESSION_SECONDS));
    return res.status(200).json({ ok: true });
  }

  async function start(req, res, body) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: 'invalid_email' });
    if (rateLimit(req, res, { key: `storefront-staff-start:${clientIp(req)}`, limit: 12, windowMs: 60_000 })) return;
    const [eligible] = await query('SELECT email FROM public.worm_storefront_admin_staff WHERE email = $1 AND enabled', [email]);
    if (!eligible) return res.status(403).json({ error: 'admin_not_allowed' });
    if (!auth) return res.status(503).json({ error: 'admin_auth_unavailable' });
    const challenge = randomBytes(32).toString('base64url');
    const challengeHash = hash(challenge);
    const [staff] = await query(`
      WITH reserved AS (
        INSERT INTO public.worm_storefront_admin_challenge AS current (email, token_hash, expires_at)
        SELECT email, $2, statement_timestamp() + interval '5 minutes'
        FROM public.worm_storefront_admin_staff WHERE email = $1 AND enabled
        ON CONFLICT (email) DO UPDATE SET token_hash = EXCLUDED.token_hash,
          expires_at = EXCLUDED.expires_at, requested_at = statement_timestamp(),
          otp_id = NULL, attempts = 0, consumed = false
        WHERE current.requested_at <= statement_timestamp() - interval '45 seconds'
        RETURNING email
      )
      SELECT staff.turnkey_sub_org_id AS "suborgId" FROM reserved
      JOIN public.worm_storefront_admin_staff staff USING (email) WHERE staff.enabled
    `, [email, challengeHash]);
    if (!staff) return res.status(403).json({ error: 'admin_code_unavailable' });

    const started = await auth.start(email, staff.suborgId);
    if (!started?.otpId) return res.status(403).json({ error: 'admin_not_allowed' });
    await query(`
      UPDATE public.worm_storefront_admin_challenge SET otp_id = $1 WHERE token_hash = $2
    `, [started.otpId, challengeHash]);
    return res.status(200).json({ ok: true, challenge });
  }

  async function verify(req, res, body) {
    const { challenge, code } = body;
    if (typeof challenge !== 'string' || !TOKEN.test(challenge)
      || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'invalid_admin_challenge' });
    }
    if (rateLimit(req, res, { key: `storefront-staff-verify:${clientIp(req)}`, limit: 20, windowMs: 60_000 })) return;
    if (!auth) return res.status(503).json({ error: 'admin_auth_unavailable' });
    const challengeHash = hash(challenge);
    const [pending] = await query(`
      UPDATE public.worm_storefront_admin_challenge challenge SET attempts = challenge.attempts + 1
      FROM public.worm_storefront_admin_staff staff
      WHERE challenge.token_hash = $1 AND staff.email = challenge.email AND staff.enabled
        AND challenge.otp_id IS NOT NULL AND NOT challenge.consumed AND challenge.attempts < 5
        AND challenge.expires_at > statement_timestamp()
      RETURNING challenge.email, challenge.otp_id AS "otpId"
    `, [challengeHash]);
    if (!pending) return res.status(401).json({ error: 'invalid_admin_code' });
    try {
      await auth.verify(pending.otpId, code);
    } catch (error) {
      const status = error.status ?? error.statusCode;
      // The Pointbreak SDK exposes Turnkey's RPC code instead of an HTTP status.
      const rejectedOtp = error.name === 'TurnkeyRequestError'
        && ([3, 5].includes(error.code) || (error.code === 9 && /expired/i.test(error.message)));
      if (status === 400 || status === 404 || rejectedOtp) {
        return res.status(401).json({ error: 'invalid_admin_code' });
      }
      return res.status(503).json({ error: 'admin_auth_unavailable' });
    }

    const token = randomBytes(32).toString('base64url');
    const [session] = await query(`
      WITH claimed AS (
        UPDATE public.worm_storefront_admin_challenge challenge SET consumed = true
        FROM public.worm_storefront_admin_staff staff
        WHERE challenge.token_hash = $1 AND staff.email = challenge.email AND staff.enabled
          AND NOT challenge.consumed AND challenge.expires_at > statement_timestamp()
        RETURNING challenge.email
      ), expired AS (
        SELECT token_hash FROM public.worm_storefront_admin_session
        WHERE expires_at <= statement_timestamp() LIMIT 50 FOR UPDATE SKIP LOCKED
      ), prune AS (
        DELETE FROM public.worm_storefront_admin_session session
        USING expired WHERE session.token_hash = expired.token_hash
      )
      INSERT INTO public.worm_storefront_admin_session (email, token_hash, expires_at)
      SELECT email, $2, statement_timestamp() + $3::integer * interval '1 second' FROM claimed
      RETURNING email
    `, [challengeHash, hash(token), SESSION_SECONDS]);
    if (!session) return res.status(401).json({ error: 'invalid_admin_code' });
    res.setHeader('Set-Cookie', cookie(COOKIE, token, SESSION_SECONDS));
    return res.status(200).json({ ok: true });
  }

  async function listWaitlist(req, res) {
    const offset = Number(req.query?.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      return res.status(400).json({ error: 'invalid_offset' });
    }
    const [data] = await query(`
      SELECT (
        SELECT count(*)::integer FROM public.worm_storefront_waitlist
      ) AS total, COALESCE((
        SELECT json_agg(page ORDER BY "createdAt" DESC, email)
        FROM (
          SELECT email, source, language, email_sent AS "emailSent", created_at AS "createdAt"
          FROM public.worm_storefront_waitlist
          ORDER BY created_at DESC, email LIMIT $1 OFFSET $2
        ) page
      ), '[]'::json) AS entries
    `, [WAITLIST_PAGE_SIZE, offset]);
    return res.status(200).json(data);
  }

  async function updatePin(res, body) {
    const { marketId } = body;
    if (typeof marketId !== 'string' || !MARKET_ID.test(marketId)) {
      return res.status(400).json({ error: 'invalid_market' });
    }
    if (body.action === 'unpin') {
      await query('DELETE FROM public.worm_storefront_pins WHERE market_id = $1', [marketId]);
    } else {
      let selected;
      try {
        selected = await market({ marketId, fetchImpl: budgetFetch('pages'), includeEventSchedule: false });
      } catch {
        return res.status(503).json({ error: 'admin_market_unavailable' });
      }
      if (selected?.id !== marketId || !wormContractIsOpen(selected, now())) {
        return res.status(400).json({ error: 'invalid_market' });
      }
      await query(`
        INSERT INTO public.worm_storefront_pins (market_id, title) VALUES ($1, $2)
        ON CONFLICT (market_id) DO NOTHING
      `, [marketId, selected.title || marketId]);
    }
    return res.status(200).json({ ok: true });
  }

  async function wormAdminResponse(res, load) {
    try {
      return res.status(200).json(await load());
    } catch (error) {
      return sendWormAdminFailure(res, error);
    }
  }

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!mode) return res.status(404).json({ error: 'not_found' });
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    if (!sameOrigin(req, env.VERCEL === '1')) return res.status(403).json({ error: 'invalid_origin' });
    if (!query || !passwordHash) return res.status(503).json({ error: 'admin_unavailable' });

    try {
      const unlocked = passwordAccepted(req);
      if (req.method === 'POST') {
        const body = readBody(req);
        if (!body || typeof body !== 'object') return res.status(400).json({ error: 'invalid_request' });
        if (body.action === 'unlock') return unlock(req, res, body);
        if (body.action === 'logout') {
          const tokenHash = sessionHash(req.headers);
          if (tokenHash) await query('DELETE FROM public.worm_storefront_admin_session WHERE token_hash = $1', [tokenHash]);
          res.setHeader('Set-Cookie', [cookie(COOKIE, '', 0), cookie(PASSWORD_COOKIE, '', 0)]);
          return res.status(200).json({ ok: true });
        }
        if (!unlocked) return res.status(401).json({ error: 'admin_password_required' });
        if (body.action === 'start' || body.action === 'verify') {
          if (auth === undefined) auth = createWormStorefrontTurnkey(env);
          return await (body.action === 'start' ? start(req, res, body) : verify(req, res, body));
        }
        const staff = await readSession(req);
        if (!staff) return res.status(401).json({ error: 'admin_required' });
        if (body.action === 'feature') {
          const { action, ...feature } = body;
          if (Object.hasOwn(feature, 'provider')) return res.status(400).json({ error: 'invalid_worm_feature' });
          return await wormAdminResponse(res, () => changeWormAdminFeature({
            body: feature, admin: { username: staff.email }, now, enabled: true, readCatalog,
            setPin: value => setWormStorefrontPin(query, value),
          }));
        }
        if (body.action === 'pin' || body.action === 'unpin') return await updatePin(res, body);
        return res.status(400).json({ error: 'invalid_action' });
      }

      const staff = unlocked ? await readSession(req) : null;
      if (!req.query?.view) return res.status(200).json({ authenticated: Boolean(staff), passwordRequired: !unlocked });
      if (!unlocked) return res.status(401).json({ error: 'admin_password_required' });
      if (!staff) return res.status(401).json({ error: 'admin_required' });
      if (req.query.view === 'waitlist') return await listWaitlist(req, res);
      if (req.query.view === 'markets') {
        return await wormAdminResponse(res, () => listWormAdminMarkets({
          query: req.query, now, enabled: true, readCatalog,
          listPins: options => listWormStorefrontPins(query, options),
        }));
      }
      if (req.query.view === 'pins') {
        const rows = await listWormStorefrontPins(query, { includeDetails: true, marketsOnly: true, limit: 100 });
        const pins = rows.map(({ id, updatedAt, details }) => ({ marketId: id, title: details.question, createdAt: updatedAt }));
        return res.status(200).json({ pins });
      }
      return res.status(400).json({ error: 'invalid_view' });
    } catch (error) {
      console.error('[storefront-admin] operation failed', { code: error.code, status: error.status });
      return res.status(503).json({ error: 'admin_unavailable' });
    }
  };

  async function readSession(req) {
    const tokenHash = sessionHash(req.headers);
    if (!tokenHash) return null;
    const [staff] = await query(`
      SELECT staff.email FROM public.worm_storefront_admin_session session
      JOIN public.worm_storefront_admin_staff staff USING (email)
      WHERE session.token_hash = $1 AND staff.enabled AND session.expires_at > statement_timestamp()
    `, [tokenHash]);
    return staff;
  }
}

export default createWormStorefrontAdmin();

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { requestDyneroxOffRampRate, requestDyneroxOnRampUsdc } from './_lib/dynerox-funding.js';
import { WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';
import { readCookie } from './_lib/mvp-access-gate.js';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { appendResponseCookie } from './_lib/response-cookies.js';

const ADMIN_EMAILS = ['fran@pronos.io', 'simon@pronos.io'];
const COOKIE = 'pronos_sol_recording';
const SESSION_SECONDS = 8 * 60 * 60;
const FUNDS_MINOR = 25_000;
const SHARE_PRICE_MINOR = 50;
// Pesos per USDC used when Dynerox Stage is not configured or does not answer
// (market rate on 2026-12-05, about 19.65). The balance is held as USDC and
// always shown as its peso equivalent.
const REFERENCE_MXN_PER_USDC = 19.65;
const WITHDRAWAL_AMOUNTS_MINOR = [10_000, 20_000];
const HEX_32 = /^[a-f0-9]{64}$/;
const EMAIL = /^(?=.{1,254}$)(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ADMIN_ACTIONS = ['reset', 'add_demo_funds', 'buy', 'withdraw_spei'];
const ACTION_FIELDS = {
  approve_wallet: [],
  logout: [],
  reset: [],
  add_demo_funds: [],
  buy: ['side', 'amountMinor'],
  withdraw_spei: ['amountMinor'],
};

function previewOrigin(req, env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'worm-tournament'
    || env.WORM_SOLANA_RECORDING_DEMO !== 'true') return null;
  const host = req.headers.host;
  if (typeof host !== 'string' || !/^[a-z0-9-]+\.vercel\.app$/.test(host)
    || ![env.VERCEL_URL, env.VERCEL_BRANCH_URL].includes(host)) return null;
  return `https://${host}`;
}

function isSolanaRequest(req, origin) {
  if (typeof req.headers.referer !== 'string') return false;
  try {
    const source = new URL(req.headers.referer);
    return source.origin === origin && (source.pathname === '/solana' || source.pathname.startsWith('/solana/'));
  } catch {
    return false;
  }
}

function settings(env) {
  const secret = env.WORM_SOLANA_RECORDING_SECRET;
  if (!HEX_32.test(secret ?? '') || secret === env.POINTS_SESSION_SECRET || secret === env.MVP_ACCESS_SECRET) return null;
  let codes;
  try {
    codes = JSON.parse(env.WORM_SOLANA_RECORDING_ADMIN_CODES);
  } catch {
    return null;
  }
  if (!codes || Object.keys(codes).length !== ADMIN_EMAILS.length
    || ADMIN_EMAILS.some(email => typeof codes[email] !== 'string' || !HEX_32.test(codes[email]))
    || codes[ADMIN_EMAILS[0]] === codes[ADMIN_EMAILS[1]]) return null;
  return { codes, secret: Buffer.from(secret, 'hex') };
}

function signature(payload, secret, origin) {
  return createHmac('sha256', secret).update(`solana-recording/v1:${origin}:${payload}`).digest();
}

function sessionCookie(req, secret, origin) {
  const value = readCookie(req.headers, COOKIE);
  const match = /^([\w-]{1,2048})\.([\w-]{43})$/.exec(value ?? '');
  if (!match) return null;
  const [, payload, given] = match;
  const actual = Buffer.from(given, 'base64url');
  if (actual.length !== 32 || !timingSafeEqual(actual, signature(payload, secret, origin))) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return state.exp > Date.now() ? state : null;
  } catch {
    return null;
  }
}

function sendSession(res, state, secret, origin, writeCookie = false) {
  if (writeCookie) {
    const payload = state ? Buffer.from(JSON.stringify(state)).toString('base64url') : '';
    const value = state ? `${payload}.${signature(payload, secret, origin).toString('base64url')}` : '';
    const maxAge = state ? Math.max(0, Math.ceil((state.exp - Date.now()) / 1000)) : 0;
    appendResponseCookie(res, `${COOKIE}=${value}; Path=/solana; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
  }
  const session = state && {
    role: state.role, email: state.email, balanceMinor: state.balanceMinor, walletApproved: state.walletApproved,
    trade: state.trade, withdrawal: state.withdrawal ?? null,
    deposit: state.deposit ?? null, fx: state.fx ?? null, usdcBalance: state.fx ? usdc(state.balanceMinor, state.fx.mxnPerUsdc) : null,
  };
  return res.status(200).json({ enabled: true, session });
}

function fail(res, status, error) {
  return res.status(status).json({ error });
}

function resetState(role, email, exp) {
  return { role, email, exp, balanceMinor: 0, walletApproved: false, trade: null, withdrawal: null };
}

function login(req, res, body, config, origin) {
  const { email, code } = body;
  if (typeof email !== 'string' || Object.keys(body).some(field => !['action', 'email', 'code'].includes(field))) {
    return fail(res, 400, 'recording_invalid_input');
  }
  const address = email.trim().toLowerCase();
  if (!EMAIL.test(address)) return fail(res, 400, 'recording_invalid_input');
  if (rateLimit(req, res, {
    key: `solana-recording-login:${clientIp(req)}`, limit: 12, windowMs: 60_000, structuredError: true,
  })) return;
  const isAdmin = ADMIN_EMAILS.includes(address);
  if (isAdmin) {
    if (typeof code !== 'string' || !code) return fail(res, 401, 'recording_code_required');
    if (code.length < 24 || code.length > 128) return fail(res, 401, 'recording_invalid_code');
    const actual = createHash('sha256').update(code).digest();
    if (!timingSafeEqual(actual, Buffer.from(config.codes[address], 'hex'))) {
      return fail(res, 401, 'recording_invalid_code');
    }
  } else if (code !== undefined) {
    return fail(res, 400, 'recording_invalid_input');
  }
  const exp = Date.now() + SESSION_SECONDS * 1000;
  return sendSession(res, resetState(isAdmin ? 'admin' : 'guest', address, exp), config.secret, origin, true);
}

function buy(res, state, input, config, origin) {
  const { side, amountMinor } = input;
  if (!['yes', 'no'].includes(side) || !Number.isSafeInteger(amountMinor)
    || amountMinor < SHARE_PRICE_MINOR || amountMinor > FUNDS_MINOR || amountMinor % SHARE_PRICE_MINOR !== 0) {
    return fail(res, 400, 'recording_invalid_amount');
  }
  if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
  if (state.trade) return fail(res, 409, 'recording_trade_completed');
  if (amountMinor > state.balanceMinor) return fail(res, 409, 'recording_insufficient_demo_funds');
  const trade = {
    id: `sim-${randomUUID()}`, marketId: WORM_SOLANA_DEMO.marketId, side, amountMinor,
    priceMinor: SHARE_PRICE_MINOR, shares: amountMinor / SHARE_PRICE_MINOR,
  };
  return sendSession(res, { ...state, balanceMinor: state.balanceMinor - amountMinor, trade }, config.secret, origin, true);
}

function usdc(amountMinor, mxnPerUsdc) {
  return (amountMinor / 100 / Number(mxnPerUsdc)).toFixed(2);
}

// Without a Dynerox key everything stays synchronous and offline. With one, a
// failed quote falls back to the reference rate so the recording never stalls.
function withRate(env, quote, fallback, done) {
  const apiKey = env.DYNEROX_API_KEY?.trim();
  if (!apiKey) return done(fallback);
  return quote(apiKey).then(done, () => done(fallback));
}

function deposit(res, state, env, config, origin) {
  const mxnAmount = String(FUNDS_MINOR / 100);
  const reference = { mxnPerUsdc: REFERENCE_MXN_PER_USDC.toFixed(4), source: 'reference' };
  return withRate(env, apiKey => requestDyneroxOnRampUsdc({ apiKey, fetchImpl: globalThis.fetch, mxnAmount })
    .then(netUsdc => ({ mxnPerUsdc: (Number(mxnAmount) / Number(netUsdc)).toFixed(4), source: 'dynerox' })), reference, fx => {
    const next = { ...state, balanceMinor: FUNDS_MINOR, fx, deposit: { amountMinor: FUNDS_MINOR, usdc: usdc(FUNDS_MINOR, fx.mxnPerUsdc) } };
    return sendSession(res, next, config.secret, origin, true);
  });
}

function withdrawSpei(res, state, amountMinor, config, origin, env = {}) {
  if (!WITHDRAWAL_AMOUNTS_MINOR.includes(amountMinor)) return fail(res, 400, 'recording_invalid_withdrawal_amount');
  if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
  if (state.withdrawal) return fail(res, 409, 'recording_withdrawal_completed');
  if (amountMinor > state.balanceMinor) return fail(res, 409, 'recording_insufficient_demo_funds');
  const session = state.fx ?? { mxnPerUsdc: REFERENCE_MXN_PER_USDC.toFixed(4), source: 'reference' };
  return withRate(env, apiKey => requestDyneroxOffRampRate({ apiKey, fetchImpl: globalThis.fetch })
    .then(quote => ({ mxnPerUsdc: quote.mxnPerUsdc, source: 'dynerox' })), session, fx => {
    const withdrawal = { id: `sim-spei-${randomUUID()}`, amountMinor, usdc: usdc(amountMinor, fx.mxnPerUsdc), fx };
    return sendSession(res, { ...state, balanceMinor: state.balanceMinor - amountMinor, withdrawal }, config.secret, origin, true);
  });
}

export default function recordingSession(req, res, env = process.env) {
  res.setHeader('Cache-Control', 'private, no-store');
  const origin = previewOrigin(req, env);
  if (!origin || !isSolanaRequest(req, origin)) return fail(res, 404, 'recording_unavailable');
  const config = settings(env);
  if (!config) return fail(res, 404, 'recording_unavailable');

  const state = sessionCookie(req, config.secret, origin);
  if (req.method === 'GET') return sendSession(res, state, config.secret, origin);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return fail(res, 405, 'recording_method_not_allowed');
  }
  if (req.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    return fail(res, 403, 'recording_cross_origin');
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    return fail(res, 400, 'recording_invalid_input');
  }
  const { action } = body;
  if (action === 'login') return login(req, res, body, config, origin);
  if (!Object.hasOwn(ACTION_FIELDS, action) || Object.keys(body).length !== ACTION_FIELDS[action].length + 1
    || !ACTION_FIELDS[action].every(field => Object.hasOwn(body, field))) {
    return fail(res, 400, 'recording_invalid_input');
  }
  if (action === 'logout') return sendSession(res, null, config.secret, origin, true);
  if (!state) return fail(res, 401, 'recording_login_required');
  if (ADMIN_ACTIONS.includes(action) && state.role !== 'admin') return fail(res, 403, 'recording_admin_required');

  switch (action) {
    case 'approve_wallet':
      return sendSession(res, { ...state, walletApproved: true }, config.secret, origin, true);
    case 'reset':
      return sendSession(res, resetState(state.role, state.email, state.exp), config.secret, origin, true);
    case 'add_demo_funds':
      if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
      if (state.withdrawal) return fail(res, 409, 'recording_withdrawal_completed');
      if (state.trade) return fail(res, 409, 'recording_trade_completed');
      return deposit(res, state, env, config, origin);
    case 'buy':
      return buy(res, state, body, config, origin);
    case 'withdraw_spei':
      return withdrawSpei(res, state, body.amountMinor, config, origin, env);
    default:
      return fail(res, 400, 'recording_invalid_input');
  }
}

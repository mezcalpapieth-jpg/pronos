import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { SOLANA_RECORDING_FUNDING, SOLANA_RECORDING_PURCHASE_MAX_MINOR, WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';
import { requestDyneroxOffRampRate, requestDyneroxOnRampUsdc } from './_lib/dynerox-funding.js';
import { readCookie } from './_lib/mvp-access-gate.js';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { appendResponseCookie } from './_lib/response-cookies.js';
import { wormContractIsOpen } from './_lib/worm-contest.js';
import tournamentSnapshot from './_lib/worm-tournament-catalog.data.json' with { type: 'json' };
import tournamentSpanish from './_lib/worm-tournament-spanish.json' with { type: 'json' };

const ADMIN_EMAILS = ['fran@pronos.io', 'simon@pronos.io'];
const COOKIE = 'pronos_sol_recording';
const SESSION_SECONDS = 8 * 60 * 60;
const SHARE_PRICE_MINOR = 50;
// Pesos per USDC used when Dynerox Stage is not configured or does not answer
// (market rate on 2026-12-05, about 19.65). Deposits buy USDC; the balance is
// always shown as its peso equivalent.
const REFERENCE_FX = Object.freeze({ mxnPerUsdc: '19.6500', source: 'reference' });
const PRICE_BPS_SCALE = 10_000;
const POSITION_LIMIT = 6;
const frozenMarkets = new Map(tournamentSnapshot.markets.map(market => [market.id, market]));
const WITHDRAWAL_AMOUNTS_MINOR = [10_000, 20_000];
const HEX_32 = /^[a-f0-9]{64}$/;
const EMAIL = /^(?=.{1,254}$)(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ADMIN_ACTIONS = ['reset', 'add_demo_funds', 'buy', 'trade_buy', 'trade_sell', 'withdraw_spei'];
const ACTION_FIELDS = {
  approve_wallet: [],
  logout: [],
  reset: [],
  add_demo_funds: ['amountMinor'],
  buy: ['side', 'amountMinor'],
  trade_buy: ['marketId', 'side', 'amountMinor', 'priceBps'],
  trade_sell: ['marketId', 'side', 'sharesMinor', 'priceBps'],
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
    return state.exp > Date.now() ? normalizeState(state) : null;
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
    funded: state.funded, trade: state.trade, withdrawal: state.withdrawal ?? null, lastTrade: state.lastTrade,
    deposit: state.deposit ?? null, fx: state.fx ?? null,
    usdcBalance: state.fx ? usdc(state.balanceMinor, state.fx.mxnPerUsdc) : null,
    positions: state.positions.map(position => {
      const { title } = frozenMarkets.get(position.marketId) ?? { title: '' };
      return { ...position, title: tournamentSpanish[title] ?? (title || position.marketId) };
    }),
  };
  return res.status(200).json({ enabled: true, session });
}

function fail(res, status, error) {
  return res.status(status).json({ error });
}

function resetState(role, email, exp) {
  return {
    role, email, exp, balanceMinor: 0, walletApproved: false, funded: false,
    trade: null, withdrawal: null, lastTrade: null, positions: [],
  };
}

function normalizeState(state) {
  if (state.positions) return state;
  const { trade } = state;
  const funded = Boolean(state.funded || state.balanceMinor > 0 || trade || state.withdrawal);
  if (!trade) return { ...state, funded, positions: [], lastTrade: null };
  const { marketId, side, shares, amountMinor } = trade;
  const position = { marketId, side, sharesMinor: shares * 100, costMinor: amountMinor };
  const lastTrade = {
    marketId, side, kind: 'buy', amountMinor, sharesMinor: position.sharesMinor, priceBps: trade.priceMinor * 100,
  };
  return { ...state, funded, positions: [position], lastTrade };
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

function buyLegacy(res, state, input, config, origin) {
  const { side, amountMinor } = input;
  if (!['yes', 'no'].includes(side) || !Number.isSafeInteger(amountMinor)
    || amountMinor < SHARE_PRICE_MINOR || amountMinor > SOLANA_RECORDING_PURCHASE_MAX_MINOR || amountMinor % SHARE_PRICE_MINOR !== 0) {
    return fail(res, 400, 'recording_invalid_amount');
  }
  if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
  if (state.trade) return fail(res, 409, 'recording_trade_completed');
  const trade = {
    id: `sim-${randomUUID()}`, marketId: WORM_SOLANA_DEMO.marketId, side, amountMinor,
    priceMinor: SHARE_PRICE_MINOR, shares: amountMinor / SHARE_PRICE_MINOR,
  };
  return buyPosition(res, { ...state, trade }, { ...trade, priceBps: SHARE_PRICE_MINOR * 100 }, config, origin);
}

function multiplyDivideFloor(value, multiplier, divisor) {
  return Number(BigInt(value) * BigInt(multiplier) / BigInt(divisor));
}

function buyPosition(res, state, input, config, origin) {
  const { marketId, side, amountMinor, priceBps } = input;
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > SOLANA_RECORDING_PURCHASE_MAX_MINOR) {
    return fail(res, 400, 'recording_invalid_amount');
  }
  if (amountMinor > state.balanceMinor) return fail(res, 409, 'recording_insufficient_demo_funds');

  const index = state.positions.findIndex(position => position.marketId === marketId && position.side === side);
  if (index < 0 && state.positions.length >= POSITION_LIMIT) return fail(res, 409, 'recording_position_limit');
  const sharesMinor = multiplyDivideFloor(amountMinor, PRICE_BPS_SCALE, priceBps);
  const current = state.positions[index];
  const position = {
    marketId, side, sharesMinor: (current?.sharesMinor ?? 0) + sharesMinor,
    costMinor: (current?.costMinor ?? 0) + amountMinor,
  };
  if (!Number.isSafeInteger(position.sharesMinor) || !Number.isSafeInteger(position.costMinor)) {
    return fail(res, 400, 'recording_invalid_amount');
  }
  const positions = [...state.positions];
  positions[index < 0 ? positions.length : index] = position;
  const lastTrade = { marketId, side, kind: 'buy', amountMinor, sharesMinor, priceBps };
  return sendSession(res, { ...state, balanceMinor: state.balanceMinor - amountMinor, positions, lastTrade }, config.secret, origin, true);
}

function sellPosition(res, state, input, config, origin) {
  const { marketId, side, sharesMinor, priceBps } = input;
  if (!Number.isSafeInteger(sharesMinor) || sharesMinor < 1) return fail(res, 400, 'recording_invalid_amount');
  const index = state.positions.findIndex(position => position.marketId === marketId && position.side === side);
  const current = state.positions[index];
  if (!current || sharesMinor > current.sharesMinor) return fail(res, 409, 'recording_insufficient_shares');
  const amountMinor = multiplyDivideFloor(sharesMinor, priceBps, PRICE_BPS_SCALE);
  const balanceMinor = state.balanceMinor + amountMinor;
  if (!Number.isSafeInteger(balanceMinor)) return fail(res, 400, 'recording_invalid_amount');

  const positions = [...state.positions];
  if (sharesMinor === current.sharesMinor) {
    positions.splice(index, 1);
  } else {
    const soldCostMinor = multiplyDivideFloor(current.costMinor, sharesMinor, current.sharesMinor);
    positions[index] = { ...current, sharesMinor: current.sharesMinor - sharesMinor, costMinor: current.costMinor - soldCostMinor };
  }
  const lastTrade = { marketId, side, kind: 'sell', amountMinor, sharesMinor, priceBps };
  return sendSession(res, { ...state, balanceMinor, positions, lastTrade }, config.secret, origin, true);
}

function tradeMarket(res, state, input, config, origin) {
  const { action, marketId, side, priceBps } = input;
  if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
  if (!['yes', 'no'].includes(side) || !Number.isInteger(priceBps) || priceBps < 1 || priceBps >= PRICE_BPS_SCALE) {
    return fail(res, 400, 'recording_invalid_amount');
  }
  if (!wormContractIsOpen(frozenMarkets.get(marketId), Date.now())) return fail(res, 409, 'recording_market_unavailable');
  return action === 'trade_buy' ? buyPosition(res, state, input, config, origin) : sellPosition(res, state, input, config, origin);
}

function usdc(amountMinor, mxnPerUsdc) {
  return (amountMinor / 100 / Number(mxnPerUsdc)).toFixed(2);
}

// Without a Dynerox key everything stays synchronous and offline. With one, a
// failed quote falls back so the recording never stalls.
function withRate(env, quote, fallback, done) {
  const apiKey = env.DYNEROX_API_KEY?.trim();
  if (!apiKey) return done(fallback);
  return quote(apiKey).then(done, () => done(fallback));
}

function deposit(res, state, amountMinor, env, config, origin) {
  const mxnAmount = (amountMinor / 100).toFixed(2).replace(/\.?0+$/, '');
  return withRate(env, apiKey => requestDyneroxOnRampUsdc({ apiKey, fetchImpl: globalThis.fetch, mxnAmount })
    .then(netUsdc => ({ mxnPerUsdc: (Number(mxnAmount) / Number(netUsdc)).toFixed(4), source: 'dynerox' })), REFERENCE_FX, fx => {
    const next = { ...state, balanceMinor: amountMinor, funded: true, fx, deposit: { amountMinor, usdc: usdc(amountMinor, fx.mxnPerUsdc) } };
    return sendSession(res, next, config.secret, origin, true);
  });
}

function withdrawSpei(res, state, amountMinor, config, origin, env = {}) {
  if (!WITHDRAWAL_AMOUNTS_MINOR.includes(amountMinor)) return fail(res, 400, 'recording_invalid_withdrawal_amount');
  if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
  if (state.withdrawal) return fail(res, 409, 'recording_withdrawal_completed');
  if (amountMinor > state.balanceMinor) return fail(res, 409, 'recording_insufficient_demo_funds');
  return withRate(env, apiKey => requestDyneroxOffRampRate({ apiKey, fetchImpl: globalThis.fetch })
    .then(quote => ({ mxnPerUsdc: quote.mxnPerUsdc, source: 'dynerox' })), state.fx ?? REFERENCE_FX, fx => {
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
  let body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    return fail(res, 400, 'recording_invalid_input');
  }
  const { action } = body;
  if (action === 'login') return login(req, res, body, config, origin);
  if (action === 'add_demo_funds' && !Object.hasOwn(body, 'amountMinor')) {
    body = { ...body, amountMinor: SOLANA_RECORDING_FUNDING.defaultMinor };
  }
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
    case 'add_demo_funds': {
      if (!state.walletApproved) return fail(res, 409, 'recording_wallet_approval_required');
      if (state.withdrawal) return fail(res, 409, 'recording_withdrawal_completed');
      if (state.trade) return fail(res, 409, 'recording_trade_completed');
      if (state.funded) return fail(res, 409, 'recording_funding_completed');
      const { amountMinor } = body;
      if (!Number.isSafeInteger(amountMinor) || amountMinor < SOLANA_RECORDING_FUNDING.minMinor
        || amountMinor > SOLANA_RECORDING_FUNDING.maxMinor) {
        return fail(res, 400, 'recording_invalid_funding_amount');
      }
      return deposit(res, state, amountMinor, env, config, origin);
    }
    case 'buy':
      return buyLegacy(res, state, body, config, origin);
    case 'trade_buy':
    case 'trade_sell':
      return tradeMarket(res, state, body, config, origin);
    case 'withdraw_spei':
      return withdrawSpei(res, state, body.amountMinor, config, origin, env);
    default:
      return fail(res, 400, 'recording_invalid_input');
  }
}

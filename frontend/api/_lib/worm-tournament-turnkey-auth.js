import { createHmac, timingSafeEqual } from 'node:crypto';
import bs58 from 'bs58';
import { WORM_SOLANA_PROGRAM_ID } from '../../shared/worm-solana-demo.js';
import { readCookie } from './mvp-access-gate.js';
import { appendResponseCookie } from './response-cookies.js';

const OTP_COOKIE = 'pronos_worm_tournament_otp';
export const WORM_TOURNAMENT_PATH = '/solana';
const OTP_COOKIE_PATH = `${WORM_TOURNAMENT_PATH}/api/points/auth/verify-otp`;
const OTP_CHALLENGE_SECONDS = 10 * 60;
const EMAIL_RE = /^(?=.{1,254}$)(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DISTINCT_ACCOUNT_FIELDS = ['email', 'suborgId', 'walletAddress', 'solanaAddress', 'apiPublicKey', 'apiPrivateKey'];

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isSolanaAddress(address) {
  return typeof address === 'string' && SOLANA_ADDRESS_RE.test(address) && bs58.decode(address).length === 32;
}

export function wormTournamentSessionScope(solanaAddress) {
  if (!isSolanaAddress(solanaAddress)) throw new Error('invalid_solana_address');
  return [
    "activity.type == 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2'",
    "activity.params.type == 'TRANSACTION_TYPE_SOLANA'",
    `wallet_account.address == '${solanaAddress}'`,
    "solana.tx.version == 'LEGACY'",
    "solana.tx.instructions.count() == 1",
    `solana.tx.program_keys.all(program, program == '${WORM_SOLANA_PROGRAM_ID}')`,
  ].join(' && ');
}

export function isWormTournamentTurnkeyPilot(env = process.env) {
  return env.VERCEL_GIT_COMMIT_REF === 'worm-tournament'
    || env.WORM_REDIS_NAMESPACE?.trim() === 'pronos-worm-tournament'
    || Boolean(env.WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS);
}

function configuredAccounts(env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'worm-tournament') return null;
  const serialized = env.WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS;
  if (!serialized || (env.POINTS_SESSION_SECRET ?? '').trim().length < 16) return null;
  let entries;
  try {
    entries = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!Array.isArray(entries) || entries.length !== 2) return null;
  const accounts = entries.map(entry => ({
    email: normalizeEmail(entry?.email),
    suborgId: String(entry?.suborgId ?? '').toLowerCase(),
    walletAddress: String(entry?.walletAddress ?? '').toLowerCase(),
    solanaAddress: typeof entry?.solanaAddress === 'string' ? entry.solanaAddress : '',
    sessionProfileId: typeof entry?.sessionProfileId === 'string' ? entry.sessionProfileId.toLowerCase() : '',
    apiPublicKey: String(entry?.apiPublicKey ?? '').toLowerCase(),
    apiPrivateKey: String(entry?.apiPrivateKey ?? '').toLowerCase(),
  }));
  if (accounts.some(account => !EMAIL_RE.test(account.email)
    || !UUID_RE.test(account.suborgId) || !UUID_RE.test(account.sessionProfileId)
    || account.suborgId === env.TURNKEY_ORGANIZATION_ID?.toLowerCase()
    || !/^0x[0-9a-f]{40}$/.test(account.walletAddress)
    || !isSolanaAddress(account.solanaAddress)
    || !/^0[23][0-9a-f]{64}$/.test(account.apiPublicKey)
    || !/^[0-9a-f]{64}$/.test(account.apiPrivateKey))) return null;
  for (const field of DISTINCT_ACCOUNT_FIELDS) {
    if (accounts[0][field] === accounts[1][field]) return null;
  }
  return accounts;
}

export function resolveWormTournamentAccount(email, env = process.env) {
  const accounts = configuredAccounts(env);
  if (!accounts) return { status: 503, error: 'tournament_login_unavailable' };
  const account = accounts.find(entry => entry.email === normalizeEmail(email));
  return account ? { account } : { status: 403, error: 'tournament_email_not_allowed' };
}

export function isWormTournamentSessionAllowed({ email, sub }, env = process.env) {
  if (!isWormTournamentTurnkeyPilot(env)) return true;
  return typeof sub === 'string' && resolveWormTournamentAccount(email, env).account?.suborgId === sub;
}

function otpSignature({ email, suborgId, otpId, publicKey, verificationToken }, expiresAt, env) {
  return createHmac('sha256', env.POINTS_SESSION_SECRET)
    .update(JSON.stringify(['pronos.worm-tournament.otp.v2', email, suborgId, otpId, publicKey, verificationToken, expiresAt]))
    .digest('base64url');
}

function setOtpCookie(res, value, maxAge, env) {
  const secure = env.VERCEL_ENV ? '; Secure' : '';
  appendResponseCookie(res, `${OTP_COOKIE}=${value}; Path=${OTP_COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`);
}

export function bindWormTournamentOtp(res, challenge, { env = process.env, now = Date.now() } = {}) {
  const lifetime = challenge.verificationToken ? 180 : OTP_CHALLENGE_SECONDS;
  const expiresAt = Math.floor(now / 1000) + lifetime;
  const signature = otpSignature(challenge, expiresAt, env);
  setOtpCookie(res, `${expiresAt}.${signature}`, lifetime, env);
}

export function verifyWormTournamentOtpBinding(req, challenge, { env = process.env, now = Date.now() } = {}) {
  const value = readCookie(req.headers, OTP_COOKIE);
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(value ?? '');
  if (!match) return false;
  const expiresAt = Number(match[1]);
  if (expiresAt <= Math.floor(now / 1000)) return false;
  const expected = otpSignature(challenge, expiresAt, env);
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected));
}

export function clearWormTournamentOtp(res, env = process.env) {
  setOtpCookie(res, '', 0, env);
}

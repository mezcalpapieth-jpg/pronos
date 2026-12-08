import {
  createCipheriv, createDecipheriv, createECDH, createHash, createPublicKey, ECDH, randomBytes, verify,
} from 'node:crypto';
import bs58 from 'bs58';
import { readCookie } from './mvp-access-gate.js';
import { appendResponseCookie } from './response-cookies.js';
import { clientIp, rateLimit } from './rate-limit.js';
import { readTurnkeyJwtClaims, requestTournamentTurnkey } from './worm-tournament-turnkey-otp.js';

export const SOLANA_WALLET_ENROLLMENT_PURPOSE = 'solana_wallet_enrollment';

const COOKIE = 'pronos_sol_wallet_enrollment';
const COOKIE_PATH = '/solana/api/points/auth/verify-otp';
const CHALLENGE_SECONDS = 300;
const SESSION_SECONDS = 120;
const DERIVATION_PATH = "m/44'/501'/0'/0'";
const ENROLLMENT_SCOPE = "activity.type == 'ACTIVITY_TYPE_CREATE_WALLET_ACCOUNTS'";
const SIGNATURE_SCHEME = 'CLIENT_SIGNATURE_SCHEME_API_P256';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const HEX_32 = /^[0-9a-f]{64}$/;
const PUBLIC_KEY = /^0[23][0-9a-f]{64}$/;
const ALLOWED_EMAILS = ['fran@pronos.io', 'simon@pronos.io'];
const KEYPAIR_ENV_NAMES = [
  'TURNKEY_API_PUBLIC_KEY', 'TURNKEY_API_PRIVATE_KEY',
  'TURNKEY_AUTH_API_PUBLIC_KEY', 'TURNKEY_AUTH_API_PRIVATE_KEY',
];

function enrollmentError(code, status = 502) {
  return Object.assign(new Error(code), { code, status });
}

function getConfig(env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'worm-tournament'
    || env.WORM_TOURNAMENT_TURNKEY_ENROLLMENT_ENABLED !== 'true') return null;
  let config;
  try {
    config = JSON.parse(env.WORM_TOURNAMENT_TURNKEY_ENROLLMENT);
  } catch {
    return null;
  }
  if (!UUID.test(config?.parentOrgId) || !UUID.test(config.profileId)
    || !PUBLIC_KEY.test(config.apiPublicKey) || !HEX_32.test(config.apiPrivateKey)
    || !HEX_32.test(config.cookieKey)
    || config.cookieKey === config.apiPrivateKey
    || KEYPAIR_ENV_NAMES.some(name => [config.apiPublicKey, config.apiPrivateKey].includes(env[name]?.trim().toLowerCase()))
    || !Array.isArray(config.accounts) || config.accounts.length !== ALLOWED_EMAILS.length) return null;
  for (const account of config.accounts) {
    if (!ALLOWED_EMAILS.includes(account?.email)
      || !UUID.test(account.suborgId) || account.suborgId === config.parentOrgId
      || !UUID.test(account.walletId) || !UUID.test(account.ownerUserId)
      || !/^0x[0-9a-f]{40}$/i.test(account.ethereumAddress)) return null;
  }
  for (const field of ['email', 'suborgId', 'walletId', 'ownerUserId', 'ethereumAddress']) {
    if (config.accounts[0][field].toLowerCase() === config.accounts[1][field].toLowerCase()) return null;
  }
  try {
    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(config.apiPrivateKey, 'hex'));
    if (key.getPublicKey('hex', 'compressed') !== config.apiPublicKey) return null;
  } catch {
    return null;
  }
  return config;
}

function requestOrigin(req, env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'worm-tournament') return null;
  const host = req.headers.host;
  if (!host || ![env.VERCEL_URL, env.VERCEL_BRANCH_URL].includes(host)) return null;
  const origin = `https://${host}`;
  if (req.headers.origin !== origin || typeof req.headers.referer !== 'string') return null;
  try {
    const page = new URL(req.headers.referer);
    return page.origin === origin && (page.pathname === '/solana' || page.pathname.startsWith('/solana/'))
      ? origin
      : null;
  } catch {
    return null;
  }
}

function setCookie(res, value, maxAge) {
  appendResponseCookie(res, `${COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict; Secure`);
}

function sealChallenge(config, origin, state) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(config.cookieKey, 'hex'), iv);
  cipher.setAAD(Buffer.from(`${COOKIE}:${origin}:${config.profileId}`));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function openChallenge(req, config, origin) {
  const value = readCookie(req.headers, COOKIE);
  if (!/^[\w-]{40,2048}$/.test(value ?? '')) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(config.cookieKey, 'hex'), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${COOKIE}:${origin}:${config.profileId}`));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    const state = JSON.parse(plaintext.toString('utf8'));
    return state.exp <= Date.now() ? null : state;
  } catch {
    return null;
  }
}

async function submit(credential, organizationId, operation, type, parameters, resultKey) {
  const { activity } = await requestTournamentTurnkey(credential, `submit/${operation}`, {
    type, timestampMs: String(Date.now()), organizationId, parameters,
  });
  const result = activity?.result?.[resultKey];
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED' || activity.type !== type
    || activity.organizationId !== organizationId || !result) {
    throw enrollmentError('wallet_enrollment_unexpected_activity');
  }
  return result;
}

async function walletAccount(config, account) {
  const { accounts } = await requestTournamentTurnkey(config, 'query/list_wallet_accounts', {
    organizationId: account.suborgId,
    walletId: account.walletId,
    paginationOptions: { limit: '100' },
  });
  if (!Array.isArray(accounts) || accounts.length >= 100
    || accounts.some(wallet => wallet.organizationId !== account.suborgId || wallet.walletId !== account.walletId)
    || !accounts.some(wallet => wallet.addressFormat === 'ADDRESS_FORMAT_ETHEREUM'
      && wallet.address?.toLowerCase() === account.ethereumAddress.toLowerCase())) {
    throw enrollmentError('wallet_enrollment_wallet_mismatch');
  }
  const solana = accounts.filter(wallet => wallet.path === DERIVATION_PATH);
  if (!solana.length) return null;
  const [wallet] = solana;
  if (solana.length !== 1 || wallet.curve !== 'CURVE_ED25519' || wallet.pathFormat !== 'PATH_FORMAT_BIP32'
    || wallet.addressFormat !== 'ADDRESS_FORMAT_SOLANA' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet.address)
    || bs58.decode(wallet.address).length !== 32) throw enrollmentError('wallet_enrollment_wallet_mismatch');
  return wallet.address;
}

async function verifyProfile(config) {
  const { sessionProfile } = await requestTournamentTurnkey(config, 'query/get_session_profile', {
    organizationId: config.parentOrgId, sessionProfileId: config.profileId,
  });
  if (sessionProfile?.sessionProfileId !== config.profileId || sessionProfile.scope !== ENROLLMENT_SCOPE) {
    throw enrollmentError('wallet_enrollment_profile_mismatch');
  }
}

function enrollRequest(req, res, env, phase) {
  res.setHeader('Cache-Control', 'no-store');
  const origin = requestOrigin(req, env);
  if (!origin) throw enrollmentError('wallet_enrollment_unavailable', 404);
  const config = getConfig(env);
  if (!config) throw enrollmentError('wallet_enrollment_unavailable', 503);
  const body = req.body;
  const accepted = phase === 'init' ? ['purpose', 'email'] : ['purpose', 'email', 'otpId', 'suborgId', 'publicKey'];
  if (phase === 'verify') {
    accepted.push(...(Object.hasOwn(body ?? {}, 'encryptedOtpBundle')
      ? ['encryptedOtpBundle']
      : ['verificationToken', 'clientSignature']));
  }
  if (!body || Object.keys(body).length !== accepted.length || !accepted.every(field => Object.hasOwn(body, field))
    || body.purpose !== SOLANA_WALLET_ENROLLMENT_PURPOSE || typeof body.email !== 'string') {
    throw enrollmentError('invalid_input', 400);
  }
  const account = config.accounts.find(entry => entry.email === body.email.trim().toLowerCase());
  if (!account) throw enrollmentError('tournament_email_not_allowed', 403);
  const limit = phase === 'init' ? 3 : 8;
  if (rateLimit(req, res, { key: `sol-wallet-enrollment:${phase}:ip:${clientIp(req)}`, limit, windowMs: 60_000 })
    || rateLimit(req, res, { key: `sol-wallet-enrollment:${phase}:owner:${account.suborgId}`, limit, windowMs: 300_000 })) {
    return null;
  }
  return { origin, config, account, body };
}

function enrollmentFailure(res, error) {
  if (typeof error?.code === 'string' && (
    error.code.startsWith('wallet_enrollment_') || ['invalid_input', 'invalid_code', 'tournament_email_not_allowed', 'tournament_otp_challenge_invalid'].includes(error.code)
  )) {
    return res.status(error.status).json({ error: error.code });
  }
  console.error('[solana wallet enrollment] Turnkey request failed', { status: error?.status });
  return res.status(502).json({ error: 'turnkey_unavailable' });
}

export async function beginSolanaWalletEnrollment(req, res, env = process.env) {
  try {
    const enrollment = enrollRequest(req, res, env, 'init');
    if (!enrollment) return;
    const { origin, config, account } = enrollment;
    // Confirm the profile and existing wallet before sending an OTP.
    await Promise.all([verifyProfile(config), walletAccount(config, account)]);
    const { otpId, otpEncryptionTargetBundle } = await submit(
      config, config.parentOrgId, 'init_otp', 'ACTIVITY_TYPE_INIT_OTP_V3', {
        appName: 'Pronos Solana wallet approval',
        otpType: 'OTP_TYPE_EMAIL',
        contact: account.email,
        otpLength: 6,
        alphanumeric: false,
        expirationSeconds: String(CHALLENGE_SECONDS),
      }, 'initOtpResultV2',
    );
    if (typeof otpId !== 'string' || !otpId || typeof otpEncryptionTargetBundle !== 'string' || !otpEncryptionTargetBundle) {
      throw enrollmentError('wallet_enrollment_unexpected_activity');
    }
    const key = createECDH('prime256v1');
    key.generateKeys();
    const publicKey = key.getPublicKey('hex', 'compressed');
    const state = {
      email: account.email, suborgId: account.suborgId, walletId: account.walletId,
      otpId, exp: Date.now() + CHALLENGE_SECONDS * 1000,
      privateKey: key.getPrivateKey('hex').padStart(64, '0'),
    };
    setCookie(res, sealChallenge(config, origin, state), CHALLENGE_SECONDS);
    return res.status(200).json({ otpId, suborgId: account.suborgId, otpEncryptionTargetBundle, enrollmentPublicKey: publicKey });
  } catch (error) {
    return enrollmentFailure(res, error);
  }
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('base64url');
}

function validOwnerConsent({ clientSignature, publicKey }, sessionPublicKey, tokenId) {
  const message = JSON.stringify({ login: { publicKey: sessionPublicKey }, tokenId, type: 'USAGE_TYPE_LOGIN' });
  if (clientSignature?.scheme !== SIGNATURE_SCHEME || clientSignature.publicKey !== publicKey
    || clientSignature.message !== message || !/^[0-9a-f]{128}$/i.test(clientSignature.signature ?? '')) return false;
  try {
    const uncompressedKey = ECDH.convertKey(publicKey, 'prime256v1', 'hex', undefined, 'uncompressed');
    const key = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC', crv: 'P-256',
        x: uncompressedKey.subarray(1, 33).toString('base64url'),
        y: uncompressedKey.subarray(33).toString('base64url'),
      },
    });
    return verify('sha256', Buffer.from(message), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(clientSignature.signature, 'hex'));
  } catch {
    return false;
  }
}

async function verifyApprovalCode({ config, account, body, origin }, state, res) {
  if (state.tokenDigest) throw enrollmentError('tournament_otp_challenge_invalid', 403);
  const { otpId, publicKey, encryptedOtpBundle } = body;
  let verificationToken;
  try {
    ({ verificationToken } = await submit(config, config.parentOrgId, 'verify_otp', 'ACTIVITY_TYPE_VERIFY_OTP_V2', {
      otpId, encryptedOtpBundle, expirationSeconds: String(SESSION_SECONDS),
    }, 'verifyOtpResult'));
  } catch (error) {
    if (error.status === 400 || error.status === 404) throw enrollmentError('invalid_code', 400);
    throw error;
  }
  const verified = readTurnkeyJwtClaims(verificationToken);
  if (typeof verified?.id !== 'string' || !verified.id || verified.public_key !== publicKey
    || typeof verified.contact !== 'string' || verified.contact.toLowerCase() !== account.email) {
    setCookie(res, '', 0);
    throw enrollmentError('tournament_otp_challenge_invalid', 403);
  }
  const exp = Math.min(state.exp, Date.now() + SESSION_SECONDS * 1000);
  const approvedState = { ...state, exp, verificationPublicKey: publicKey, tokenDigest: tokenDigest(verificationToken) };
  setCookie(res, sealChallenge(config, origin, approvedState), Math.floor((exp - Date.now()) / 1000));
  return res.status(200).json({ verificationToken });
}

export async function finishSolanaWalletEnrollment(req, res, env = process.env) {
  try {
    const enrollment = enrollRequest(req, res, env, 'verify');
    if (!enrollment) return;
    const { origin, config, account, body } = enrollment;
    const { otpId, suborgId, publicKey, encryptedOtpBundle, verificationToken, clientSignature } = body;
    const verifyingCode = encryptedOtpBundle !== undefined;
    if (typeof otpId !== 'string' || !otpId || otpId.length > 128 || suborgId !== account.suborgId
      || typeof publicKey !== 'string' || !PUBLIC_KEY.test(publicKey)
      || (verifyingCode
        ? typeof encryptedOtpBundle !== 'string' || !encryptedOtpBundle || encryptedOtpBundle.length > 8192
        : typeof verificationToken !== 'string' || !verificationToken || verificationToken.length > 8192)) {
      throw enrollmentError('invalid_input', 400);
    }
    const state = openChallenge(req, config, origin);
    if (!state || state.email !== account.email || state.suborgId !== suborgId || state.otpId !== otpId
      || state.walletId !== account.walletId || !HEX_32.test(state.privateKey)) {
      throw enrollmentError('tournament_otp_challenge_invalid', 403);
    }
    if (verifyingCode) return await verifyApprovalCode(enrollment, state, res);

    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(state.privateKey, 'hex'));
    const sessionPublicKey = key.getPublicKey('hex', 'compressed');
    const verified = readTurnkeyJwtClaims(verificationToken);
    if (state.verificationPublicKey !== publicKey || state.tokenDigest !== tokenDigest(verificationToken)
      || !verified?.id || !validOwnerConsent(body, sessionPublicKey, verified.id)) {
      throw enrollmentError('tournament_otp_challenge_invalid', 403);
    }
    setCookie(res, '', 0);
    const solanaAddress = await walletAccount(config, account);
    if (solanaAddress) return res.status(200).json({ ok: true, solanaAddress });
    await verifyProfile(config);

    const credential = { apiPublicKey: sessionPublicKey, apiPrivateKey: state.privateKey };
    const { session } = await submit(config, suborgId, 'otp_login', 'ACTIVITY_TYPE_OTP_LOGIN_V2', {
      verificationToken, publicKey: sessionPublicKey, sessionProfileId: config.profileId,
      clientSignature: {
        message: clientSignature.message, signature: clientSignature.signature, scheme: SIGNATURE_SCHEME, publicKey,
      },
      expirationSeconds: String(SESSION_SECONDS),
      invalidateExisting: false,
    }, 'otpLoginResult');
    const claims = readTurnkeyJwtClaims(session);
    const now = Math.floor(Date.now() / 1000);
    if (claims?.organization_id !== suborgId || claims.user_id !== account.ownerUserId
      || claims.public_key !== sessionPublicKey || claims.session_profile_id !== config.profileId
      || claims.scope !== ENROLLMENT_SCOPE || !Number.isInteger(claims.exp)
      || claims.exp <= now || claims.exp > now + SESSION_SECONDS + 5) {
      throw enrollmentError('wallet_enrollment_profile_mismatch');
    }

    try {
      await submit(credential, suborgId, 'create_wallet_accounts', 'ACTIVITY_TYPE_CREATE_WALLET_ACCOUNTS', {
        walletId: account.walletId,
        accounts: [{
          curve: 'CURVE_ED25519', pathFormat: 'PATH_FORMAT_BIP32', path: DERIVATION_PATH, addressFormat: 'ADDRESS_FORMAT_SOLANA',
        }],
        persist: true,
      }, 'createWalletAccountsResult');
    } catch (error) {
      // The fixed derivation can already be present after a concurrent or timed-out request.
      const recovered = await walletAccount(config, account);
      if (recovered) return res.status(200).json({ ok: true, solanaAddress: recovered });
      throw error;
    }
    const confirmed = await walletAccount(config, account);
    if (!confirmed) throw enrollmentError('wallet_enrollment_wallet_unconfirmed');
    return res.status(200).json({ ok: true, solanaAddress: confirmed });
  } catch (error) {
    return enrollmentFailure(res, error);
  }
}

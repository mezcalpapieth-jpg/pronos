import { sealAndStampRequestBody } from '@turnkey/sdk-server';
import { wormTournamentSessionScope } from './worm-tournament-turnkey-auth.js';

const TURNKEY_ORIGIN = 'https://api.turnkey.com';
const OPERATIONS = {
  init_otp: ['ACTIVITY_TYPE_INIT_OTP_V3', 'initOtpResultV2'],
  verify_otp: ['ACTIVITY_TYPE_VERIFY_OTP_V2', 'verifyOtpResult'],
  otp_login: ['ACTIVITY_TYPE_OTP_LOGIN_V2', 'otpLoginResult'],
};
const SIGNATURE_SCHEME = 'CLIENT_SIGNATURE_SCHEME_API_P256';

export function readTurnkeyJwtClaims(token) {
  if (typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url'));
  } catch {
    return null;
  }
}

export async function requestTournamentTurnkey(account, path, body) {
  const { sealedBody, xStamp } = await sealAndStampRequestBody({
    apiPublicKey: account.apiPublicKey,
    apiPrivateKey: account.apiPrivateKey,
    body,
  });
  const response = await fetch(`${TURNKEY_ORIGIN}/public/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stamp': xStamp },
    body: sealedBody,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw Object.assign(new Error('turnkey_otp_request_failed'), { status: response.status });
  }
  return response.json();
}

async function submitOtp(account, operation, parameters) {
  const [type, resultKey] = OPERATIONS[operation];
  // The installed SDK supports stamping but its generated OTP methods send older activities.
  const { activity } = await requestTournamentTurnkey(account, `submit/${operation}`, {
    type, timestampMs: String(Date.now()), organizationId: account.suborgId, parameters,
  });
  const result = activity?.result?.[resultKey];
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED' || activity.type !== type
    || activity.organizationId !== account.suborgId || !result) {
    throw new Error('turnkey_otp_unexpected_activity');
  }
  return result;
}

export async function initTournamentOtp(account, { appName = 'Pronos Tournament' } = {}) {
  const { otpId, otpEncryptionTargetBundle } = await submitOtp(account, 'init_otp', {
    appName,
    otpType: 'OTP_TYPE_EMAIL',
    contact: account.email,
    otpLength: 6,
    alphanumeric: false,
  });
  if (!otpId || !otpEncryptionTargetBundle) throw new Error('turnkey_otp_incomplete_challenge');
  return { otpId, otpEncryptionTargetBundle };
}

export async function verifyTournamentOtp(account, { otpId, encryptedOtpBundle, publicKey }) {
  const { verificationToken } = await submitOtp(account, 'verify_otp', {
    otpId, encryptedOtpBundle, expirationSeconds: '180',
  });
  const claims = readTurnkeyJwtClaims(verificationToken);
  if (typeof claims?.id !== 'string' || !claims.id || claims.public_key !== publicKey
    || typeof claims.contact !== 'string' || claims.contact.toLowerCase() !== account.email) {
    throw new Error('turnkey_otp_unexpected_verification_identity');
  }
  return verificationToken;
}

export function validTournamentClientSignature({ verificationToken, publicKey, clientSignature }) {
  const claims = readTurnkeyJwtClaims(verificationToken);
  if (typeof claims?.id !== 'string' || !claims.id || claims.public_key !== publicKey || clientSignature?.publicKey !== publicKey
    || clientSignature.scheme !== SIGNATURE_SCHEME || !/^[0-9a-f]{128}$/i.test(clientSignature.signature ?? '')) {
    return false;
  }
  // Serialize the usage object in the same order as Turnkey getClientSignatureMessageForLogin.
  const message = JSON.stringify({ login: { publicKey }, tokenId: claims.id, type: 'USAGE_TYPE_LOGIN' });
  return clientSignature.message === message;
}

export async function logInTournamentOtp(account, { verificationToken, publicKey, clientSignature }) {
  const { sessionProfileId } = account;
  if (!sessionProfileId) throw new Error('turnkey_otp_session_profile_required');
  const expectedScope = wormTournamentSessionScope(account.solanaAddress);
  // Read the immutable profile through the child before Turnkey can register the browser key.
  const { sessionProfile } = await requestTournamentTurnkey(account, 'query/get_session_profile', {
    organizationId: account.suborgId,
    sessionProfileId,
  });
  if (sessionProfile?.sessionProfileId !== sessionProfileId || sessionProfile.scope !== expectedScope) {
    throw new Error('turnkey_otp_unexpected_session_scope');
  }
  const { session } = await submitOtp(account, 'otp_login', {
    verificationToken,
    publicKey,
    sessionProfileId,
    clientSignature: {
      scheme: SIGNATURE_SCHEME, publicKey, message: clientSignature.message, signature: clientSignature.signature,
    },
    expirationSeconds: '3600',
  });
  const claims = readTurnkeyJwtClaims(session);
  if (claims?.organization_id !== account.suborgId || claims.public_key !== publicKey
    || claims.session_profile_id !== sessionProfileId
    || !Number.isInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error('turnkey_otp_unexpected_session_identity');
  }
  if (claims.scope !== expectedScope) throw new Error('turnkey_otp_unexpected_session_scope');
  return session;
}

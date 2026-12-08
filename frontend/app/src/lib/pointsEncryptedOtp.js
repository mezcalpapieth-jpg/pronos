import { getClientSignatureMessageForLogin } from '@turnkey/core';
import { compressRawPublicKey, encryptOtpCodeToBundle } from '@turnkey/crypto';

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function proveEncryptedPointsOtp(
  { otpId, suborgId, email, code, otpEncryptionTargetBundle },
  { submit, encrypt = encryptOtpCodeToBundle, sessionPublicKey },
) {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  const rawPublicKey = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  const publicKey = toHex(compressRawPublicKey(new Uint8Array(rawPublicKey)));

  const request = { otpId, suborgId, email, publicKey };
  const encryptedOtpBundle = await encrypt(code, otpEncryptionTargetBundle, publicKey);
  let verifyingCode = true;
  try {
    const { verificationToken } = await submit({ ...request, encryptedOtpBundle });
    verifyingCode = false;
    if (typeof verificationToken !== 'string' || !verificationToken) {
      throw new Error('Missing verification token');
    }

    const { message, publicKey: verificationPublicKey } = getClientSignatureMessageForLogin({
      verificationToken,
      sessionPublicKey,
    });
    if (verificationPublicKey !== publicKey) throw new Error('Unexpected verification key');

    // Web Crypto supplies compact r || s, as required for the OTP client signature.
    const bytes = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.privateKey,
      new TextEncoder().encode(message),
    );
    const data = await submit({
      ...request,
      verificationToken,
      clientSignature: {
        scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
        publicKey,
        message,
        signature: toHex(bytes),
      },
    });
    return { data, keyPair };
  } catch (error) {
    if (verifyingCode && error.code) throw error;
    // A verified code (including a response lost in transit) may have consumed the challenge.
    throw new Error('tournament_otp_challenge_invalid');
  }
}

export async function completeEncryptedPointsOtp(input, { idb, ...options }) {
  const { data, keyPair } = await proveEncryptedPointsOtp(input, options);
  try {
    await idb.resetKeyPair(keyPair);
    await idb.loginWithSession(data.session);
    return data;
  } catch {
    throw new Error('tournament_otp_challenge_invalid');
  }
}

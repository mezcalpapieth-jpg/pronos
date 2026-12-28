const ENDPOINT = '/api/worm-storefront-admin';

export async function encryptStaffOtp(code, otpEncryptionTargetBundle) {
  const { compressRawPublicKey, encryptOtpCodeToBundle } = await import('@turnkey/crypto');
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const raw = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  const compressed = compressRawPublicKey(new Uint8Array(raw));
  const publicKey = Array.from(compressed, byte => byte.toString(16).padStart(2, '0')).join('');
  const encryptedOtpBundle = await encryptOtpCodeToBundle(code, otpEncryptionTargetBundle, publicKey);
  return { publicKey, encryptedOtpBundle };
}

export async function storefrontAdminRequest({ view, action, signal, ...payload } = {}) {
  const url = view ? `${ENDPOINT}?${new URLSearchParams({ view, ...payload })}` : ENDPOINT;
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    ...(action && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || (action && body.ok !== true)) {
    throw Object.assign(new Error('Storefront admin request failed'), { status: response.status });
  }
  return body;
}

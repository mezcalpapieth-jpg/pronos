import assert from 'node:assert/strict';
import test from 'node:test';
import { completeEncryptedPointsOtp, proveEncryptedPointsOtp } from './pointsEncryptedOtp.js';

const challenge = {
  otpId: 'otp-fixture',
  suborgId: 'child-fixture',
  email: 'buyer@example.net',
  code: '987654',
  otpEncryptionTargetBundle: 'public-target-fixture',
};

function verificationToken(publicKey) {
  const claims = { id: 'token-fixture', public_key: publicKey };
  return `fixture.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
}

function browserKeyStore() {
  let pair;
  let publicKey = 'existing-public-key';
  let resets = 0;
  let session;
  return {
    async resetKeyPair(newPair) {
      pair = newPair;
      resets += 1;
      const raw = Buffer.from(await crypto.subtle.exportKey('raw', newPair.publicKey));
      publicKey = `0${2 + (raw.at(-1) & 1)}${raw.subarray(1, 33).toString('hex')}`;
    },
    getPublicKey: () => publicKey,
    getPair: () => pair,
    getResets: () => resets,
    getSession: () => session,
    async loginWithSession(value) { session = value; },
  };
}

test('encrypted OTP binds both requests and the login proof to one browser key', async () => {
  const idb = browserKeyStore();
  const requests = [];
  const response = await completeEncryptedPointsOtp(challenge, {
    idb,
    encrypt: async (code, target, publicKey) => {
      assert.equal(code, challenge.code);
      assert.equal(target, challenge.otpEncryptionTargetBundle);
      assert.match(publicKey, /^0[23][a-f0-9]{64}$/);
      assert.equal(idb.getPublicKey(), 'existing-public-key');
      return 'encrypted-fixture';
    },
    submit: async request => {
      requests.push(request);
      assert.equal(idb.getResets(), 0);
      return requests.length === 1
        ? { verificationToken: verificationToken(request.publicKey) }
        : { session: 'session-fixture' };
    },
  });

  const publicKey = idb.getPublicKey();
  const identity = { otpId: challenge.otpId, suborgId: challenge.suborgId, email: challenge.email, publicKey };
  assert.equal(idb.getResets(), 1);
  assert.equal(idb.getPair().privateKey.extractable, false);
  assert.deepEqual(requests[0], { ...identity, encryptedOtpBundle: 'encrypted-fixture' });
  const message = JSON.stringify({ login: { publicKey }, tokenId: 'token-fixture', type: 'USAGE_TYPE_LOGIN' });
  const signature = requests[1]?.clientSignature?.signature;
  assert.match(signature, /^[a-f0-9]{128}$/);
  assert.deepEqual(requests[1], {
    ...identity,
    verificationToken: verificationToken(publicKey),
    clientSignature: {
      scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
      publicKey,
      message,
      signature,
    },
  });
  assert.equal(await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    idb.getPair().publicKey,
    Buffer.from(signature, 'hex'),
    new TextEncoder().encode(message),
  ), true);
  assert.deepEqual(response, { session: 'session-fixture' });
  assert.equal(idb.getSession(), 'session-fixture');
});

test('encrypted OTP refuses to send login proof for a token bound to another key', async () => {
  const idb = browserKeyStore();
  let submissions = 0;
  await assert.rejects(completeEncryptedPointsOtp(challenge, {
    idb,
    encrypt: async () => 'encrypted-fixture',
    submit: async () => {
      submissions += 1;
      return { verificationToken: verificationToken('other-key') };
    },
  }), /tournament_otp_challenge_invalid/);
  assert.equal(submissions, 1);
  assert.equal(idb.getResets(), 0);
});

test('wallet enrollment verifies with a browser key and approves only the provided setup session key', async () => {
  const sessionPublicKey = `02${'a'.repeat(64)}`;
  const requests = [];
  const approval = { ok: true, solanaAddress: '11111111111111111111111111111111' };
  const { data, keyPair } = await proveEncryptedPointsOtp(challenge, {
    sessionPublicKey,
    encrypt: async (code, target, publicKey) => {
      assert.equal(code, challenge.code);
      assert.equal(target, challenge.otpEncryptionTargetBundle);
      assert.notEqual(publicKey, sessionPublicKey);
      return 'encrypted-fixture';
    },
    submit: async request => {
      requests.push(request);
      return request.encryptedOtpBundle
        ? { verificationToken: verificationToken(request.publicKey) }
        : approval;
    },
  });

  const [verification, confirmation] = requests;
  assert.equal(verification.encryptedOtpBundle, 'encrypted-fixture');
  assert.equal(confirmation.publicKey, verification.publicKey);
  assert.equal(confirmation.clientSignature.publicKey, verification.publicKey);
  assert.deepEqual(JSON.parse(confirmation.clientSignature.message), {
    login: { publicKey: sessionPublicKey },
    tokenId: 'token-fixture',
    type: 'USAGE_TYPE_LOGIN',
  });
  assert.equal(await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    keyPair.publicKey,
    Buffer.from(confirmation.clientSignature.signature, 'hex'),
    new TextEncoder().encode(confirmation.clientSignature.message),
  ), true);
  assert.equal(keyPair.privateKey.extractable, false);
  assert.deepEqual(data, approval);
});

test('encrypted OTP preserves the wrong-code retry and restarts a stale or interrupted challenge', async () => {
  const invalidCode = Object.assign(new Error('Invalid code'), { code: 'invalid_code' });
  const staleChallenge = Object.assign(new Error('Stale challenge'), { code: 'tournament_otp_challenge_invalid' });
  for (const [failure, expected] of [
    [invalidCode, invalidCode],
    [staleChallenge, staleChallenge],
    [new TypeError('Network interrupted'), /tournament_otp_challenge_invalid/],
  ]) {
    const idb = browserKeyStore();
    await assert.rejects(completeEncryptedPointsOtp(challenge, {
      idb,
      encrypt: async () => 'encrypted-fixture',
      submit: async () => { throw failure; },
    }), expected);
    assert.equal(idb.getResets(), 0);
    assert.equal(idb.getPublicKey(), 'existing-public-key');
  }
});

test('encrypted OTP requests a new code when verified login fails', async () => {
  const idb = browserKeyStore();
  await assert.rejects(completeEncryptedPointsOtp(challenge, {
    idb,
    encrypt: async () => 'encrypted-fixture',
    submit: async request => {
      if (request.encryptedOtpBundle) return { verificationToken: verificationToken(request.publicKey) };
      throw Object.assign(new Error('Unavailable'), { code: 'session_failed' });
    },
  }), /tournament_otp_challenge_invalid/);
  assert.equal(idb.getResets(), 0);
  assert.equal(idb.getPublicKey(), 'existing-public-key');
  assert.equal(idb.getSession(), undefined);
});

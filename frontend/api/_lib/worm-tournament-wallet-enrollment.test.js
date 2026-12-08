import assert from 'node:assert/strict';
import { createECDH, createPrivateKey, randomBytes, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import bs58 from 'bs58';
import {
  beginSolanaWalletEnrollment, finishSolanaWalletEnrollment, SOLANA_WALLET_ENROLLMENT_PURPOSE as purpose,
} from './worm-tournament-wallet-enrollment.js';

const host = 'pronos-git-worm-tournament-team.vercel.app';
const origin = `https://${host}`;
const headers = { host, origin, referer: `${origin}/solana` };
const scope = "activity.type == 'ACTIVITY_TYPE_CREATE_WALLET_ACCOUNTS'";
const walletPath = "m/44'/501'/0'/0'";
const jwt = claims => `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

function fixture() {
  const broker = createECDH('prime256v1');
  broker.generateKeys();
  const accounts = ['fran@pronos.io', 'simon@pronos.io'].map(email => ({
    email,
    ownerUserId: randomUUID(),
    suborgId: randomUUID(),
    walletId: randomUUID(),
    ethereumAddress: `0x${randomBytes(20).toString('hex')}`,
  }));
  const config = {
    parentOrgId: randomUUID(), profileId: randomUUID(),
    apiPublicKey: broker.getPublicKey('hex', 'compressed'), apiPrivateKey: broker.getPrivateKey('hex').padStart(64, '0'),
    cookieKey: randomBytes(32).toString('hex'),
    accounts,
  };
  return {
    config,
    env: {
      VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament',
      VERCEL_BRANCH_URL: host, VERCEL_URL: 'pronos-hash-team.vercel.app',
      WORM_TOURNAMENT_TURNKEY_ENROLLMENT_ENABLED: 'true',
      WORM_TOURNAMENT_TURNKEY_ENROLLMENT: JSON.stringify(config),
    },
  };
}

async function send(handler, body, env, options = {}) {
  const req = { body: { purpose, ...body }, headers: { ...headers, ...options.headers } };
  const responseHeaders = {};
  const res = {
    getHeader: name => responseHeaders[name.toLowerCase()],
    setHeader: (name, value) => (responseHeaders[name.toLowerCase()] = value),
    status: code => { res.code = code; return res; },
    json: value => (res.body = value),
  };
  await handler(req, res, env);
  const setCookie = responseHeaders['set-cookie'];
  return { code: res.code, body: res.body, cookie: Array.isArray(setCookie) ? setCookie[0] : setCookie };
}

function browserProof(token, sessionPublicKey, owner, publicKey) {
  const uncompressed = owner.getPublicKey();
  const privateKey = createPrivateKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256',
    d: Buffer.from(owner.getPrivateKey('hex').padStart(64, '0'), 'hex').toString('base64url'),
    x: uncompressed.subarray(1, 33).toString('base64url'),
    y: uncompressed.subarray(33).toString('base64url'),
  } });
  const { id } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const message = JSON.stringify({ login: { publicKey: sessionPublicKey }, tokenId: id, type: 'USAGE_TYPE_LOGIN' });
  return { scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256', publicKey, message,
    signature: sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('hex') };
}

test('wallet enrollment is off by default and restricted to a same-origin Solana preview', async (t) => {
  const { env, config } = fixture();
  const email = config.accounts[0].email;
  t.mock.method(globalThis, 'fetch', () => { throw new Error('ineligible requests must not call Turnkey'); });
  const disabled = await send(beginSolanaWalletEnrollment, { email }, { ...env, WORM_TOURNAMENT_TURNKEY_ENROLLMENT_ENABLED: undefined });
  assert.equal(disabled.code, 503);
  const production = await send(beginSolanaWalletEnrollment, { email }, { ...env, VERCEL_ENV: 'production' });
  assert.equal(production.code, 404);
  const points = await send(beginSolanaWalletEnrollment, { email }, env, { headers: { referer: `${origin}/points` } });
  assert.equal(points.code, 404);
  const reusedSecret = await send(beginSolanaWalletEnrollment, { email }, { ...env, TURNKEY_AUTH_API_PUBLIC_KEY: config.apiPublicKey });
  assert.equal(reusedSecret.code, 503);
  const outsider = await send(beginSolanaWalletEnrollment, { email: 'outsider@example.invalid' }, env);
  assert.equal(outsider.code, 403);
});

test('owner OTP and browser approval create only the canonical account without returning an owner session', async (t) => {
  const { env, config } = fixture();
  const [account, other] = config.accounts;
  const owner = createECDH('prime256v1');
  owner.generateKeys();
  const publicKey = owner.getPublicKey('hex', 'compressed');
  const solanaAddress = bs58.encode(randomBytes(32));
  const otpId = randomUUID();
  const proofClaims = { id: randomUUID(), contact: account.email, public_key: publicKey };
  const verificationToken = jwt(proofClaims);
  const calls = [];
  let scopedKey;
  let created = false;

  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const body = JSON.parse(request.body);
    const stamp = JSON.parse(Buffer.from(request.headers['X-Stamp'], 'base64url').toString());
    const endpoint = new URL(url).pathname.split('/').at(-1);
    calls.push(endpoint);
    assert.equal(stamp.publicKey, endpoint === 'create_wallet_accounts' ? scopedKey : config.apiPublicKey);
    const response = value => new Response(JSON.stringify(value), { status: 200 });
    const result = result => response({ activity: {
      status: 'ACTIVITY_STATUS_COMPLETED', type: body.type, organizationId: body.organizationId, result,
    } });
    switch (endpoint) {
      case 'get_session_profile':
        assert.equal(body.organizationId, config.parentOrgId);
        return response({ sessionProfile: { sessionProfileId: config.profileId, scope } });
      case 'list_wallet_accounts': {
        assert.equal(body.organizationId, account.suborgId);
        assert.equal(body.walletId, account.walletId);
        const identity = { organizationId: account.suborgId, walletId: account.walletId };
        const accounts = [{ ...identity, addressFormat: 'ADDRESS_FORMAT_ETHEREUM', address: account.ethereumAddress }];
        if (created) accounts.push({ ...identity, path: walletPath, addressFormat: 'ADDRESS_FORMAT_SOLANA',
          curve: 'CURVE_ED25519', pathFormat: 'PATH_FORMAT_BIP32', address: solanaAddress });
        return response({ accounts });
      }
      case 'init_otp':
        assert.equal(body.organizationId, config.parentOrgId);
        assert.equal(body.parameters.contact, account.email);
        return result({ initOtpResultV2: { otpId, otpEncryptionTargetBundle: 'provider-otp-target' } });
      case 'verify_otp':
        assert.equal(body.organizationId, config.parentOrgId);
        return result({ verifyOtpResult: { verificationToken } });
      case 'otp_login':
        assert.equal(body.organizationId, account.suborgId);
        assert.equal(body.parameters.publicKey, scopedKey);
        assert.equal(body.parameters.clientSignature.publicKey, publicKey);
        assert.equal(body.parameters.sessionProfileId, config.profileId);
        assert.equal(body.parameters.invalidateExisting, false);
        return result({ otpLoginResult: { session: jwt({
          organization_id: account.suborgId, user_id: account.ownerUserId, public_key: scopedKey,
          session_profile_id: config.profileId, scope, exp: Math.floor(Date.now() / 1000) + 60,
        }) } });
      case 'create_wallet_accounts':
        assert.equal(body.organizationId, account.suborgId);
        assert.deepEqual(body.parameters, { walletId: account.walletId, accounts: [{
          curve: 'CURVE_ED25519', pathFormat: 'PATH_FORMAT_BIP32', path: walletPath, addressFormat: 'ADDRESS_FORMAT_SOLANA',
        }], persist: true });
        created = true;
        return result({ createWalletAccountsResult: { addresses: [solanaAddress] } });
      default:
        assert.fail(`unexpected endpoint: ${endpoint}`);
    }
  });

  const init = await send(beginSolanaWalletEnrollment, { email: account.email }, env);
  scopedKey = init.body.enrollmentPublicKey;
  assert.equal(init.code, 200);
  assert.match(init.cookie, /Path=\/solana\/api\/points\/auth\/verify-otp;.*HttpOnly; SameSite=Strict; Secure/);
  assert.deepEqual(Object.keys(init.body), ['otpId', 'suborgId', 'otpEncryptionTargetBundle', 'enrollmentPublicKey']);
  assert.notEqual(scopedKey, publicKey);
  const base = { otpId, email: account.email, suborgId: account.suborgId, publicKey };
  const verifyInput = { ...base, encryptedOtpBundle: 'ciphertext' };
  const browserCookie = { headers: { cookie: init.cookie.split(';')[0] } };
  const mixed = await send(finishSolanaWalletEnrollment, { ...verifyInput, email: other.email, suborgId: other.suborgId }, env, browserCookie);
  assert.equal(mixed.code, 403);
  const code = await send(finishSolanaWalletEnrollment, verifyInput, env, browserCookie);
  assert.equal(code.code, 200);
  assert.deepEqual(code.body, { verificationToken });
  const verifiedCookie = { headers: { cookie: code.cookie.split(';')[0] } };
  const wrongKey = owner.getPublicKey('hex', 'compressed');
  const invalid = await send(finishSolanaWalletEnrollment, {
    ...base, verificationToken, clientSignature: browserProof(verificationToken, wrongKey, owner, publicKey),
  }, env, verifiedCookie);
  assert.equal(invalid.code, 403);
  assert.equal(calls.includes('otp_login'), false);

  const consent = { ...base, verificationToken, clientSignature: browserProof(verificationToken, scopedKey, owner, publicKey) };
  const finished = await send(finishSolanaWalletEnrollment, consent, env, verifiedCookie);
  assert.equal(finished.code, 200);
  assert.deepEqual(finished.body, { ok: true, solanaAddress });
  assert.match(finished.cookie, /Max-Age=0/);
  // A retry only re-reads the exact existing wallet and never mints more permissions.
  const repeated = await send(finishSolanaWalletEnrollment, consent, env, verifiedCookie);
  assert.deepEqual(repeated.body, { ok: true, solanaAddress });
  assert.equal(calls.filter(operation => operation === 'otp_login').length, 1);
  assert.equal(calls.filter(operation => operation === 'create_wallet_accounts').length, 1);
});

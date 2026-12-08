import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import {
  createSessionToken, readSession, setSessionCookie, clearSessionCookie, verifySessionToken,
} from '../../_lib/session.js';
import { ensurePointsRiskDevice } from '../../_lib/points-risk.js';
import {
  bindWormTournamentOtp, isWormTournamentTurnkeyPilot, resolveWormTournamentAccount, verifyWormTournamentOtpBinding,
} from '../../_lib/worm-tournament-turnkey-auth.js';

const firstEmail = 'tournament-one@example.invalid';
const secondEmail = 'tournament-two@example.invalid';
const account = 'df573d29-c81d-4088-ad66-ad1211c504df';
const accountB = 'b3083cd1-a449-4fd5-8fda-4fc9331042d7';
const parent = 'c3193d1a-e893-410f-8a3c-eac23ea2d203';
const walletAddress = '0x' + '1'.repeat(40);
const CONFIG = 'WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS';

function keypair() {
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  return { apiPublicKey: curve.getPublicKey('hex', 'compressed'), apiPrivateKey: curve.getPrivateKey('hex').padStart(64, '0') };
}

const accounts = [
  { email: ` ${firstEmail.toUpperCase()} `, suborgId: account, walletAddress, ...keypair() },
  { email: secondEmail, suborgId: accountB, walletAddress: '0x' + '2'.repeat(40), ...keypair() },
];
const env = {
  VERCEL_GIT_COMMIT_REF: 'worm-tournament', VERCEL_ENV: 'preview', TURNKEY_ORGANIZATION_ID: parent,
  [CONFIG]: JSON.stringify(accounts), POINTS_SESSION_SECRET: 'tournament-otp-only-unit-fixture',
};

function response() {
  return {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function withEnv(t, settings) {
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function jwt(claims) {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
}

test('require two distinct configured sub-organizations, users, wallets and credential pairs', () => {
  assert.equal(resolveWormTournamentAccount(` ${firstEmail.toUpperCase()} `, env).account.suborgId, account);
  assert.equal(resolveWormTournamentAccount(secondEmail, env).account.suborgId, accountB);
  assert.equal(resolveWormTournamentAccount('tournament-one+extra@example.invalid', env).status, 403);
  const invalid = [null, [], [accounts[0]], [...accounts, accounts[0]], [accounts[0], accounts[0]]];
  for (const field of Object.keys(accounts[0])) {
    invalid.push([accounts[0], { ...accounts[1], [field]: accounts[0][field] }]);
  }
  invalid.push([accounts[0], { ...accounts[1], suborgId: parent }]);
  for (const config of invalid) {
    assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, [CONFIG]: JSON.stringify(config) }).status, 503);
  }
  assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, [CONFIG]: '[' }).status, 503);
  assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, POINTS_SESSION_SECRET: '' }).status, 503);
});

test('tournament deployment hints block legacy auth when Preview Git metadata is missing', () => {
  for (const settings of [
    { ...env, VERCEL_GIT_COMMIT_REF: undefined },
    { WORM_REDIS_NAMESPACE: 'pronos-worm-tournament' },
    { ...env, VERCEL_ENV: 'production' },
  ]) {
    assert.equal(isWormTournamentTurnkeyPilot(settings), true);
    assert.equal(resolveWormTournamentAccount(firstEmail, settings).status, 503);
  }
  assert.equal(isWormTournamentTurnkeyPilot({ VERCEL_GIT_COMMIT_REF: 'worm', WORM_REDIS_NAMESPACE: 'pronos-worm' }), false);
});

test('OTP cookies bind the approved email, OTP, child and second-step browser proof', () => {
  const res = response();
  const now = 1_798_000_000_000;
  const challenge = { email: firstEmail, suborgId: account, otpId: 'approved-otp' };
  const bind = { ...challenge, publicKey: 'key', verificationToken: 'issued-token' };
  bindWormTournamentOtp(res, bind, { env, now });
  const cookie = res.headers['Set-Cookie'];
  assert.match(cookie, /Path=\/solana\/api\/points\/auth\/verify-otp; Max-Age=180; HttpOnly; SameSite=Strict; Secure/);
  assert.ok(!cookie.includes(firstEmail));
  const req = { headers: { cookie: cookie.split(';')[0] } };
  assert.equal(verifyWormTournamentOtpBinding(req, bind, { env, now }), true);
  assert.equal(verifyWormTournamentOtpBinding(req, bind, { env, now: now + 180_000 }), false);
  assert.equal(verifyWormTournamentOtpBinding(req, challenge, { env, now }), false);
  for (const change of [{ email: secondEmail }, { suborgId: accountB }, { otpId: 'other-otp' },
    { publicKey: 'other-key' }, { verificationToken: 'other-token' }]) {
    assert.equal(verifyWormTournamentOtpBinding(req, { ...bind, ...change }, { env, now }), false);
  }
});

test('a session is invalid after the configured child changes or the address is removed', t => {
  withEnv(t, env);
  const old = createSessionToken({ suborgId: account, email: firstEmail, username: 'test_user' });
  assert.equal(verifySessionToken(old).email, firstEmail);
  process.env[CONFIG] = JSON.stringify([{ ...accounts[0], suborgId: parent.replace(/^c/, 'd') }, accounts[1]]);
  assert.equal(verifySessionToken(old), null);
  process.env[CONFIG] = JSON.stringify([{ ...accounts[0], email: 'third@example.invalid' }, accounts[1]]);
  assert.equal(verifySessionToken(old), null);
  process.env.VERCEL_GIT_COMMIT_REF = 'worm';
  delete process.env[CONFIG];
  assert.equal(verifySessionToken(old), null);
});

test('the Solana and Pointbreak cookies and tokens stay independent on the same origin', t => {
  withEnv(t, env);
  const claims = { suborgId: account, email: firstEmail, username: 'test_user' };
  const solanaToken = createSessionToken(claims);
  const solana = response();
  setSessionCookie(solana, solanaToken);
  assert.match(solana.headers['Set-Cookie'], /^pronos_solana_session=.+; Path=\/solana;/);
  assert.doesNotMatch(solana.headers['Set-Cookie'], /Domain=/);

  process.env.VERCEL_GIT_COMMIT_REF = 'pointbreak';
  delete process.env[CONFIG];
  const pointsToken = createSessionToken(claims);
  const points = response();
  setSessionCookie(points, pointsToken);
  ensurePointsRiskDevice({ headers: {} }, points);
  const [pointsSession, pointsDevice] = points.headers['Set-Cookie'].map(cookie => cookie.split(';')[0]);
  const combined = { headers: { cookie: [pointsSession, pointsDevice, `pronos_solana_session=${solanaToken}`].join('; ') } };
  assert.equal(verifySessionToken(solanaToken), null);
  assert.equal(readSession(combined).aud, undefined);

  Object.assign(process.env, env);
  assert.equal(verifySessionToken(pointsToken), null);
  assert.equal(readSession({ headers: { cookie: pointsSession } }), null);
  assert.equal(readSession(combined).aud, 'pronos.solana.devnet');
  const loggedOut = response();
  clearSessionCookie(loggedOut);
  const device = ensurePointsRiskDevice(combined, loggedOut);
  assert.equal(device.issued, true);
  assert.match(loggedOut.headers['Set-Cookie'][0], /^pronos_solana_session=; Path=\/solana; Max-Age=0;/);
  assert.match(loggedOut.headers['Set-Cookie'][1], /^pronos_solana_risk_device=.+; Path=\/solana;/);
  assert.equal(readSession({ headers: { cookie: 'foreign=%EE; ' + solana.headers['Set-Cookie'].split(';')[0] } }).sub, account);
});

test('only the configured child signs all encrypted OTP steps and a valid login sets the scoped Solana cookie', async t => {
  withEnv(t, { ...env, DATABASE_URL: 'postgresql://test:test@pg.neon.test/points' });
  const publicKey = keypair().apiPublicKey;
  const verificationToken = jwt({ id: 'proof-1', contact: firstEmail, public_key: publicKey });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const session = jwt({ organization_id: account, public_key: publicKey, exp });
  const clientSignature = {
    scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256', publicKey,
    message: JSON.stringify({ login: { publicKey }, tokenId: 'proof-1', type: 'USAGE_TYPE_LOGIN' }),
    signature: '01'.repeat(64),
  };
  const operations = [];
  let verifyResult = verificationToken;
  let loginResult = session;
  let profileWallet = walletAddress;

  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    const body = JSON.parse(options.body);
    if (url.hostname.endsWith('.neon.test')) {
      const row = /INSERT INTO points_users/i.test(body.query)
        ? { username: 'test_user', wallet_address: profileWallet }
        : { ok: 't' };
      if (row.username) {
        assert.deepEqual(body.params.slice(0, 3), [account, walletAddress, firstEmail]);
        operations.push('points_users');
      }
      return Response.json({
        fields: Object.keys(row).map(name => ({ name, dataTypeID: 25 })),
        rows: [Object.values(row)],
      });
    }
    assert.equal(url.origin, 'https://api.turnkey.com');
    assert.equal(body.organizationId, account);
    const stamp = JSON.parse(Buffer.from(options.headers['X-Stamp'], 'base64url'));
    assert.equal(stamp.publicKey, accounts[0].apiPublicKey);
    const operation = url.pathname.split('/').at(-1);
    operations.push(operation);
    let result;
    switch (operation) {
      case 'init_otp':
        assert.equal(body.type, 'ACTIVITY_TYPE_INIT_OTP_V3');
        assert.equal(body.parameters.contact, firstEmail);
        result = { initOtpResultV2: { otpId: 'approved-otp', otpEncryptionTargetBundle: 'public-target' } };
        break;
      case 'verify_otp':
        assert.equal(body.type, 'ACTIVITY_TYPE_VERIFY_OTP_V2');
        assert.equal(body.parameters.encryptedOtpBundle, 'encrypted-proof-only');
        assert.ok(!('code' in body.parameters));
        result = { verifyOtpResult: { verificationToken: verifyResult } };
        break;
      case 'otp_login':
        assert.equal(body.type, 'ACTIVITY_TYPE_OTP_LOGIN_V2');
        assert.equal(body.parameters.verificationToken, verificationToken);
        assert.deepEqual(body.parameters.clientSignature, clientSignature);
        result = { otpLoginResult: { session: loginResult } };
        break;
      default:
        assert.fail(`Unexpected child or parent operation ${operation}`);
    }
    return Response.json({ activity: { status: 'ACTIVITY_STATUS_COMPLETED', type: body.type, organizationId: account, result } });
  });

  const { default: init } = await import('./init-otp.js');
  const { default: verify } = await import('./verify-otp.js');
  let requestId = 0;
  async function send(handler, body, cookie) {
    const res = response();
    await handler({ method: 'POST', headers: { 'x-forwarded-for': '192.0.2.' + ++requestId, cookie }, body }, res);
    return res;
  }
  const input = { email: firstEmail, otpId: 'approved-otp', suborgId: account, publicKey };
  const proof = { ...input, encryptedOtpBundle: 'encrypted-proof-only' };
  const login = { ...input, verificationToken, clientSignature };

  assert.equal((await send(init, { email: 'unlisted@example.invalid' })).code, 403);
  assert.equal((await send(verify, { ...proof, email: secondEmail })).code, 403);
  assert.equal((await send(verify, { ...proof, code: '123456' })).code, 400);
  assert.equal((await send(verify, proof)).body.error, 'tournament_otp_challenge_invalid');
  process.env[CONFIG] = '[]';
  assert.equal((await send(init, { email: firstEmail })).code, 503);
  assert.equal((await send(verify, proof)).code, 503);
  process.env[CONFIG] = env[CONFIG];
  assert.deepEqual(operations, []);

  const started = await send(init, { email: firstEmail });
  assert.deepEqual(started.body, { otpId: 'approved-otp', suborgId: account, otpEncryptionTargetBundle: 'public-target' });
  const initialCookie = started.headers['Set-Cookie'].split(';')[0];
  assert.equal((await send(verify, { ...proof, suborgId: accountB }, initialCookie)).code, 403);
  assert.equal((await send(verify, login, initialCookie)).code, 403);
  verifyResult = jwt({ id: 'proof-1', contact: secondEmail, public_key: publicKey });
  assert.equal((await send(verify, proof, initialCookie)).code, 502);
  verifyResult = verificationToken;
  const verified = await send(verify, proof, initialCookie);
  assert.deepEqual(verified.body, { verificationToken });
  const verifiedCookie = verified.headers['Set-Cookie'].split(';')[0];
  assert.equal((await send(verify, { ...login, verificationToken: jwt({ id: 'proof-1', contact: secondEmail, public_key: publicKey }) }, verifiedCookie)).code, 403);
  assert.equal((await send(verify, { ...login, clientSignature: { ...clientSignature, message: 'other-message' } }, verifiedCookie)).code, 400);

  loginResult = jwt({ organization_id: accountB, public_key: publicKey, exp });
  assert.equal((await send(verify, login, verifiedCookie)).code, 502);
  loginResult = session;
  profileWallet = accounts[1].walletAddress;
  const staleProfile = await send(verify, login, verifiedCookie);
  assert.equal(staleProfile.code, 409);
  assert.equal(staleProfile.headers['Set-Cookie'], undefined);
  profileWallet = walletAddress;
  const signedIn = await send(verify, login, verifiedCookie);
  assert.equal(signedIn.code, 200);
  assert.equal(signedIn.body.session, session);
  assert.deepEqual(operations, ['init_otp', 'verify_otp', 'verify_otp', 'otp_login', 'otp_login', 'points_users', 'otp_login', 'points_users']);
  const signedCookie = signedIn.headers['Set-Cookie'].find(entry => entry.startsWith('pronos_solana_session='));
  const claims = verifySessionToken(signedCookie.split(';')[0].split('=')[1]);
  assert.equal(claims.email, firstEmail);
  assert.equal(claims.sub, account);
  assert.ok(signedIn.headers['Set-Cookie'].some(entry =>
    entry.startsWith('pronos_worm_tournament_otp=;') && entry.includes('Max-Age=0')));
});

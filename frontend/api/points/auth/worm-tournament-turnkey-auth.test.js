import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import bs58 from 'bs58';
import {
  createSessionToken, readSession, setSessionCookie, clearSessionCookie, verifySessionToken,
} from '../../_lib/session.js';
import { ensurePointsRiskDevice } from '../../_lib/points-risk.js';
import {
  bindWormTournamentOtp, isWormTournamentTurnkeyPilot, resolveWormTournamentAccount, verifyWormTournamentOtpBinding,
  wormTournamentSessionScope,
} from '../../_lib/worm-tournament-turnkey-auth.js';
import { logInTournamentOtp } from '../../_lib/worm-tournament-turnkey-otp.js';

const firstEmail = 'tournament-one@example.invalid';
const secondEmail = 'tournament-two@example.invalid';
const account = 'df573d29-c81d-4088-ad66-ad1211c504df';
const accountB = 'b3083cd1-a449-4fd5-8fda-4fc9331042d7';
const parent = 'c3193d1a-e893-410f-8a3c-eac23ea2d203';
const walletAddress = '0x' + '1'.repeat(40);
const solanaAddress = bs58.encode(Buffer.alloc(32, 1));
const solanaAddressB = bs58.encode(Buffer.alloc(32, 2));
const sessionProfileId = 'c8c39a91-a023-4236-a98b-2f97a092797d';
const sessionProfileIdB = '602d98c2-9eea-4015-92b4-b028bee1d677';
const CONFIG = 'WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS';

function keypair() {
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  return { apiPublicKey: curve.getPublicKey('hex', 'compressed'), apiPrivateKey: curve.getPrivateKey('hex').padStart(64, '0') };
}

const accounts = [
  { email: ` ${firstEmail.toUpperCase()} `, suborgId: account, walletAddress, solanaAddress, sessionProfileId, ...keypair() },
  { email: secondEmail, suborgId: accountB, walletAddress: '0x' + '2'.repeat(40), solanaAddress: solanaAddressB,
    sessionProfileId: sessionProfileIdB, ...keypair() },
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
  const first = resolveWormTournamentAccount(` ${firstEmail.toUpperCase()} `, env).account;
  assert.equal(first.suborgId, account);
  assert.equal(first.solanaAddress, solanaAddress);
  assert.equal(first.sessionProfileId, sessionProfileId);
  assert.equal(resolveWormTournamentAccount(secondEmail, env).account.suborgId, accountB);
  assert.equal(resolveWormTournamentAccount('tournament-one+extra@example.invalid', env).status, 403);
  const invalid = [null, [], [accounts[0]], [...accounts, accounts[0]], [accounts[0], accounts[0]]];
  for (const field of Object.keys(accounts[0]).filter(field => field !== 'sessionProfileId')) {
    invalid.push([accounts[0], { ...accounts[1], [field]: accounts[0][field] }]);
  }
  for (const invalidFields of [
    { suborgId: parent }, { solanaAddress: undefined }, { solanaAddress: 'non-base58:address' },
    { solanaAddress: '1'.repeat(33) }, { sessionProfileId: undefined }, { sessionProfileId: 'unrestricted' },
    { sessionProfileId: [sessionProfileId] },
  ]) {
    invalid.push([accounts[0], { ...accounts[1], ...invalidFields }]);
  }
  for (const config of invalid) {
    assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, [CONFIG]: JSON.stringify(config) }).status, 503);
  }
  const sharedProfile = JSON.stringify([accounts[0], { ...accounts[1], sessionProfileId }]);
  assert.equal(resolveWormTournamentAccount(secondEmail, { ...env, [CONFIG]: sharedProfile }).account.sessionProfileId,
    sessionProfileId);
  assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, [CONFIG]: '[' }).status, 503);
  assert.equal(resolveWormTournamentAccount(firstEmail, { ...env, POINTS_SESSION_SECRET: '' }).status, 503);
});

test('a missing Turnkey session profile fails before any OTP login request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected Turnkey request'));
  await assert.rejects(logInTournamentOtp({}, {}), { message: 'turnkey_otp_session_profile_required' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('provisioning pins the signing activity, format, wallet and one instruction to the deployed program', () => {
  assert.equal(wormTournamentSessionScope(solanaAddress), [
    "activity.type == 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2'",
    "activity.params.type == 'TRANSACTION_TYPE_SOLANA'",
    `wallet_account.address == '${solanaAddress}'`,
    "solana.tx.version == 'LEGACY'",
    "solana.tx.instructions.count() == 1",
    "solana.tx.program_keys.all(program, program == 'FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ')",
  ].join(' && '));
  assert.throws(() => wormTournamentSessionScope("not-a-wallet' || true"), /invalid_solana_address/);
});

test('a session is never requested before the child verifies its exact provider profile', async t => {
  const scope = wormTournamentSessionScope(solanaAddress);
  let result;
  const fetch = t.mock.method(globalThis, 'fetch', (input, options) => {
    assert.equal(input, 'https://api.turnkey.com/public/v1/query/get_session_profile');
    assert.deepEqual(JSON.parse(options.body), { organizationId: account, sessionProfileId });
    const stamp = JSON.parse(Buffer.from(options.headers['X-Stamp'], 'base64url'));
    assert.equal(stamp.publicKey, accounts[0].apiPublicKey);
    return result;
  });
  for (const profile of [null, { sessionProfileId, scope: 'true' },
    { sessionProfileId, scope: wormTournamentSessionScope(solanaAddressB) },
    { sessionProfileId: sessionProfileIdB, scope }]) {
    result = Response.json({ sessionProfile: profile });
    await assert.rejects(logInTournamentOtp(accounts[0], {}), { message: 'turnkey_otp_unexpected_session_scope' });
  }
  result = Response.json({ message: 'Forbidden' }, { status: 403 });
  await assert.rejects(logInTournamentOtp(accounts[0], {}), { status: 403 });
  assert.equal(fetch.mock.callCount(), 5);
});

test('a scoped Turnkey session must be fresh, bound to the browser key and enforce the enrolled scope', async t => {
  const publicKey = keypair().apiPublicKey;
  const exp = Math.floor(Date.now() / 1000) + 60;
  const claims = { organization_id: account, public_key: publicKey, exp, session_profile_id: sessionProfileId,
    scope: wormTournamentSessionScope(solanaAddress) };
  const nowExpired = exp - 120;
  let session;
  t.mock.method(globalThis, 'fetch', input => {
    if (new URL(input).pathname === '/public/v1/query/get_session_profile') {
      return Response.json({ sessionProfile: { sessionProfileId, scope: claims.scope } });
    }
    return Response.json({
      activity: {
        status: 'ACTIVITY_STATUS_COMPLETED', type: 'ACTIVITY_TYPE_OTP_LOGIN_V2', organizationId: account,
        result: { otpLoginResult: { session } },
      },
    });
  });
  const input = { verificationToken: jwt({}), publicKey, clientSignature: { message: 'mock', signature: '01'.repeat(64) } };
  for (const invalid of [{ exp: nowExpired }, { public_key: keypair().apiPublicKey }]) {
    session = jwt({ ...claims, ...invalid });
    await assert.rejects(logInTournamentOtp(accounts[0], input), { message: 'turnkey_otp_unexpected_session_identity' });
  }
  for (const scope of [undefined, 'true', wormTournamentSessionScope(solanaAddressB)]) {
    session = jwt({ ...claims, scope });
    await assert.rejects(logInTournamentOtp(accounts[0], input), { message: 'turnkey_otp_unexpected_session_scope' });
  }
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
  const sessionClaims = { organization_id: account, public_key: publicKey, exp, session_profile_id: sessionProfileId,
    scope: wormTournamentSessionScope(solanaAddress) };
  const session = jwt(sessionClaims);
  const clientSignature = {
    scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256', publicKey,
    message: JSON.stringify({ login: { publicKey }, tokenId: 'proof-1', type: 'USAGE_TYPE_LOGIN' }),
    signature: '01'.repeat(64),
  };
  const operations = [];
  let verifyResult = verificationToken;
  let loginResult = session;
  let profileLookups = 0;
  let profileWallet = walletAddress;

  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    const body = JSON.parse(options.body);
    if (url.hostname.endsWith('.neon.test')) {
      let row = { ok: 't' };
      if (/INSERT INTO points_users/i.test(body.query)) {
        row = { username: 'test_user', wallet_address: profileWallet };
        assert.deepEqual(body.params.slice(0, 3), [account, walletAddress, firstEmail]);
        operations.push('points_users');
      } else if (/FROM points_users u/i.test(body.query)) {
        assert.deepEqual(body.params, [account]);
        row = { username: 'test_user', turnkey_sub_org_id: account, wallet_address: walletAddress, email: firstEmail };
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
    if (url.pathname === '/public/v1/query/get_session_profile') {
      assert.deepEqual(body, { organizationId: account, sessionProfileId });
      profileLookups++;
      return Response.json({ sessionProfile: { sessionProfileId, scope: sessionClaims.scope } });
    }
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
        assert.equal(profileLookups, operations.filter(entry => entry === 'otp_login').length);
        assert.equal(body.type, 'ACTIVITY_TYPE_OTP_LOGIN_V2');
        assert.equal(body.parameters.verificationToken, verificationToken);
        assert.deepEqual(body.parameters.clientSignature, clientSignature);
        assert.equal(body.parameters.sessionProfileId, sessionProfileId);
        assert.ok(!('invalidateExisting' in body.parameters));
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

  for (const invalidClaims of [
    { organization_id: accountB }, { session_profile_id: undefined }, { session_profile_id: sessionProfileIdB },
    { scope: 'true' },
  ]) {
    loginResult = jwt({ ...sessionClaims, ...invalidClaims });
    const rejected = await send(verify, login, verifiedCookie);
    assert.equal(rejected.code, 502);
    assert.equal(rejected.headers['Set-Cookie'], undefined);
  }
  loginResult = session;
  profileWallet = accounts[1].walletAddress;
  const staleProfile = await send(verify, login, verifiedCookie);
  assert.equal(staleProfile.code, 409);
  assert.equal(staleProfile.headers['Set-Cookie'], undefined);
  profileWallet = walletAddress;
  const signedIn = await send(verify, { ...login, sessionProfileId: sessionProfileIdB, invalidateExisting: true }, verifiedCookie);
  assert.equal(signedIn.code, 200);
  assert.equal(signedIn.body.session, session);
  assert.deepEqual(operations, ['init_otp', 'verify_otp', 'verify_otp', ...Array(5).fill('otp_login'),
    'points_users', 'otp_login', 'points_users']);
  const signedCookie = signedIn.headers['Set-Cookie'].find(entry => entry.startsWith('pronos_solana_session='));
  const claims = verifySessionToken(signedCookie.split(';')[0].split('=')[1]);
  assert.equal(claims.email, firstEmail);
  assert.equal(claims.sub, account);
  assert.ok(signedIn.headers['Set-Cookie'].some(entry =>
    entry.startsWith('pronos_worm_tournament_otp=;') && entry.includes('Max-Age=0')));

  const { default: me } = await import('./me.js');
  const pilotProfile = response();
  await me({ method: 'GET', headers: { cookie: signedCookie.split(';')[0] } }, pilotProfile);
  assert.equal(pilotProfile.body.authenticated, true);
  assert.equal(pilotProfile.body.solanaAddress, solanaAddress);
  assert.equal(pilotProfile.body.sessionProfileId, undefined);
  assert.equal(pilotProfile.body.apiPrivateKey, undefined);

  process.env.VERCEL_GIT_COMMIT_REF = 'pointbreak';
  delete process.env[CONFIG];
  const pointbreakCookie = response();
  setSessionCookie(pointbreakCookie, createSessionToken({ suborgId: account, email: firstEmail, username: 'test_user' }));
  const pointbreakProfile = response();
  await me({ method: 'GET', headers: { cookie: pointbreakCookie.headers['Set-Cookie'].split(';')[0] } }, pointbreakProfile);
  assert.equal(pointbreakProfile.body.authenticated, true);
  assert.equal(Object.hasOwn(pointbreakProfile.body, 'solanaAddress'), false);
});

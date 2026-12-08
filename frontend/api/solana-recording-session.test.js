import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';
import recordingSession from './solana-recording-session.js';

const host = 'pronos-git-worm-tournament-team.vercel.app';
const origin = `https://${host}`;
const fran = 'fran@pronos.io';
const simon = 'simon@pronos.io';
const code = `PronosA-${randomBytes(20).toString('hex')}`;
const otherCode = `PronosB-${randomBytes(20).toString('hex')}`;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament', VERCEL_BRANCH_URL: host,
  VERCEL_URL: 'pronos-build-team.vercel.app', WORM_SOLANA_RECORDING_DEMO: 'true',
  WORM_SOLANA_RECORDING_SECRET: randomBytes(32).toString('hex'),
  WORM_SOLANA_RECORDING_ADMIN_CODES: JSON.stringify({ [fran]: sha256(code), [simon]: sha256(otherCode) }),
};

function request({ body, cookie, headers = {}, deployment = env, ip = '192.0.2.1', method = body ? 'POST' : 'GET' } = {}) {
  const request = {
    method,
    body,
    headers: {
      host, referer: `${origin}/solana`, cookie, 'x-real-ip': ip,
      ...(method === 'POST' ? { origin, 'content-type': 'application/json' } : {}),
      ...headers,
    },
  };
  const responseHeaders = {};
  const res = {
    getHeader: name => responseHeaders[name.toLowerCase()],
    setHeader: (name, value) => (responseHeaders[name.toLowerCase()] = value),
    status: code => { res.code = code; return res; },
    json: value => (res.body = value),
  };
  recordingSession(request, res, deployment);
  const setCookie = responseHeaders['set-cookie'];
  return {
    code: res.code, body: res.body, setCookie, cookie: setCookie?.split(';')[0], responseHeaders,
  };
}

test('the simulated API is limited to the Solana route on the exact Worm tournament preview', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  assert.deepEqual(request().body, { enabled: true, session: null });
  assert.equal(request().responseHeaders['cache-control'], 'private, no-store');
  for (const deployment of [
    { ...env, WORM_SOLANA_RECORDING_DEMO: undefined },
    { ...env, VERCEL_ENV: 'production' },
    { ...env, VERCEL_GIT_COMMIT_REF: 'pointbreak' },
    { ...env, WORM_SOLANA_RECORDING_ADMIN_CODES: '{}' },
    { ...env, POINTS_SESSION_SECRET: env.WORM_SOLANA_RECORDING_SECRET },
  ]) assert.equal(request({ deployment }).code, 404);
  assert.equal(request({ headers: { referer: `${origin}/points` } }).code, 404);
  assert.equal(request({ headers: { host: 'pronos.io' } }).code, 404);
  assert.equal(request({ body: { action: 'login', email: 'guest@example.invalid' }, headers: { origin: 'https://other.invalid' } }).code, 403);
  for (const config of ['../vercel.json', '../../vercel.json']) {
    const file = new URL(config, import.meta.url);
    const { rewrites } = JSON.parse(await readFile(file, 'utf8'));
    assert.ok(rewrites.some(rule => rule.source.startsWith('/solana/api/') && rule.source.includes('solana-recording-session')));
  }
});

test('recording guests start at zero and cannot self-grant admin, funds, trades or withdrawals', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  const login = request({ body: { action: 'login', email: 'Guest@Example.invalid' } });
  assert.equal(login.code, 200);
  assert.deepEqual(login.body.session, {
    role: 'guest', email: 'guest@example.invalid', balanceMinor: 0, walletApproved: false, trade: null, withdrawal: null,
    deposit: null, fx: null, usdcBalance: null,
  });
  assert.match(login.setCookie, /^pronos_sol_recording=.*; Path=\/solana; Max-Age=28800; HttpOnly; Secure; SameSite=Strict$/);
  const approved = request({ body: { action: 'approve_wallet' }, cookie: login.cookie });
  assert.equal(approved.body.session.walletApproved, true);
  assert.equal(approved.body.session.balanceMinor, 0);
  for (const body of [
    { action: 'add_demo_funds' }, { action: 'reset' }, { action: 'buy', side: 'yes', amountMinor: 2500 },
    { action: 'withdraw_spei', amountMinor: 10000 },
  ]) assert.equal(request({ body, cookie: approved.cookie }).body.error, 'recording_admin_required');
  assert.equal(request({ body: { action: 'login', email: 'guest@example.invalid', code } }).code, 400);
  const tampered = login.cookie.replace(/\.[\w-]{43}$/, `.${'A'.repeat(43)}`);
  assert.equal(request({ cookie: tampered }).body.session, null);
  const moved = new URL('https://pronos-build-team.vercel.app/solana');
  assert.equal(request({ cookie: approved.cookie, headers: { host: moved.host, referer: moved.href } }).body.session, null);
});

test('each exact admin email requires its own case-sensitive code and produces a synthetic position', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  const req = (body, cookie) => request({ body, cookie, ip: '192.0.2.2' });
  assert.equal(req({ action: 'login', email: 'FRAN@PRONOS.IO' }).body.error, 'recording_code_required');
  assert.equal(req({ action: 'login', email: fran, code: code.toLowerCase() }).body.error, 'recording_invalid_code');
  assert.equal(req({ action: 'login', email: simon, code }).body.error, 'recording_invalid_code');
  const login = req({ action: 'login', email: fran, code });
  assert.deepEqual(login.body.session, { role: 'admin', email: fran, balanceMinor: 0, walletApproved: false, trade: null, withdrawal: null,
    deposit: null, fx: null, usdcBalance: null });
  assert.equal(req({ action: 'login', email: simon, code: otherCode }).body.session.role, 'admin');
  const stake = { action: 'buy', side: 'yes', amountMinor: 2500 };
  assert.equal(req(stake, login.cookie).body.error, 'recording_wallet_approval_required');
  const approved = req({ action: 'approve_wallet' }, login.cookie);
  assert.equal(req(stake, approved.cookie).body.error, 'recording_insufficient_demo_funds');
  const funded = req({ action: 'add_demo_funds' }, approved.cookie);
  assert.equal(funded.body.session.balanceMinor, 25000);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '19.6500', source: 'reference' });
  assert.deepEqual(funded.body.session.deposit, { amountMinor: 25000, usdc: '12.72' });
  assert.equal(funded.body.session.usdcBalance, '12.72');
  assert.equal(req({ ...stake, amountMinor: 2499 }, funded.cookie).body.error, 'recording_invalid_amount');
  assert.equal(req({ ...stake, marketId: 'other-market' }, funded.cookie).body.error, 'recording_invalid_input');
  const bought = req(stake, funded.cookie);
  assert.equal(bought.body.session.balanceMinor, 22500);
  const { id, ...trade } = bought.body.session.trade;
  assert.match(id, /^sim-/);
  assert.deepEqual(trade, { marketId: WORM_SOLANA_DEMO.marketId, side: 'yes', amountMinor: 2500, priceMinor: 50, shares: 50 });
  assert.deepEqual(request({ cookie: bought.cookie }).body, bought.body);
  assert.equal(req(stake, bought.cookie).body.error, 'recording_trade_completed');
  const withdrawal = { action: 'withdraw_spei', amountMinor: 10000 };
  assert.equal(req(withdrawal).code, 401);
  assert.equal(req(withdrawal, login.cookie).body.error, 'recording_wallet_approval_required');
  assert.equal(req({ action: 'add_demo_funds' }, login.cookie).body.error, 'recording_wallet_approval_required');
  assert.equal(req(withdrawal, approved.cookie).body.error, 'recording_insufficient_demo_funds');
  assert.equal(req({ ...withdrawal, amountMinor: 11000 }, bought.cookie).body.error, 'recording_invalid_withdrawal_amount');
  assert.equal(req({ ...withdrawal, bankAccount: 'test' }, bought.cookie).body.error, 'recording_invalid_input');
  const withdrawn = req(withdrawal, bought.cookie);
  assert.equal(withdrawn.body.session.balanceMinor, 12500);
  assert.deepEqual(withdrawn.body.session.trade, bought.body.session.trade);
  assert.match(withdrawn.body.session.withdrawal.id, /^sim-spei-/);
  assert.equal(withdrawn.body.session.withdrawal.amountMinor, 10000);
  assert.equal(withdrawn.body.session.withdrawal.usdc, '5.09');
  assert.equal(withdrawn.body.session.usdcBalance, '6.36');
  assert.deepEqual(req(undefined, withdrawn.cookie).body, withdrawn.body);
  assert.equal(req(withdrawal, withdrawn.cookie).body.error, 'recording_withdrawal_completed');
  assert.equal(req({ action: 'add_demo_funds' }, withdrawn.cookie).body.error, 'recording_withdrawal_completed');
  const reset = req({ action: 'reset' }, withdrawn.cookie);
  assert.deepEqual(reset.body.session, login.body.session);
  const loggedOut = req({ action: 'logout' }, reset.cookie);
  assert.equal(loggedOut.body.session, null);
  assert.match(loggedOut.setCookie, /Max-Age=0/);
});

test('with a Dynerox key the deposit buys USDC at the Stage quote and the SPEI withdrawal sells it at the off-ramp quote', async (t) => {
  const deployment = { ...env, DYNEROX_API_KEY: 'sk_dev_recording_test' };
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    const quote = body.from_currency === 'MXN'
      ? { from_amount: '250', from_currency: 'MXN', from_network: 'spei', to_currency: 'USDC', to_network: 'solana', to_amount: '12.5' }
      : { from_amount: '10', from_currency: 'USDC', from_network: 'solana', to_currency: 'MXN', to_network: 'spei', to_amount: '196' };
    return new Response(JSON.stringify(quote), { status: 201 });
  });
  const call = (body, cookie) => new Promise(resolve => {
    const headers = {};
    const res = {
      getHeader: name => headers[name.toLowerCase()], setHeader: (name, value) => (headers[name.toLowerCase()] = value),
      status: c => { res.code = c; return res; },
      json: value => resolve({ code: res.code, body: value, cookie: headers['set-cookie']?.split(';')[0] }),
    };
    recordingSession({ method: 'POST', body, headers: {
      host, referer: `${origin}/solana`, cookie, 'x-real-ip': '192.0.2.9', origin, 'content-type': 'application/json',
    } }, res, deployment);
  });
  const login = await call({ action: 'login', email: simon, code: otherCode });
  const approved = await call({ action: 'approve_wallet' }, login.cookie);
  const funded = await call({ action: 'add_demo_funds' }, approved.cookie);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '20.0000', source: 'dynerox' });
  assert.equal(funded.body.session.usdcBalance, '12.50');
  const withdrawn = await call({ action: 'withdraw_spei', amountMinor: 10000 }, funded.cookie);
  assert.deepEqual(withdrawn.body.session.withdrawal.fx, { mxnPerUsdc: '19.6000', source: 'dynerox' });
  assert.equal(withdrawn.body.session.withdrawal.usdc, '5.10');
  assert.equal(withdrawn.body.session.balanceMinor, 15000);
  assert.deepEqual(bodies.map(body => `${body.from_currency}>${body.to_currency}`), ['MXN>USDC', 'USDC>MXN']);
});

test('a failed Dynerox quote falls back to the reference rate instead of blocking the recording', async (t) => {
  const deployment = { ...env, DYNEROX_API_KEY: 'sk_dev_recording_test' };
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 500 }));
  const call = (body, cookie) => new Promise(resolve => {
    const headers = {};
    const res = {
      getHeader: name => headers[name.toLowerCase()], setHeader: (name, value) => (headers[name.toLowerCase()] = value),
      status: c => { res.code = c; return res; },
      json: value => resolve({ body: value, cookie: headers['set-cookie']?.split(';')[0] }),
    };
    recordingSession({ method: 'POST', body, headers: {
      host, referer: `${origin}/solana`, cookie, 'x-real-ip': '192.0.2.10', origin, 'content-type': 'application/json',
    } }, res, deployment);
  });
  const login = await call({ action: 'login', email: fran, code });
  const approved = await call({ action: 'approve_wallet' }, login.cookie);
  const funded = await call({ action: 'add_demo_funds' }, approved.cookie);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '19.6500', source: 'reference' });
});

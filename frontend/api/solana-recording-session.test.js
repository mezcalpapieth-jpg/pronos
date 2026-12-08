import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';
import { wormContractIsOpen } from './_lib/worm-contest.js';
import tournamentSnapshot from './_lib/worm-tournament-catalog.data.json' with { type: 'json' };
import recordingSession from './solana-recording-session.js';

const host = 'pronos-git-worm-tournament-team.vercel.app';
const origin = `https://${host}`;
const fran = 'fran@pronos.io';
const simon = 'simon@pronos.io';
const code = `PronosA-${randomBytes(20).toString('hex')}`;
const otherCode = `PronosB-${randomBytes(20).toString('hex')}`;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const rehearsalTime = Date.parse('2026-12-08T17:00:00Z');
const rehearsalMarkets = tournamentSnapshot.markets.filter(market => wormContractIsOpen(market, rehearsalTime));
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
    role: 'guest', email: 'guest@example.invalid', balanceMinor: 0, walletApproved: false, funded: false,
    trade: null, withdrawal: null, lastTrade: null, positions: [], deposit: null, fx: null, usdcBalance: null,
  });
  assert.match(login.setCookie, /^pronos_sol_recording=.*; Path=\/solana; Max-Age=28800; HttpOnly; Secure; SameSite=Strict$/);
  const approved = request({ body: { action: 'approve_wallet' }, cookie: login.cookie });
  assert.equal(approved.body.session.walletApproved, true);
  assert.equal(approved.body.session.balanceMinor, 0);
  for (const body of [
    { action: 'add_demo_funds' }, { action: 'add_demo_funds', amountMinor: 75_050 },
    { action: 'reset' }, { action: 'buy', side: 'yes', amountMinor: 2500 },
    { action: 'trade_buy', marketId: rehearsalMarkets[0].id, side: 'yes', amountMinor: 2500, priceBps: 5000 },
    { action: 'trade_sell', marketId: rehearsalMarkets[0].id, side: 'yes', sharesMinor: 2500, priceBps: 5000 },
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
  assert.deepEqual(login.body.session, {
    role: 'admin', email: fran, balanceMinor: 0, walletApproved: false, funded: false,
    trade: null, withdrawal: null, lastTrade: null, positions: [], deposit: null, fx: null, usdcBalance: null,
  });
  assert.equal(req({ action: 'login', email: simon, code: otherCode }).body.session.role, 'admin');
  const stake = { action: 'buy', side: 'yes', amountMinor: 2500 };
  assert.equal(req(stake, login.cookie).body.error, 'recording_wallet_approval_required');
  const approved = req({ action: 'approve_wallet' }, login.cookie);
  assert.equal(req(stake, approved.cookie).body.error, 'recording_insufficient_demo_funds');
  const funded = req({ action: 'add_demo_funds' }, approved.cookie);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '19.6500', source: 'reference' });
  assert.deepEqual(funded.body.session.deposit, { amountMinor: 25000, usdc: '12.72' });
  assert.equal(funded.body.session.usdcBalance, '12.72');
  assert.equal(funded.body.session.balanceMinor, 25000);
  assert.equal(funded.body.session.funded, true);
  assert.equal(req({ ...stake, amountMinor: 2499 }, funded.cookie).body.error, 'recording_invalid_amount');
  assert.equal(req({ ...stake, marketId: 'other-market' }, funded.cookie).body.error, 'recording_invalid_input');
  const bought = req(stake, funded.cookie);
  assert.equal(bought.body.session.balanceMinor, 22500);
  const { id, ...trade } = bought.body.session.trade;
  assert.match(id, /^sim-/);
  assert.deepEqual(trade, { marketId: WORM_SOLANA_DEMO.marketId, side: 'yes', amountMinor: 2500, priceMinor: 50, shares: 50 });
  assert.deepEqual(bought.body.session.positions, [{ marketId: WORM_SOLANA_DEMO.marketId, side: 'yes', sharesMinor: 5000, costMinor: 2500, title: 'Baja a 50' }]);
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
  assert.deepEqual(req(undefined, withdrawn.cookie).body, withdrawn.body);
  assert.equal(req(withdrawal, withdrawn.cookie).body.error, 'recording_withdrawal_completed');
  assert.equal(req({ action: 'add_demo_funds' }, withdrawn.cookie).body.error, 'recording_withdrawal_completed');
  const reset = req({ action: 'reset' }, withdrawn.cookie);
  assert.deepEqual(reset.body.session, login.body.session);
  const loggedOut = req({ action: 'logout' }, reset.cookie);
  assert.equal(loggedOut.body.session, null);
  assert.match(loggedOut.setCookie, /Max-Age=0/);
});

test('a presenter can choose a bounded amount in cents once per recording run', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  const req = (body, cookie) => request({ body, cookie, ip: '192.0.2.3' });
  const funding = amountMinor => ({ action: 'add_demo_funds', amountMinor });
  const login = req({ action: 'login', email: simon, code: otherCode });
  assert.equal(req(funding(75_050)).body.error, 'recording_login_required');
  assert.equal(req(funding(75_050), login.cookie).body.error, 'recording_wallet_approval_required');
  const approved = req({ action: 'approve_wallet' }, login.cookie);
  for (const amountMinor of [null, '25000', 4_999, 5_000.5, 1_000_001, Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = req(funding(amountMinor), approved.cookie);
    assert.equal(invalid.code, 400);
    assert.equal(invalid.body.error, 'recording_invalid_funding_amount');
    assert.equal(invalid.setCookie, undefined);
  }
  assert.equal(req({ ...funding(75_050), extra: true }, approved.cookie).body.error, 'recording_invalid_input');
  assert.equal(req(funding(5_000), approved.cookie).body.session.balanceMinor, 5_000);

  const funded = req(funding(75_050), approved.cookie);
  assert.equal(funded.body.session.balanceMinor, 75_050);
  assert.equal(req(funding(80_000), funded.cookie).body.error, 'recording_funding_completed');
  assert.equal(req({ action: 'buy', side: 'yes', amountMinor: 25_050 }, funded.cookie).body.error, 'recording_invalid_amount');

  const reset = req({ action: 'reset' }, funded.cookie);
  assert.equal(reset.body.session.balanceMinor, 0);
  const approvedAgain = req({ action: 'approve_wallet' }, reset.cookie);
  assert.equal(req(funding(1_000_000), approvedAgain.cookie).body.session.balanceMinor, 1_000_000);
});

test('recording buys and sells settle in cents and persist positions and prorated cost in the cookie', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  t.mock.timers.enable({ apis: ['Date'], now: rehearsalTime });
  const req = (body, cookie) => request({ body, cookie, ip: '192.0.2.4' });
  const [{ id: marketId, title }] = rehearsalMarkets;
  const buy = { action: 'trade_buy', marketId, side: 'yes', amountMinor: 1234, priceBps: 3333 };
  const sell = { action: 'trade_sell', marketId, side: 'yes', sharesMinor: 1000, priceBps: 4321 };
  assert.equal(req(buy).body.error, 'recording_login_required');
  const login = req({ action: 'login', email: fran, code });
  assert.equal(req(buy, login.cookie).body.error, 'recording_wallet_approval_required');
  const approved = req({ action: 'approve_wallet' }, login.cookie);
  assert.equal(req(buy, approved.cookie).body.error, 'recording_insufficient_demo_funds');
  const funded = req({ action: 'add_demo_funds', amountMinor: 75050 }, approved.cookie);
  for (const priceBps of [0, 10000, 3333.5, '3333']) {
    assert.equal(req({ ...buy, priceBps }, funded.cookie).body.error, 'recording_invalid_amount');
  }
  for (const id of ['unknown', tournamentSnapshot.markets.find(market => market.state === 'resolved').id]) {
    assert.equal(req({ ...buy, marketId: id }, funded.cookie).body.error, 'recording_market_unavailable');
  }
  assert.equal(req({ ...buy, action: 'trade_sell' }, funded.cookie).body.error, 'recording_invalid_input');
  assert.equal(req({ ...buy, amountMinor: 25_001 }, funded.cookie).body.error, 'recording_invalid_amount');
  assert.equal(req(sell, funded.cookie).body.error, 'recording_insufficient_shares');

  const bought = req(buy, funded.cookie);
  assert.equal(bought.body.session.balanceMinor, 73816);
  assert.deepEqual(bought.body.session.positions, [{ marketId, side: 'yes', sharesMinor: 3702, costMinor: 1234, title }]);
  assert.deepEqual(bought.body.session.lastTrade, { marketId, side: 'yes', kind: 'buy', amountMinor: 1234, sharesMinor: 3702, priceBps: 3333 });
  assert.equal(req({ ...sell, side: 'no' }, bought.cookie).body.error, 'recording_insufficient_shares');
  assert.equal(req({ ...sell, sharesMinor: 3703 }, bought.cookie).body.error, 'recording_insufficient_shares');

  const sold = req(sell, bought.cookie);
  assert.equal(sold.body.session.balanceMinor, 74248);
  assert.deepEqual(sold.body.session.positions, [{ marketId, side: 'yes', sharesMinor: 2702, costMinor: 901, title }]);
  assert.deepEqual(sold.body.session.lastTrade, { marketId, side: 'yes', kind: 'sell', amountMinor: 432, sharesMinor: 1000, priceBps: 4321 });
  assert.deepEqual(req(undefined, sold.cookie).body, sold.body);
  const rebought = req({ ...buy, amountMinor: 500, priceBps: 5000 }, sold.cookie);
  assert.deepEqual(rebought.body.session.positions, [{ marketId, side: 'yes', sharesMinor: 3702, costMinor: 1401, title }]);
  const closed = req({ ...sell, sharesMinor: 3702 }, rebought.cookie);
  assert.deepEqual(closed.body.session.positions, []);
  assert.equal(closed.body.session.balanceMinor, 75347);
  assert.equal(closed.body.session.funded, true);
});

test('the recording portfolio stays readable at its six-position limit and rejects an expired Worm contract', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('recording mode must never call a service'));
  const expiring = rehearsalMarkets.find(market => Number.isFinite(Date.parse(market.resolutionAt)));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(expiring.resolutionAt) });
  const req = (body, cookie) => request({ body, cookie, ip: '192.0.2.5' });
  const login = req({ action: 'login', email: fran, code });
  const approved = req({ action: 'approve_wallet' }, login.cookie);
  let latest = req({ action: 'add_demo_funds' }, approved.cookie);
  const buy = marketId => ({ action: 'trade_buy', marketId, side: 'yes', amountMinor: 500, priceBps: 5000 });
  assert.equal(req(buy(expiring.id), latest.cookie).body.error, 'recording_market_unavailable');
  const ids = tournamentSnapshot.markets.filter(market => wormContractIsOpen(market, Date.now())).slice(0, 7).map(market => market.id);
  for (const id of ids.slice(0, 6)) {
    latest = req(buy(id), latest.cookie);
    assert.equal(latest.code, 200);
  }
  assert.equal(req(buy(ids[6]), latest.cookie).body.error, 'recording_position_limit');
  assert.deepEqual(req(undefined, latest.cookie).body, latest.body);
  assert.equal(req(buy(ids[0]), latest.cookie).body.session.positions.length, 6);
});

test('a session from the older pinned-market recording retains its balance and purchase', () => {
  const { marketId } = WORM_SOLANA_DEMO;
  const trade = { id: 'sim-legacy', marketId, side: 'no', amountMinor: 2500, priceMinor: 50, shares: 50 };
  const state = { role: 'admin', email: fran, exp: Date.now() + 60_000, balanceMinor: 22500, walletApproved: true, trade };
  const payload = Buffer.from(JSON.stringify(state)).toString('base64url');
  const signed = createHmac('sha256', Buffer.from(env.WORM_SOLANA_RECORDING_SECRET, 'hex'))
    .update(`solana-recording/v1:${origin}:${payload}`).digest('base64url');
  const { session } = request({ cookie: `pronos_sol_recording=${payload}.${signed}` }).body;
  assert.deepEqual(session.trade, trade);
  assert.equal(session.balanceMinor, 22500);
  assert.equal(session.funded, true);
  assert.deepEqual(session.positions, [{ marketId, side: 'no', sharesMinor: 5000, costMinor: 2500, title: 'Baja a 50' }]);
  assert.deepEqual(session.lastTrade, { marketId, side: 'no', kind: 'buy', amountMinor: 2500, sharesMinor: 5000, priceBps: 5000 });
});

function asyncCall(deployment, ip) {
  return (body, cookie) => new Promise(resolve => {
    const headers = {};
    const res = {
      getHeader: name => headers[name.toLowerCase()], setHeader: (name, value) => (headers[name.toLowerCase()] = value),
      status: c => { res.code = c; return res; },
      json: value => resolve({ code: res.code, body: value, cookie: headers['set-cookie']?.split(';')[0] }),
    };
    recordingSession({ method: 'POST', body, headers: {
      host, referer: `${origin}/solana`, cookie, 'x-real-ip': ip, origin, 'content-type': 'application/json',
    } }, res, deployment);
  });
}

test('with a Dynerox key the deposit buys USDC at the Stage quote and the SPEI withdrawal sells it at the off-ramp quote', async (t) => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    const quote = body.from_currency === 'MXN'
      ? { from_amount: '250', from_currency: 'MXN', from_network: 'spei', to_currency: 'USDC', to_network: 'solana', to_amount: '12.5' }
      : { from_amount: '10', from_currency: 'USDC', from_network: 'solana', to_currency: 'MXN', to_network: 'spei', to_amount: '196' };
    return new Response(JSON.stringify(quote), { status: 201 });
  });
  const call = asyncCall({ ...env, DYNEROX_API_KEY: 'sk_dev_recording_test' }, '192.0.2.9');
  const login = await call({ action: 'login', email: simon, code: otherCode });
  const approved = await call({ action: 'approve_wallet' }, login.cookie);
  const funded = await call({ action: 'add_demo_funds', amountMinor: 25000 }, approved.cookie);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '20.0000', source: 'dynerox' });
  assert.equal(funded.body.session.usdcBalance, '12.50');
  const withdrawn = await call({ action: 'withdraw_spei', amountMinor: 10000 }, funded.cookie);
  assert.deepEqual(withdrawn.body.session.withdrawal.fx, { mxnPerUsdc: '19.6000', source: 'dynerox' });
  assert.equal(withdrawn.body.session.withdrawal.usdc, '5.10');
  assert.equal(withdrawn.body.session.balanceMinor, 15000);
  assert.deepEqual(bodies.map(body => `${body.from_currency}>${body.to_currency}:${body.from_amount}`), ['MXN>USDC:250', 'USDC>MXN:10']);
});

test('a failed Dynerox quote falls back to the reference rate instead of blocking the recording', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 500 }));
  const call = asyncCall({ ...env, DYNEROX_API_KEY: 'sk_dev_recording_test' }, '192.0.2.10');
  const login = await call({ action: 'login', email: fran, code });
  const approved = await call({ action: 'approve_wallet' }, login.cookie);
  const funded = await call({ action: 'add_demo_funds', amountMinor: 25000 }, approved.cookie);
  assert.deepEqual(funded.body.session.fx, { mxnPerUsdc: '19.6500', source: 'reference' });
});

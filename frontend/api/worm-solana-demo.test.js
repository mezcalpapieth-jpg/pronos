import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { AccountLayout, MintLayout, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { createWormSolanaDemoHandler, openCatalogMarkets } from './worm-solana-demo.js';
import { createSessionToken, WORM_TOURNAMENT_SESSION_AUDIENCE } from './_lib/session.js';
import { catalogDigest, devnetCatalog } from './_lib/worm-devnet-catalog.js';
import { createWormSolanaDemoStore } from './_lib/worm-solana-demo-store.js';
import { DEVNET_GENESIS, PROGRAM_ID, loadWormSolanaDemoConfig, readWormSolanaDeployment } from './_lib/worm-solana-demo-config.js';
import { marketKey, marketRecordDigest, UNIT } from './_lib/worm-solana-quote.js';
import { WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';
import { createWormSolanaProgram } from '../shared/worm-solana-program.js';

const now = Date.parse('2026-12-05T14:00:00Z');
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament', WORM_PREVIEW_ENABLED: 'true',
  WORM_TOURNAMENT_FEATURED_EVENT_ID: WORM_SOLANA_DEMO.eventId, WORM_SOLANA_DEMO_EXECUTION_ENABLED: 'true' };
const record = {
  deployment: 'devnet-sol50-rehearsal', mode: 'replay', cycleId: 1050, marketId: 'replay-sol-50',
  wormChildId: WORM_SOLANA_DEMO.marketId, wormParentId: WORM_SOLANA_DEMO.eventId,
  title: 'SOL dips to $50', rules: 'Reviewed synthetic rehearsal rules.', polymarketConditionId: WORM_SOLANA_DEMO.conditionId,
  polymarketOutcomes: ['Yes', 'No'], sideOutcomeIndex: { yes: 0, no: 1 },
  kickoffAt: '2027-01-01T05:00:00Z', tradingCutoff: '2026-12-05T14:03:00Z', allowedSides: ['yes', 'no'],
  ticketShares: ['10', '50', '100'], maxWalletShares: '200', maxSideShares: '300', feePolicyVersion: 1, feeBps: 500,
  review: { status: 'approved', reviewedAt: '2026-12-05T13:59:00Z', reviewer: 'demo', synthetic: true, simulatedWinner: 'yes',
    payouts: [1_000_000, 0], evidenceDigest: 'a'.repeat(64) },
};
const fixture = JSON.parse(readFileSync(new URL('../../solana/rehearsal/replay-sol50.fixture.json', import.meta.url)));
const { accountDisc, encodeBuyArgs, pdas } = createWormSolanaProgram({
  PublicKey, SystemProgram, Transaction, TransactionInstruction, TOKEN_PROGRAM_ID,
});
const number = (value, size = 8) => {
  const bytes = Buffer.alloc(size);
  if (size === 8) bytes.writeBigUInt64LE(BigInt(value));
  else bytes.writeUIntLE(Number(value), 0, size);
  return bytes;
};
const hex = value => Buffer.from(value, 'hex');
const info = (owner, data, executable = false) => ({ owner, data, executable });

function memoryStore() {
  const values = new Map();
  const active = new Map();
  return {
    values,
    active: async wallet => active.get(wallet) ?? null,
    get: async id => values.get(id) ?? null,
    async create(operation) {
      if (active.has(operation.wallet)) return active.get(operation.wallet);
      active.set(operation.wallet, operation.id);
      values.set(operation.id, operation);
      return operation.id;
    },
    async replace(previous, next) {
      if (values.get(previous.id) !== previous) return false;
      values.set(next.id, next);
      if (['finalized', 'failed', 'expired'].includes(next.state)) active.delete(next.wallet);
      return true;
    },
  };
}

function demoEnrollment(solanaAddress, index) {
  const digit = String(index);
  const uuid = value => `${value.repeat(8)}-${value.repeat(4)}-${value.repeat(4)}-${value.repeat(4)}-${value.repeat(12)}`;
  return { email: `demo${digit}@example.com`, suborgId: uuid(digit), walletAddress: `0x${digit.repeat(40)}`,
    solanaAddress, sessionProfileId: uuid('a'), apiPublicKey: `02${digit.repeat(64)}`, apiPrivateKey: digit.repeat(64) };
}

const demoSession = account => ({ aud: WORM_TOURNAMENT_SESSION_AUDIENCE, sub: account.suborgId, email: account.email });

function arrange({ getSession } = {}) {
  const buyer = Keypair.generate();
  const signer = Keypair.generate();
  const admin = Keypair.generate().publicKey;
  const resolver = Keypair.generate().publicKey;
  const alice = buyer.publicKey;
  const other = Keypair.generate().publicKey;
  const accounts = [demoEnrollment(alice.toBase58(), 1), demoEnrollment(other.toBase58(), 2)];
  const tournamentEnv = { ...env, POINTS_SESSION_SECRET: 'demo-session-secret-for-tests',
    WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS: JSON.stringify(accounts) };
  const programId = new PublicKey(PROGRAM_ID);
  const mint = Keypair.generate().publicKey;
  const programData = Keypair.generate().publicKey;
  const key = marketKey(record);
  const p = pdas(programId);
  const market = p.market(record.cycleId, key);
  const cutoff = Math.floor(Date.parse(record.tradingCutoff) / 1_000);
  const tokenData = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode({ mint, owner: alice, amount: 500n * UNIT, delegateOption: 0, delegate: PublicKey.default,
    state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0,
    closeAuthority: PublicKey.default }, tokenData);
  const calls = [];
  const store = memoryStore();
  let position = null;
  let lastReceipt = null;
  let slotExpired = false;
  let terminal = null;
  let terminalError = null;
  let sent;
  const config = { programId, programData, programDataSlot: 1, mint, market, signer, p, record, fixture, key, cutoff,
    namespace: 'b'.repeat(64), recordDigest: marketRecordDigest(record), wallets: new Map([[alice.toBase58(), alice], [other.toBase58(), other]]),
    admin, resolver, quoteAuthority: signer.publicKey, conn: {
      getMultipleAccountsInfo: async () => [info(TOKEN_PROGRAM_ID, tokenData), position],
      getAccountInfo: async () => lastReceipt,
      getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 200 }),
      getFeeForMessage: async () => ({ value: 10_000 }),
      getMinimumBalanceForRentExemption: async () => 1_000_000,
      getBalance: async () => 20_000_000,
      getBlockHeight: async () => slotExpired ? 201 : 199,
      getSignatureStatuses: async () => ({ value: [terminal ? { confirmationStatus: 'finalized', err: terminalError } : null] }),
      getTransaction: async () => terminal ? { meta: { err: terminalError }, transaction: { message: sent.compileMessage() } } : null,
      sendRawTransaction: async bytes => {
        const pending = [...store.values.values()].find(operation => operation.state === 'pending');
        assert.ok(pending, 'persist before broadcast');
        assert.equal(pending.signedTransaction, Buffer.from(bytes).toString('base64'));
        calls.push(bytes);
        sent = Transaction.from(bytes);
        throw new Error('test dropped acknowledgement');
      },
    } };
  const deployment = { marketStatus: 'open', buysPaused: false, vaultBalance: 1_000n * UNIT, liability: 0n,
    activeMarket: { yesShares: 0n, noShares: 0n, maxWalletShares: 200n * UNIT, maxSideShares: 300n * UNIT,
      reserved: 0n, payoutYes: UNIT, payoutNo: 0n } };
  const handler = createWormSolanaDemoHandler({ env: tournamentEnv, loadConfig: () => config,
    readDeployment: async () => deployment, openStore: () => store,
    getSession: getSession ?? (req => demoSession(req.headers['x-test-other-wallet'] ? accounts[1] : accounts[0])), now: () => now });
  function recordFinalizedReceipt(quote) {
    const args = { ...quote, side: quote.sideCode };
    const bought = encodeBuyArgs(args);
    lastReceipt = info(programId, Buffer.concat([accountDisc('QuoteReceipt'), bought.subarray(0, 32), market.toBuffer(),
      alice.toBuffer(), bought.subarray(32), number(1), number(123), number(0, 1)]));
    terminal = true;
  }
  function recordPosition({ yes = 100n * UNIT, no = 0n, claimed = false, payout = 0n } = {}) {
    position = info(programId, Buffer.concat([accountDisc('Position'), market.toBuffer(), alice.toBuffer(),
      number(yes), number(no), number(77_700_000), number(claimed ? 1 : 0, 1), number(payout), number(0, 1)]));
  }
  return { handler, buyer, config, deployment, calls, recordFinalizedReceipt, recordPosition,
    expire: () => { slotExpired = true; }, terminal: () => { terminal = true; } };
}

async function request(handler, { query = 'view=config', headers, body } = {}) {
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; }, json(value) { this.value = value; return this; } };
  await handler({ url: `/api/worm-solana-demo?${query}`, method: body ? 'POST' : 'GET', body,
    headers: { host: 'tournament.vercel.app', 'content-type': 'application/json', ...headers } }, res);
  return res;
}

function sign(operation, wallet, alter = false) {
  const tx = Transaction.from(Buffer.from(operation.transaction, 'base64'));
  if (alter) tx.instructions[0].data[0] ^= 0x80;
  tx.partialSign(wallet);
  return tx.serialize({ verifySignatures: !alter }).toString('base64');
}

function errorIs(res, status, code) {
  assert.equal(res.code, status);
  assert.deepEqual(res.value, { ok: false, error: code });
}

function deploymentEnv(config) {
  return { WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify({ programId: PROGRAM_ID, programData: config.programData.toBase58(),
    programDataSlot: config.programDataSlot, mint: config.mint.toBase58(), market: config.market.toBase58(), admin: config.admin.toBase58(),
    quoteAuthority: config.quoteAuthority.toBase58(), resolver: config.resolver.toBase58(), wallets: [...config.wallets.keys()],
    record, fixture }), WORM_SOLANA_DEMO_RPC_URL: 'https://api.devnet.solana.com',
    WORM_SOLANA_DEMO_QUOTE_SECRET_KEY: JSON.stringify([...config.signer.secretKey]) };
}

test('requires branch and feature gates, an allowlisted wallet and an expected JSON request origin', async () => {
  const never = () => assert.fail('handler accessed gated resources');
  for (const disabled of [{}, { ...env, VERCEL_ENV: 'production' }, { ...env, VERCEL_GIT_COMMIT_REF: 'worm' },
    { ...env, WORM_SOLANA_DEMO_EXECUTION_ENABLED: 'false' }, { ...env, VERCEL_GIT_COMMIT_REF: 'codex/worm-tournament-test' }]) {
    const handler = createWormSolanaDemoHandler({ env: disabled, loadConfig: never });
    errorIs(await request(handler), 404, 'solana_demo_disabled');
  }
  const { handler, buyer } = arrange();
  const wrong = Keypair.generate().publicKey.toBase58();
  errorIs(await request(handler, { query: `view=position&wallet=${wrong}` }), 403, 'demo_wallet_not_allowed');
  errorIs(await request(handler, { query: 'view=config&view=config' }), 400, 'invalid_request');
  const crossOrigin = await request(handler, { body: { action: 'claim', wallet: wrong },
    headers: { origin: 'https://unrelated.example' } });
  assert.equal(crossOrigin.code, 403);
  assert.equal(crossOrigin.value.error, 'cross_origin_state_change');
  errorIs(await request(handler, { body: { action: 'claim', wallet: wrong }, headers: { origin: 'https://pronos.io' } }),
    403, 'demo_wallet_not_allowed');
  const result = await request(handler);
  assert.equal(result.code, 200);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.equal(result.value.data.genesisHash, DEVNET_GENESIS);
  assert.equal(result.value.data.wallet, null);
  const wallet = buyer.publicKey.toBase58();
  assert.equal((await request(handler, { query: `view=config&wallet=${wallet}` })).value.data.wallet, wallet);
  assert.equal(result.value.data.marketId, WORM_SOLANA_DEMO.marketId);
  assert.deepEqual(result.value.data.ticketShares, ['10', '50', '100']);
});

test('public visitors can browse but only a Solana session can access wallet operations', async () => {
  for (const getSession of [() => null, () => ({ sub: 'pointbreak-session' })]) {
    const { handler, buyer } = arrange({ getSession });
    const wallet = buyer.publicKey.toBase58();
    assert.equal((await request(handler)).code, 200);
    errorIs(await request(handler, { query: `view=position&wallet=${wallet}` }), 401, 'not_authenticated');
    errorIs(await request(handler, { body: { action: 'claim', wallet }, headers: { origin: 'https://pronos.io' } }),
      401, 'not_authenticated');
  }
});

test('a tournament session can only access the address in its own enrollment', async () => {
  const { handler, buyer, config } = arrange();
  const ownWallet = buyer.publicKey.toBase58();
  const otherWallet = [...config.wallets.keys()].find(wallet => wallet !== ownWallet);
  for (const view of ['config', 'position']) {
    assert.equal((await request(handler, { query: `view=${view}&wallet=${ownWallet}` })).code, 200);
    errorIs(await request(handler, { query: `view=${view}&wallet=${otherWallet}` }), 403, 'demo_wallet_not_allowed');
  }
  errorIs(await request(handler, { body: { action: 'quote', wallet: otherWallet, side: 'yes', shares: '10' } }),
    403, 'demo_wallet_not_allowed');
  errorIs(await request(handler, { body: { action: 'claim', wallet: otherWallet } }), 403, 'demo_wallet_not_allowed');
  assert.equal((await request(handler, { query: `view=config&wallet=${otherWallet}`,
    headers: { 'x-test-other-wallet': 'true' } })).code, 200);
});

const fundingBody = { action: 'funding_quote', mxnAmount: '300' };
const fundingAccounts = [1, 2].map(index => demoEnrollment(Keypair.generate().publicKey.toBase58(), index));
const [fundingSession, secondFundingSession] = fundingAccounts.map(demoSession);
const dyneroxEnv = { ...env, DYNEROX_API_KEY: 'sk_dev_funding_quote_test',
  POINTS_SESSION_SECRET: 'demo-session-secret-for-tests',
  WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS: JSON.stringify(fundingAccounts) };
const quoteResponse = { from_amount: '300.00000000', from_currency: 'MXN', from_network: 'SPEI',
  to_amount: '17.25123499', to_currency: 'USDC', to_network: 'solana' };

test('funding quote contacts only Stage and returns only a non-executable MXN estimate', async () => {
  let contactedStage = false;
  const handler = createWormSolanaDemoHandler({ env: dyneroxEnv, getSession: () => fundingSession,
    loadConfig: () => assert.fail('Dynerox is independent from the Solana deployment'),
    openStore: () => assert.fail('A funding quote cannot open the demo operations store'),
    dyneroxFetch: async (url, options) => {
      assert.equal(url, 'https://api-stage.dynerox.com/v1/public/quotes');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(options.headers, { 'Content-Type': 'application/json', 'x-api-key': dyneroxEnv.DYNEROX_API_KEY });
      assert.deepEqual(JSON.parse(options.body), { from_amount: '300', from_currency: 'MXN', from_network: 'spei',
        to_currency: 'USDC', to_network: 'solana' });
      contactedStage = true;
      return Response.json({ ...quoteResponse, checkout_url: 'https://irrelevant.example', token: 'ignore' }, { status: 201 });
    },
  });
  const result = await request(handler, { body: fundingBody });
  assert.equal(contactedStage, true);
  assert.equal(result.code, 200);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(result.value, { ok: true, data: { provider: 'dynerox', environment: 'stage',
    sourceAmountMxn: '300', netUsdc: '17.251234', executable: false } });
});

test('funding quote rejects other deployments, sessions, checkout instructions and unsafe keys', async () => {
  let externalRequests = 0;
  const setup = (change = {}) => createWormSolanaDemoHandler({ env: dyneroxEnv,
    getSession: () => fundingSession, dyneroxFetch: async () => { externalRequests += 1; return Response.error(); }, ...change });
  for (const disabled of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'worm' },
    { WORM_SOLANA_DEMO_EXECUTION_ENABLED: 'false' }]) {
    errorIs(await request(setup({ env: { ...dyneroxEnv, ...disabled } }), { body: fundingBody }), 404, 'solana_demo_disabled');
  }
  for (const session of [null, { sub: 'standard-points' }, { aud: WORM_TOURNAMENT_SESSION_AUDIENCE },
    { ...fundingSession, sub: secondFundingSession.sub }, { ...fundingSession, email: 'removed@example.com' }]) {
    errorIs(await request(setup({ getSession: () => session }), { body: fundingBody }), 401, 'not_authenticated');
  }
  for (const apiKey of [undefined, 'sk_live_do_not_send', 'sk_dev_key\nwith_break']) {
    errorIs(await request(setup({ env: { ...dyneroxEnv, DYNEROX_API_KEY: apiKey } }),
      { body: fundingBody }), 503, 'dynerox_not_configured');
  }
  for (const fields of [{ mxnAmount: 300 }, { mxnAmount: '0' }, { mxnAmount: '1.001' }, { mxnAmount: '1e3' },
    { mxnAmount: '10000.01' }, { destination: 'https://irrelevant.example' }, { marketId: WORM_SOLANA_DEMO.marketId }]) {
    errorIs(await request(setup(), { body: { ...fundingBody, ...fields } }), 400, 'invalid_request');
  }
  assert.equal(externalRequests, 0);
});

test('funding quote maps provider errors and bounds the response', async () => {
  const setup = dyneroxFetch => createWormSolanaDemoHandler({ env: dyneroxEnv, getSession: () => fundingSession, dyneroxFetch });
  errorIs(await request(setup(async () => Response.json({ message: 'raw provider detail' }, { status: 401 })),
    { body: fundingBody }), 503, 'dynerox_not_configured');
  for (const upstream of [() => { throw new Error('fetch detail'); },
    () => new Response('raw provider detail', { status: 429 }), () => new Response('not json', { status: 201 }),
    () => new Response(' '.repeat(16_385), { status: 201 }),
    () => Response.json({ ...quoteResponse, to_network: 'polygon' }, { status: 201 }),
    () => Response.json({ ...quoteResponse, from_amount: '299.999999999999999' }, { status: 201 }),
    () => Response.json({ ...quoteResponse, to_amount: '0.0000001' }, { status: 201 }),
  ]) {
    errorIs(await request(setup(async () => upstream()), { body: fundingBody }), 502, 'dynerox_quote_unavailable');
  }
});

test('funding quote caps Stage calls per session and renews the window', async () => {
  let calls = 0;
  let time = now;
  const handler = createWormSolanaDemoHandler({ env: dyneroxEnv, now: () => time,
    getSession: req => req.headers['x-test-other-wallet'] ? secondFundingSession : fundingSession,
    dyneroxFetch: async () => { calls += 1; return Response.json(quoteResponse, { status: 201 }); },
  });
  const results = await Promise.all(Array.from({ length: 10 }, () => request(handler, { body: fundingBody })));
  assert.equal(calls, 8);
  for (const result of results.slice(8)) {
    errorIs(result, 429, 'dynerox_rate_limited');
    assert.equal(result.headers['Retry-After'], '60');
  }
  assert.equal((await request(handler, { body: fundingBody, headers: { 'x-test-other-wallet': 'true' } })).code, 200);
  time += 60_000;
  assert.equal((await request(handler, { body: fundingBody })).code, 200);
  assert.equal(calls, 10);
});

test('requires a Points admin session for the localized frozen Devnet catalog', async t => {
  const values = {
    POINTS_SESSION_SECRET: 'test-devnet-admin-session-secret',
    POINTS_ADMIN_USERNAMES: 'reviewer',
    VERCEL_GIT_COMMIT_REF: 'catalog-guard-test',
    WORM_REDIS_NAMESPACE: 'catalog-guard-test',
    WORM_TOURNAMENT_TURNKEY_TEST_ACCOUNTS: '',
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  const cookie = username => 'pronos_points_session=' + createSessionToken({ suborgId: 'test-suborg', username });
  const catalog = devnetCatalog();
  const frozen = { ...env, WORM_TOURNAMENT_CATALOG_FROZEN: 'true',
    WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify({ catalog: { cycleId: catalog.cycleId, digest: catalogDigest(catalog) } }) };
  const handler = createWormSolanaDemoHandler({ env: frozen, now: () => now,
    loadConfig: () => assert.fail('Discovery must not read wallet config') });
  const anonymous = await request(handler, { query: 'view=markets' });
  assert.equal(anonymous.code, 401);
  assert.equal(anonymous.value.error, 'not_authenticated');
  const visitor = await request(handler, { query: 'view=markets', headers: { cookie: cookie('visitor') } });
  assert.equal(visitor.code, 403);
  assert.equal(visitor.value.error, 'not_admin');
  const list = await request(handler, { query: 'view=markets', headers: { cookie: cookie('reviewer') } });
  assert.equal(list.code, 200);
  const { markets } = list.value.data;
  assert.equal(markets.length, Object.keys(catalog.markets).length);
  assert.ok(markets.every(row => row.titleEs && row.titleEs !== row.title));
  const first = markets[0].marketId;
  assert.deepEqual(openCatalogMarkets(frozen, { catalog, marketIds: new Set([first]), now }).markets.map(row => row.marketId), [first]);
});

test('server validates reviewed fixture, stable child, roles, signer, and Devnet genesis', async () => {
  const { config } = arrange();
  const settings = deploymentEnv(config);
  const loaded = loadWormSolanaDemoConfig(settings);
  assert.equal(loaded.market.toBase58(), config.market.toBase58());
  assert.equal(loaded.recordDigest, config.recordDigest);
  for (const invalid of [
    { ...settings, WORM_SOLANA_DEMO_RPC_URL: 'http://api.devnet.solana.com' },
    { ...settings, WORM_SOLANA_DEMO_QUOTE_SECRET_KEY: JSON.stringify([...Keypair.generate().secretKey]) },
    ...[
      { programId: Keypair.generate().publicKey.toBase58() },
      { fixture: { ...fixture, synthetic: false } },
      { quoteAuthority: config.resolver.toBase58() },
      { record: { ...record, wormChildId: config.market.toBase58() } },
    ].map(patch => ({ ...settings, WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify({ ...JSON.parse(settings.WORM_SOLANA_DEMO_DEPLOYMENT), ...patch }) })),
  ]) assert.throws(() => loadWormSolanaDemoConfig(invalid), { message: 'demo_configuration_unavailable' });
  loaded.conn = { getGenesisHash: async () => 'mainnet', getMultipleAccountsInfo: () => assert.fail('loaded wrong cluster') };
  await assert.rejects(readWormSolanaDeployment(loaded), { message: 'demo_devnet_unavailable' });
});

test('finalized Devnet deployment requires the pinned ProgramData, SPL mint, vault, market and authorities', async () => {
  const { config } = arrange();
  const { conn, programId, programData, programDataSlot, p, market, mint, admin, quoteAuthority, resolver } = config;
  const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
  const configInfo = info(programId, Buffer.concat([accountDisc('Config'), admin.toBuffer(), quoteAuthority.toBuffer(),
    resolver.toBuffer(), mint.toBuffer(), p.vault.toBuffer(), number(0, 1), number(0), number(0, 1), number(0, 1)]));
  const marketInfo = info(programId, Buffer.concat([accountDisc('Market'), number(record.cycleId, 4), hex(config.key),
    hex(config.recordDigest), number(config.cutoff), number(record.feeBps, 2), number(record.feePolicyVersion, 2),
    number(200n * UNIT), number(300n * UNIT), number(0), number(0), number(0, 1), number(0), number(0),
    Buffer.alloc(32), number(0), number(0, 1)]));
  const mintData = Buffer.alloc(MintLayout.span);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: admin, supply: 2_000n * UNIT, decimals: 6,
    isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mintData);
  const vaultData = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode({ mint, owner: p.config, amount: 1_000n * UNIT, delegateOption: 0, delegate: PublicKey.default,
    state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0,
    closeAuthority: PublicKey.default }, vaultData);
  const programInfo = info(loader, Buffer.concat([number(2, 4), programData.toBuffer()]), true);
  const dataInfo = info(loader, Buffer.concat([number(3, 4), number(programDataSlot)]));
  const accounts = [programInfo, dataInfo, configInfo, marketInfo, info(TOKEN_PROGRAM_ID, mintData), info(TOKEN_PROGRAM_ID, vaultData)];
  conn.getGenesisHash = async () => DEVNET_GENESIS;
  conn.getMultipleAccountsInfo = async (keys, commitment) => {
    assert.deepEqual(keys, [programId, programData, p.config, market, mint, p.vault]);
    assert.equal(commitment, 'finalized');
    return accounts;
  };
  assert.equal((await readWormSolanaDeployment(config)).marketStatus, 'open');
  for (const invalid of [{ ...config, programDataSlot: 2 }, { ...config, quoteAuthority: admin },
    { ...config, recordDigest: 'f'.repeat(64) }]) {
    await assert.rejects(readWormSolanaDeployment(invalid), { message: 'demo_devnet_unavailable' });
  }
  accounts[4] = info(programId, mintData);
  await assert.rejects(readWormSolanaDeployment(config), { message: 'demo_devnet_unavailable' });
});

test('buy stores an immutable quote, prevents competing issues and altered submissions, and requires finalized receipt', async () => {
  const { handler, buyer, config, calls, recordFinalizedReceipt } = arrange();
  const wallet = buyer.publicKey.toBase58();
  const input = { action: 'quote', wallet, side: 'yes', shares: '100' };
  const issued = (await request(handler, { body: input })).value.data;
  assert.equal(issued.quote.total, '77700000');
  assert.equal(issued.operation.state, 'issued');
  assert.equal(issued.operation.rentLamports, '2000000');
  assert.equal(issued.operation.message, Transaction.from(Buffer.from(issued.operation.transaction, 'base64')).serializeMessage().toString('base64'));
  assert.equal((await request(handler, { body: input })).value.data.operation.id, issued.operation.id);
  errorIs(await request(handler, { body: { ...input, side: 'no' } }), 409, 'operation_in_progress');
  const operationId = issued.operation.id;
  const submit = { action: 'submit', wallet, operationId, signedTransaction: sign(issued.operation, buyer) };
  errorIs(await request(handler, { body: { ...submit, signedTransaction: sign(issued.operation, buyer, true) } }), 400,
    'invalid_signed_transaction');
  const [submitted, raced] = await Promise.all([request(handler, { body: submit }), request(handler, { body: submit })]);
  assert.equal(calls.length, 1);
  assert.equal(submitted.value.data.operation.state, 'pending');
  assert.equal(raced.value.data.operation.signature, submitted.value.data.operation.signature);
  const statusQuery = `view=status&operationId=${operationId}&wallet=${wallet}`;
  assert.equal((await request(handler, { query: statusQuery })).value.data.operation.state, 'pending');
  const other = [...config.wallets.keys()].find(address => address !== wallet);
  errorIs(await request(handler, { query: `view=status&operationId=${operationId}&wallet=${other}` }), 403, 'demo_wallet_not_allowed');
  errorIs(await request(handler, { query: `view=status&operationId=${operationId}&wallet=${other}`,
    headers: { 'x-test-other-wallet': 'true' } }), 404, 'operation_not_found');
  recordFinalizedReceipt(issued.quote);
  assert.equal((await request(handler, { query: statusQuery })).value.data.operation.state, 'finalized');
  assert.equal((await request(handler, { body: submit })).value.data.operation.state, 'finalized');
  assert.equal(calls.length, 1);
});

test('expires an unsigned attempt by finalized block height and keeps finalized claims available with paused buys', async () => {
  const test = arrange();
  const { handler, buyer, deployment, calls } = test;
  const wallet = buyer.publicKey.toBase58();
  const first = (await request(handler, { body: { action: 'quote', wallet, side: 'yes', shares: '10' } })).value.data.operation;
  test.expire();
  assert.equal((await request(handler, { query: `view=status&operationId=${first.id}&wallet=${wallet}` })).value.data.operation.state, 'expired');
  errorIs(await request(handler, { body: { action: 'claim', wallet } }), 409, 'claim_unavailable');
  deployment.marketStatus = 'finalized';
  deployment.buysPaused = true;
  test.recordPosition();
  const view = (await request(handler, { query: `view=position&wallet=${wallet}` })).value.data;
  assert.equal(view.canClaim, true);
  assert.equal(view.yesShares, '100000000');
  assert.equal(view.claimablePayout, '100000000');
  assert.equal(view.payout, '0');
  errorIs(await request(handler, { body: { action: 'quote', wallet, side: 'yes', shares: '10' } }), 409, 'demo_buys_paused');
  const claim = (await request(handler, { body: { action: 'claim', wallet } })).value.data.operation;
  assert.equal(claim.kind, 'claim');
  assert.equal(claim.rentLamports, '0');
  // Use a fresh block height for the claim, after deliberately expiring the buy.
  test.config.conn.getBlockHeight = async () => 199;
  await request(handler, { body: { action: 'submit', wallet, operationId: claim.id, signedTransaction: sign(claim, buyer) } });
  assert.equal(calls.length, 1);
  test.recordPosition({ claimed: true, payout: BigInt(view.claimablePayout) });
  test.terminal();
  assert.equal((await request(handler, { query: `view=status&operationId=${claim.id}&wallet=${wallet}` })).value.data.operation.state, 'finalized');
  const claimed = (await request(handler, { query: `view=position&wallet=${wallet}` })).value.data;
  assert.equal(claimed.canClaim, false);
  assert.equal(claimed.claimablePayout, '0');
  assert.equal(claimed.payout, view.claimablePayout);
});

test('positions preview only the finalized unclaimed payout from their winning shares', async () => {
  const { handler, buyer, deployment, recordPosition } = arrange();
  const query = `view=position&wallet=${buyer.publicKey.toBase58()}`;
  const positionView = async () => (await request(handler, { query })).value.data;
  deployment.marketStatus = 'finalized';
  assert.equal((await positionView()).claimablePayout, '0');
  recordPosition({ yes: 7n * UNIT, no: 11n * UNIT });
  for (const status of ['open', 'paused']) {
    deployment.marketStatus = status;
    const view = await positionView();
    assert.equal(view.canClaim, false);
    assert.equal(view.claimablePayout, '0');
  }
  deployment.marketStatus = 'finalized';
  assert.equal((await positionView()).claimablePayout, '7000000');
  deployment.activeMarket.payoutYes = 0n;
  deployment.activeMarket.payoutNo = UNIT;
  assert.equal((await positionView()).claimablePayout, '11000000');
  recordPosition({ yes: 7n * UNIT });
  const losing = await positionView();
  assert.equal(losing.canClaim, true);
  assert.equal(losing.claimablePayout, '0');
  assert.equal(losing.payout, '0');
});

test('the durable store uses shared transport only with isolated bounded atomic keys', async () => {
  const url = 'https://demo-state.upstash.io';
  const settings = { WORM_REDIS_NAMESPACE: 'pronos-worm-tournament', KV_REST_API_URL: url, KV_REST_API_TOKEN: 'test-token' };
  const namespace = 'a'.repeat(64);
  assert.throws(() => createWormSolanaDemoStore({ env: { ...settings, WORM_SOLANA_DEMO_REDIS_REST_URL: url }, namespace }),
    { message: 'demo_store_unavailable' });
  const calls = [];
  const op = { id: 'opaque', wallet: 'wallet', state: 'issued' };
  const store = createWormSolanaDemoStore({ env: settings, namespace,
    fetchImpl: async (target, options) => {
      assert.equal(target, `${url}/`);
      const args = JSON.parse(options.body);
      calls.push(args);
      return Response.json({ result: calls.length === 1 ? op.id : 1 });
    } });
  assert.equal(await store.create(op), op.id);
  assert.equal(await store.replace(op, { ...op, state: 'expired' }), true);
  assert.equal(calls[0][2], 3);
  assert.equal(calls[0].at(-1), 40);
  assert.equal(calls[1][2], 2);
  assert.ok(calls.every(call => call[0] === 'EVAL'
    && call.slice(3, 3 + call[2]).every(key => key.startsWith(`worm-solana-demo:{${namespace}}`))));
});

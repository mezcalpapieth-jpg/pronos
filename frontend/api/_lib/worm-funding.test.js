import assert from 'node:assert/strict';
import test from 'node:test';
import { getWormFundingOptions, WORM_USDC_MINT } from './worm-funding.js';

const CLOCK = Date.parse('2026-11-25T12:00:00Z');
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const DEVNET_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const ORGANIZATION = '11111111-1111-4111-8111-111111111111';
const BANK = '22222222-2222-4222-8222-222222222222';
const WALLET_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const QUOTE = '44444444-4444-4444-8444-444444444444';

const etherfuseAccount = { organizationId: ORGANIZATION, bankPaymentAccountId: BANK,
  walletPaymentAccountId: WALLET_ACCOUNT, walletAddress: WALLET };
const accountEnvironment = { WORM_ETHERFUSE_API_KEY: 'api_prod:fixture:token', WORM_MELD_API_KEY: 'fixture:token' };

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function meldResult(input) {
  if (input.destinationAmountMxn != null) return {
    reason: 'output_amount_quote_unsupported', quotes: [], alternatives: [],
  };
  const deposit = input.direction === 'deposit';
  return { reason: 'provider_requirements_not_checked', quotes: [{
    serviceProvider: 'DUENETWORK', debit: { asset: deposit ? 'MXN' : 'USDC', amount: deposit ? '103' : input.sourceAmount },
    estimatedReceive: { asset: deposit ? 'USDC' : 'MXN', amount: deposit ? '4.9' : '94' },
    fees: [{ type: 'total_fee', asset: null, amount: '3', includedInEstimate: true, currencyStatus: 'not_documented' }],
    expiresAt: null, requiresRequote: true, eligibility: 'not_checked',
  }] };
}

function options({ calls = [], etherfusePatch = {}, fxTime = CLOCK, ready = true,
  meldCalls = [], meldReply = meldResult } = {}) {
  return {
    now: () => CLOCK,
    env: {},
    meld: { async quote(input) {
      meldCalls.push(input);
      return typeof meldReply === 'function' ? meldReply(input) : meldReply;
    } },
    async fetchImpl(target, config) {
      const url = new URL(target);
      const payload = config.body ? JSON.parse(config.body) : null;
      calls.push({ url, config, payload });
      if (url.hostname === 'api.bitso.com') {
        assert.equal(config.method, undefined);
        return response({ success: true, payload: { book: 'usd_mxn', bid: '20', ask: '20.01',
          created_at: new Date(fxTime).toISOString() } });
      }
      if (url.hostname === 'api.etherfuse.com' || url.hostname === 'api.sand.etherfuse.com') {
        if (url.pathname.endsWith(BANK)) return response({ id: BANK, kind: 'bank', rails: {
          spei: { currency: 'MXN', source: { status: 'ready' }, destination: { status: 'ready' } },
        } });
        if (url.pathname.endsWith(WALLET_ACCOUNT)) return response({ id: WALLET_ACCOUNT, kind: 'wallet', rails: {
          solana: { source: { status: 'ready' }, destination: { status: ready ? 'ready' : 'pending' } },
        } });
        if (url.pathname.endsWith('/quote')) return response({ quoteId: QUOTE,
          sourceAmount: payload.sourceAmount, destinationAmount: payload.sourceAsset === 'MXN' ? '4.8' : '95',
          sourceAsset: payload.sourceAsset, destinationAsset: payload.destinationAsset,
          sourceRail: payload.sourceRail, destinationRail: payload.destinationRail,
          feeAmount: '0.2', fees: [{ type: 'transactionFee', asset: payload.sourceAsset, amount: '0.2' }],
          createdAt: new Date(CLOCK).toISOString(), expiresAt: new Date(CLOCK + 120_000).toISOString(), ...etherfusePatch,
        });
      }
      assert.fail(`Unexpected outbound path ${url.origin}${url.pathname}`);
    },
  };
}

function row(result, id) {
  return result.options.find(option => option.id === id);
}

test('public funding defaults Meld off and returns indicative FX without identities, provider quotes, or transfers', async () => {
  for (const direction of ['deposit', 'cashout']) {
    for (const mxnAmount of [100, 300, 1000]) {
      const calls = [];
      const meldCalls = [];
      const answer = await getWormFundingOptions({ direction, mxnAmount, ...options({ calls, meldCalls }) });
      assert.equal(answer.usdcMint, WORM_USDC_MINT);
      assert.equal(answer.debit.amount, String(direction === 'deposit' ? mxnAmount : mxnAmount / 20));
      assert.equal(answer.walletAddress, null);
      assert.equal(answer.bestProviderId, null);
      assert.equal(answer.pronosFeeMxn, '0');
      assert.equal(answer.pronosSubsidyMxn, '0');
      assert.equal(row(answer, 'etherfuse').status, 'setup_required');
      assert.equal(row(answer, 'meld').status, 'optional');
      assert.equal(row(answer, 'meld').reason, 'disabled');
      assert.equal(row(answer, 'meld').environment, 'sandbox');
      assert.equal(row(answer, 'meld').providerMinimum, null);
      assert.equal(row(answer, 'bitso').status, 'indicative');
      assert.equal(row(answer, 'moonpay').status, direction === 'deposit' ? 'setup_required' : 'unavailable');
      assert.equal(calls.length, 1);
      assert.equal(meldCalls.length, 0);
      assert(calls.every(call => call.payload == null && !call.config.headers?.Authorization));
      assert(answer.options.every(option => !option.executable && option.netReceive == null && option.rank == null));
    }
  }
});

test('production Meld estimates expose their actual debit and never outrank verified quotes for a smaller debit', async () => {
  const calls = [];
  const meldCalls = [];
  const answer = await getWormFundingOptions({ ...options({ calls, meldCalls }),
    env: { ...accountEnvironment, WORM_MELD_ENABLED: 'true', WORM_MELD_ENVIRONMENT: 'production' }, direction: 'deposit',
    mxnAmount: '100', walletAddress: WALLET, etherfuseAccount, meldCustomerId: 'MeldTestCustomer', allowMeldQuote: true });
  assert.equal(answer.bestProviderId, 'etherfuse');
  assert.equal(answer.rankingScope, 'provider_net_receive');
  assert.deepEqual(answer.debit, { asset: 'MXN', amount: '100' });
  assert.equal(row(answer, 'meld').status, 'provider_estimate');
  assert.equal(row(answer, 'meld').reason, 'requires_requote');
  assert.deepEqual(row(answer, 'meld').debit, { asset: 'MXN', amount: '103' });
  assert.deepEqual(row(answer, 'meld').netReceive, { asset: 'USDC', amount: '4.9' });
  assert.equal(row(answer, 'meld').rank, null);
  assert.equal(row(answer, 'meld').requiresRequote, true);
  assert.equal(row(answer, 'meld').eligibility, 'not_checked');
  assert.equal(row(answer, 'meld').expiresAt, null);
  assert.deepEqual(row(answer, 'meld').route, ['SPEI', 'DUENETWORK via Meld', 'Solana USDC']);
  assert.equal(row(answer, 'meld').fees[0].asset, null);
  assert.deepEqual(row(answer, 'etherfuse').netReceive, { asset: 'USDC', amount: '4.8' });
  assert.equal(row(answer, 'etherfuse').rank, 1);
  assert.equal(row(answer, 'bitso').rank, null);
  assert(answer.options.every(option => !option.executable));
  const etherfuse = calls.find(call => call.url.pathname.endsWith(`/${ORGANIZATION}/quote`));
  assert.deepEqual(etherfuse.payload, {
    source: { type: 'stored', id: BANK }, destination: { type: 'stored', id: WALLET_ACCOUNT },
    sourceAsset: 'MXN', destinationAsset: WORM_USDC_MINT, sourceAmount: '100',
    sourceRail: 'spei', destinationRail: 'solana', partnerFeeBpsOverride: 0,
  });
  assert.deepEqual(meldCalls, [{ direction: 'deposit', sourceAmount: 100,
    walletAddress: WALLET, customerId: 'MeldTestCustomer' }]);
  assert(!JSON.stringify(answer).includes('fixture:token'));
  assert(!JSON.stringify(answer).includes(QUOTE));
});

test('enabled Meld requires trusted sign-in authorization before calling the adapter', async () => {
  for (const allowMeldQuote of [undefined, false]) {
    const meldCalls = [];
    const answer = await getWormFundingOptions({ ...options({ meldCalls }),
      env: { WORM_MELD_ENABLED: 'true' }, direction: 'deposit', mxnAmount: 100, allowMeldQuote });
    assert.equal(row(answer, 'meld').status, 'setup_required');
    assert.equal(row(answer, 'meld').reason, 'sign_in_for_meld');
    assert.equal(meldCalls.length, 0);
    assert.equal(answer.bestProviderId, null);
  }
});

test('cash-out uses one USDC input for both providers and ranks the net MXN payout before wallet gas', async () => {
  const calls = [];
  const meldCalls = [];
  const answer = await getWormFundingOptions({ ...options({ calls, meldCalls }),
    env: { ...accountEnvironment, WORM_MELD_ENABLED: 'true', WORM_MELD_ENVIRONMENT: 'production' }, direction: 'cashout',
    mxnAmount: 100, usdcAmount: '5', walletAddress: WALLET, etherfuseAccount, allowMeldQuote: true });
  assert.deepEqual(answer.debit, { asset: 'USDC', amount: '5' });
  assert.deepEqual(row(answer, 'etherfuse').netReceive, { asset: 'MXN', amount: '95' });
  assert.equal(answer.bestProviderId, 'etherfuse');
  assert.equal(answer.rankingScope, 'provider_net_receive_before_wallet_gas');
  assert.equal(row(answer, 'etherfuse').expiresAt, new Date(CLOCK + 120_000).toISOString());
  assert.equal(answer.debitBasis, 'source_amount');
  const etherfuse = calls.find(call => call.url.pathname.endsWith(`/${ORGANIZATION}/quote`));
  assert.equal(etherfuse.payload.source.id, WALLET_ACCOUNT);
  assert.equal(etherfuse.payload.sourceAsset, WORM_USDC_MINT);
  assert.equal(etherfuse.payload.sourceRail, 'solana');
  assert.equal(etherfuse.payload.destination.id, BANK);
  assert.equal(etherfuse.payload.destinationAsset, 'MXN');
  assert.equal(etherfuse.payload.sourceAmount, '5');
  assert.deepEqual(meldCalls, [{ direction: 'withdrawal', sourceAmount: '5', walletAddress: WALLET, customerId: undefined }]);
  assert.deepEqual(row(answer, 'meld').debit, answer.debit);
  assert.deepEqual(row(answer, 'meld').netReceive, { asset: 'MXN', amount: '94' });
  assert.equal(row(answer, 'meld').rank, null);
  assert.equal(row(answer, 'meld').status, 'provider_estimate');
  assert.deepEqual(row(answer, 'meld').route, ['Solana USDC', 'DUENETWORK via Meld', 'SPEI']);
});

test('a nominal MXN withdrawal target is passed as output mode rather than synthesizing a Meld USDC input', async () => {
  const meldCalls = [];
  const answer = await getWormFundingOptions({ ...options({ meldCalls }),
    env: { ...accountEnvironment, WORM_MELD_ENABLED: 'true', WORM_MELD_ENVIRONMENT: 'production' },
    direction: 'cashout', mxnAmount: 100, walletAddress: WALLET, etherfuseAccount, allowMeldQuote: true });
  assert.deepEqual(meldCalls, [{ direction: 'withdrawal', destinationAmountMxn: 100, walletAddress: WALLET, customerId: undefined }]);
  assert.deepEqual(answer.debit, { asset: 'USDC', amount: '5' });
  assert.equal(answer.debitBasis, 'reference_fx');
  assert.equal(row(answer, 'meld').reason, 'output_amount_quote_unsupported');
  assert.equal(row(answer, 'meld').netReceive, null);
  assert.equal(row(answer, 'meld').rank, null);
  assert.equal(row(answer, 'etherfuse').expiresAt, new Date(CLOCK + 30_000).toISOString());
});

test('production quote failures are isolated and stale FX never amounts a new cash-out', async () => {
  const calls = [];
  const stale = options({ calls, fxTime: CLOCK - 150_000,
    meldReply: { reason: 'meld_access_denied', quotes: [], alternatives: [] } });
  const account = { env: { ...accountEnvironment, WORM_MELD_ENABLED: 'true' }, direction: 'cashout',
    mxnAmount: 300, walletAddress: WALLET, etherfuseAccount, allowMeldQuote: true };
  const empty = await getWormFundingOptions({ ...stale, ...account });
  assert.equal(empty.debit, null);
  assert.equal(empty.referenceRateMxn, null);
  assert.equal(empty.bestProviderId, null);
  assert(calls.every(call => call.payload == null));

  const exact = await getWormFundingOptions({ ...stale, ...account, usdcAmount: '15.000001' });
  assert.deepEqual(exact.debit, { asset: 'USDC', amount: '15.000001' });
  assert.equal(exact.bestProviderId, 'etherfuse');
  assert.equal(row(exact, 'meld').reason, 'meld_access_denied');
  assert.equal(row(exact, 'meld').status, 'unavailable');
});

test('Etherfuse requires a matching stored wallet, ready rails and a matching unexpired native quote', async () => {
  for (const settings of [
    { etherfusePatch: { expiresAt: new Date(CLOCK).toISOString() } },
    { etherfusePatch: { destinationAsset: DEVNET_MINT } },
    { etherfusePatch: { destinationRail: 'polygon' } },
    { etherfusePatch: { fees: [{ type: 'partnerFee', asset: 'MXN', amount: '0.01' }] } },
    { ready: false },
  ]) {
    const answer = await getWormFundingOptions({ ...options(settings), env: { ...accountEnvironment, WORM_MELD_ENABLED: 'false' },
      direction: 'deposit', mxnAmount: 300, walletAddress: WALLET, etherfuseAccount });
    assert.equal(answer.bestProviderId, null);
    assert.equal(row(answer, 'etherfuse').netReceive, null);
  }
  const calls = [];
  const answer = await getWormFundingOptions({ ...options({ calls }), env: accountEnvironment, direction: 'cashout',
    mxnAmount: 100, walletAddress: WALLET, etherfuseAccount: { ...etherfuseAccount, walletAddress: DEVNET_MINT } });
  assert.equal(row(answer, 'etherfuse').reason, 'wallet_binding_mismatch');
  assert.equal(calls.some(call => call.url.hostname.includes('etherfuse')), false);
});

test('sandbox quotes never rank, remain devnet-bound, and cannot request an out-of-cap Etherfuse deposit', async () => {
  const calls = [];
  const env = { WORM_ETHERFUSE_ENVIRONMENT: 'sandbox', WORM_ETHERFUSE_API_KEY: 'Api_sand:fixture:token',
    WORM_MELD_ENVIRONMENT: 'sandbox', WORM_MELD_ENABLED: 'true', WORM_MELD_API_KEY: 'fixture:token' };
  const args = { ...options({ calls }), env, direction: 'deposit', walletAddress: WALLET, etherfuseAccount, allowMeldQuote: true };
  const sandbox = await getWormFundingOptions({ ...args, mxnAmount: 300 });
  assert.equal(row(sandbox, 'etherfuse').status, 'sandbox_quote');
  assert.equal(row(sandbox, 'etherfuse').rank, null);
  assert.equal(row(sandbox, 'meld').status, 'sandbox_quote');
  assert.equal(row(sandbox, 'meld').rank, null);
  assert.equal(row(sandbox, 'meld').executable, false);
  assert.deepEqual(row(sandbox, 'meld').debit, { asset: 'MXN', amount: '103' });
  assert.equal(sandbox.bestProviderId, null);
  const quote = calls.find(call => call.url.pathname.endsWith(`/${ORGANIZATION}/quote`));
  assert.equal(quote.url.origin, 'https://api.sand.etherfuse.com');
  assert.equal(quote.payload.destinationAsset, DEVNET_MINT);
  calls.length = 0;
  const aboveCap = await getWormFundingOptions({ ...args, mxnAmount: 1000 });
  assert.equal(row(aboveCap, 'etherfuse').reason, 'sandbox_amount_limit');
  assert(!calls.some(call => call.url.hostname.includes('etherfuse')));
});

test('provider minimums and externally malformed request inputs fail closed', async () => {
  const calls = [];
  const alternatives = [{ serviceProvider: 'ANOTHER_PROVIDER', speiVerified: false }];
  const answer = await getWormFundingOptions({ ...options({ calls, meldReply: {
    reason: 'outside_provider_limits', quotes: [], alternatives, providerMinimum: { asset: 'MXN', amount: '200' },
  } }), env: { ...accountEnvironment, WORM_MELD_ENABLED: 'true' },
  direction: 'deposit', mxnAmount: 100, allowMeldQuote: true });
  assert.equal(row(answer, 'meld').status, 'unavailable');
  assert.equal(row(answer, 'meld').reason, 'outside_provider_limits');
  assert.deepEqual(row(answer, 'meld').providerMinimum, { asset: 'MXN', amount: '200' });
  assert.deepEqual(row(answer, 'meld').alternativeRoutes, alternatives);
  assert(!calls.some(call => call.payload));
  for (const bad of [{ mxnAmount: '1e2' }, { mxnAmount: 99 }, { direction: 'buy' }, { walletAddress: '1'.repeat(32) },
    { walletAddress: 'z'.repeat(44) }, { walletAddress: '0x12345' }, { usdcAmount: '5' }]) {
    await assert.rejects(getWormFundingOptions({ direction: 'deposit', mxnAmount: 100, ...options(), ...bad }),
      { code: 'invalid_query' });
  }
});

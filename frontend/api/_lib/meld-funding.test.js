import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createMeldFundingQuoteService } from './meld-funding.js';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const KEY = 'unit-test-only-not-a-real-key';
const CURRENCY = 'USDC_SOLANA';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const currencies = { currencies: [{ currencyCode: CURRENCY, chainCode: 'SOLANA', contract: MINT, decimalPlaces: 6 }] };

function route(deposit, name = 'SPEI', partner = 'DUENETWORK') {
  return { partner, source: deposit ? 'MXN' : CURRENCY, destination: deposit ? CURRENCY : 'MXN',
    paymentMethods: [{ paymentType: 'BANK_TRANSFER', name, headlessSupported: true,
      limits: { currencyCode: 'MXN', min: 50, max: 4_000_000 } }] };
}

function quote(deposit, overrides = {}) {
  return { countryCode: 'MX', serviceProvider: 'DUENETWORK', paymentMethodType: 'SPEI',
    sourceCurrencyCode: deposit ? 'MXN' : CURRENCY, destinationCurrencyCode: deposit ? CURRENCY : 'MXN',
    transactionType: deposit ? 'CRYPTO_PURCHASE' : 'CRYPTO_SELL',
    sourceAmount: deposit ? 103 : 10, destinationAmount: deposit ? 4.9 : 180,
    networkFee: 1, transactionFee: 2, partnerFee: 0, totalFee: 3, ...overrides };
}

function setup({ environment, replies = {}, apiKey = KEY } = {}) {
  const calls = [];
  const service = createMeldFundingQuoteService({ apiKey, ...(environment == null ? {} : { environment }), now: () => NOW,
    async fetchImpl(url, options) {
      calls.push({ url, options });
      if (replies.fetchError) throw new Error(`Sensitive provider error ${KEY}`);
      const deposit = url.includes('/CRYPTO_ONRAMP/') || url.includes('/CRYPTO_VIRTUAL_ACCOUNT_ONRAMP/')
        || (options.body && JSON.parse(options.body).sourceCurrencyCode === 'MXN');
      if (url.includes('/supported/currencies')) return Response.json(replies.currencies ?? currencies);
      if (url.includes('/CRYPTO_VIRTUAL_ACCOUNT_ONRAMP/')) return Response.json(replies.virtualAccountRoutes ?? []);
      if (url.includes('/supported/routes/')) return Response.json(replies.routes ?? [route(deposit)]);
      if (url.includes('/payments/crypto/quote?')) return Response.json(replies.quote ?? { quotes: [quote(deposit)] }, { status: replies.status ?? 200 });
      throw new Error('Unexpected request');
    },
  });
  return { service, calls };
}

test('defaults to sandbox, prices both input assets, and preserves actual provider net and debit without guessing fees', async () => {
  const { service, calls } = setup();
  for (const [direction, sourceAmount, debit, receive] of [
    ['deposit', '100', { asset: 'MXN', amount: '103' }, { asset: 'USDC', amount: '4.9' }],
    ['withdrawal', '10', { asset: 'USDC', amount: '10' }, { asset: 'MXN', amount: '180' }],
  ]) {
    const result = await service.quote({ direction, sourceAmount });
    assert.equal(result.status, 'quoted');
    assert.equal(result.environment, 'sandbox');
    assert.equal(result.amountMode, 'source');
    assert.deepEqual(result.requestedAmount, { asset: direction === 'deposit' ? 'MXN' : 'USDC', amount: sourceAmount });
    assert.equal(result.reason, 'provider_requirements_not_checked');
    assert.equal(result.executable, false);
    assert.equal(result.pronosSubsidyMxn, '0');
    assert.equal(result.pronosFeeMxn, null);
    assert.equal(result.quotedAt, '2026-12-01T10:00:00.000Z');
    const row = result.quotes[0];
    assert.deepEqual(row.debit, debit);
    assert.deepEqual(row.estimatedReceive, receive);
    assert.equal(row.minimumReceive, null);
    assert.equal(row.eligibility, 'not_checked');
    assert.equal(row.feeRowsAreAdditive, false);
    assert.equal(row.expiresAt, null);
    assert.equal(row.requiresRequote, true);
    assert.ok(row.fees.every(fee => fee.asset === null && fee.currencyStatus === 'not_documented' && fee.includedInEstimate));
    assert.equal(row.fees.find(fee => fee.type === 'total_fee').amount, '3');
  }
  assert.equal(calls.length, 7);
  assert.ok(calls.every(({ url, options }) => url.startsWith('https://api-sb.meld.io/')
    && options.headers.Authorization === `BASIC ${KEY}` && options.headers['Meld-Version'] === '2026-05-01'
    && options.credentials === 'omit' && options.redirect === 'error' && options.cache === 'no-store'));
  const posts = calls.filter(({ options }) => options.method === 'POST');
  assert.equal(posts.length, 2);
  assert.ok(posts.every(({ url }) => url.endsWith('?integrationMode=HEADLESS&includeSwap=false')));
  assert.deepEqual(posts.map(({ options }) => JSON.parse(options.body)), [
    { countryCode: 'MX', sourceCurrencyCode: 'MXN', destinationCurrencyCode: CURRENCY,
      sourceAmount: 100, paymentMethodType: 'SPEI', serviceProviders: ['DUENETWORK'], destinationNetworkCode: 'SOLANA' },
    { countryCode: 'MX', sourceCurrencyCode: CURRENCY, destinationCurrencyCode: 'MXN',
      sourceAmount: 10, paymentMethodType: 'SPEI', serviceProviders: ['DUENETWORK'] },
  ]);
  assert.ok(!JSON.stringify(await service.quote({ direction: 'deposit', sourceAmount: '100' })).includes(KEY));
});

test('requires explicit production selection and safely reports missing or rejected configuration', async () => {
  const live = setup({ environment: 'production' });
  assert.equal((await live.service.quote({ direction: 'withdrawal', sourceAmount: '5' })).status, 'quoted');
  assert.ok(live.calls.every(({ url }) => url.startsWith('https://api.meld.io/')));
  const missing = setup({ apiKey: '' });
  const unavailable = await missing.service.quote({ direction: 'deposit', sourceAmount: 100 });
  assert.equal(unavailable.reason, 'meld_not_configured');
  assert.deepEqual(unavailable.requestedAmount, { asset: 'MXN', amount: '100' });
  assert.equal(missing.calls.length, 0);
  const wrongEnvironment = setup({ environment: 'live' });
  assert.equal((await wrongEnvironment.service.quote({ direction: 'deposit', sourceAmount: 100 })).reason, 'meld_environment_invalid');
  assert.equal(wrongEnvironment.calls.length, 0);
  for (const [status, code, reason] of [[401, 'UNAUTHORIZED', 'meld_credentials_rejected'],
    [403, 'WHITELABEL_NOT_ENABLED', 'meld_headless_not_enabled'], [403, 'KYC_NOT_COMPLETED', 'meld_verification_required'],
    [403, 'FORBIDDEN', 'meld_access_denied'], [408, 'QUOTE_TIMEOUT', 'meld_quote_timeout']]) {
    const rejected = setup({ replies: { status, quote: { code, message: `Sensitive ${KEY}` } } });
    const result = await rejected.service.quote({ direction: 'deposit', sourceAmount: 100 });
    assert.equal(result.reason, reason);
    assert.ok(!JSON.stringify(result).includes(KEY));
  }
  const failed = setup({ replies: { fetchError: true } });
  assert.equal((await failed.service.quote({ direction: 'deposit', sourceAmount: 100 })).reason, 'meld_provider_unavailable');
});

test('never converts an MXN cashout target into a nominal USDC input', async () => {
  const { service, calls } = setup();
  const result = await service.quote({ direction: 'withdrawal', destinationAmountMxn: 300 });
  assert.equal(result.reason, 'output_amount_quote_unsupported');
  assert.equal(result.amountMode, 'destination');
  assert.deepEqual(result.requestedAmount, { asset: 'MXN', amount: '300' });
  assert.equal(result.quotes.length, 0);
  assert.equal(calls.length, 0);
});

test('does not relabel generic bank transfer coverage as verified SPEI', async () => {
  // Mirrors the public 2026-12-01 sandbox and production MXN onramp catalog.
  const { service, calls } = setup({ replies: { routes: [route(true, 'LOCAL_BANK_TRANSFER', 'YELLOWCARD')] } });
  const result = await service.quote({ direction: 'deposit', sourceAmount: 100 });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.reason, 'spei_route_unverified');
  assert.equal(result.quotes.length, 0);
  assert.equal(result.alternatives[0].serviceProvider, 'YELLOWCARD');
  assert.equal(result.alternatives[0].speiVerified, false);
  assert.equal(calls.length, 3);
  const sandboxSell = setup({ replies: { routes: [route(false, 'PAYOUT_TO_BANK', 'YELLOWCARD')] } });
  assert.equal((await sandboxSell.service.quote({ direction: 'withdrawal', sourceAmount: '10' })).reason, 'spei_route_unverified');
});

test('requires native mint and account-specific headless SPEI coverage before querying prices', async () => {
  const malformed = setup({ replies: { currencies: { currencies: {} } } });
  assert.equal((await malformed.service.quote({ direction: 'deposit', sourceAmount: 100 })).reason, 'meld_native_usdc_unavailable');
  for (const broken of [{ ...currencies.currencies[0], contract: 'different-token-mint' },
    { ...currencies.currencies[0], chainCode: 'ETH' }, { ...currencies.currencies[0], decimalPlaces: 18 }]) {
    const { service, calls } = setup({ replies: { currencies: { currencies: [broken] } } });
    assert.equal((await service.quote({ direction: 'deposit', sourceAmount: 100 })).reason, 'meld_native_usdc_unavailable');
    assert.equal(calls.length, 3);
  }
  const nonHeadless = route(true);
  nonHeadless.paymentMethods[0].headlessSupported = false;
  const { service, calls } = setup({ replies: { routes: [nonHeadless] } });
  assert.equal((await service.quote({ direction: 'deposit', sourceAmount: 100 })).reason, 'meld_route_unavailable');
  assert.equal(calls.length, 3);
  const tooSmall = setup();
  assert.equal((await tooSmall.service.quote({ direction: 'deposit', sourceAmount: 10 })).reason, 'outside_provider_limits');
  assert.equal(tooSmall.calls.length, 3);
});

test('lists production SPEI standing-account availability without claiming a quote or creating instructions', async () => {
  // Mirrors the separate public production VA category, absent from sandbox on
  // 2026-12-01. The normal onramp still only exposes generic Yellow Card bank payin.
  const { service, calls } = setup({ environment: 'production', replies: {
    routes: [route(true, 'LOCAL_BANK_TRANSFER', 'YELLOWCARD')], virtualAccountRoutes: [route(true)],
  } });
  const result = await service.quote({ direction: 'deposit', sourceAmount: 100 });
  assert.equal(result.status, 'route_listed');
  assert.equal(result.reason, 'virtual_account_quote_unverified');
  assert.equal(result.routeCategory, 'CRYPTO_VIRTUAL_ACCOUNT_ONRAMP');
  assert.equal(result.depositMode, 'standing_virtual_account');
  assert.equal(result.routes[0].serviceProvider, 'DUENETWORK');
  assert.equal(result.routes[0].speiVerified, true);
  assert.equal(result.quotes.length, 0);
  assert.equal(result.executable, false);
  assert.equal(result.quotedAt, null);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ options }) => options.method === 'GET'));
  const ambiguous = setup({ replies: { virtualAccountRoutes: [route(true)] } });
  const sameProvider = await ambiguous.service.quote({ direction: 'deposit', sourceAmount: 100 });
  assert.equal(sameProvider.status, 'route_listed');
  assert.equal(sameProvider.quotes.length, 0);
  assert.ok(ambiguous.calls.every(({ options }) => options.method === 'GET'));
});

test('rejects swap fallback, mismatched chain or rail, widget rows, and malformed prices', async () => {
  for (const changes of [{ transactionType: 'CRYPTO_PURCHASE_SWAP' }, { destinationCurrencyCode: 'USDC_BASE' },
    { destinationNetworkCode: 'ETH' }, { integrationMode: 'WIDGET' }, { countryCode: 'US' },
    { paymentMethodType: 'LOCAL_BANK_TRANSFER' }, { serviceProvider: 'UNKNOWN_PROVIDER' },
    { destinationAmount: -1 }, { sourceAmount: null }, { networkFee: -1 }, { destinationAmount: 'NaN' }]) {
    const { service } = setup({ replies: { quote: { quotes: [quote(true, changes)] } } });
    const result = await service.quote({ direction: 'deposit', sourceAmount: 100 });
    assert.equal(result.reason, 'meld_no_direct_spei_quote');
    assert.equal(result.quotes.length, 0);
  }
  const absentFee = setup({ replies: { quote: { quotes: [quote(true, { networkFee: null, totalFee: undefined })] } } });
  const row = (await absentFee.service.quote({ direction: 'deposit', sourceAmount: 100 })).quotes[0];
  assert.equal(row.fees[0].amount, null);
  assert.equal(row.fees[0].includedInEstimate, false);
  const kyc = setup({ replies: { quote: { quotes: [quote(true, { customerKyc: { reachable: false } })] } } });
  assert.equal((await kyc.service.quote({ direction: 'deposit', sourceAmount: 100 })).quotes[0].eligibility, 'verification_required');
});

test('rejects ambiguous amounts and invalid identity inputs without making requests', async () => {
  const { service, calls } = setup();
  for (const input of [null, { direction: 'deposit', sourceAmount: 0 }, { direction: 'deposit', sourceAmount: '100.001' },
    { direction: 'withdrawal', sourceAmount: '1.0000001' }, { direction: 'withdrawal', sourceAmount: '1e3' },
    { direction: 'deposit', sourceAmount: 100, walletAddress: '0x-evm-address' },
    { direction: 'deposit', sourceAmount: 100, customerId: 'unsafe\nvalue' }, { direction: 'sell', sourceAmount: 100 }]) {
    assert.equal((await service.quote(input)).reason, 'invalid_request');
  }
  assert.equal(calls.length, 0);
});

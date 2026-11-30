import { checkoutData, publicJson } from './mxn-checkout-data.js';
import { checkoutError, FX_TTL_MS, TICKETS_MXN, units } from './mxn-checkout-quote.js';
import { createMeldFundingQuoteService } from './meld-funding.js';

export const WORM_FUNDING_NETWORK = 'solana';
export const WORM_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const UNIT = 1_000_000n;
const QUOTE_TTL_MS = 30_000;
const MAX_CLOCK_SKEW_MS = 5_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const FEE_ASSET = /^[A-Za-z0-9:_-]{1,72}$/;
const ETHERFUSE_ORIGINS = { production: 'https://api.etherfuse.com', sandbox: 'https://api.sand.etherfuse.com' };

const PROVIDERS = [
  { id: 'etherfuse', name: 'Etherfuse', route: ['SPEI', 'Etherfuse', 'Solana USDC'],
    sourceUrl: 'https://docs.etherfuse.com/v2/guides/chains/solana' },
  { id: 'meld', name: 'Meld', route: [],
    sourceUrl: 'https://docs.meld.io/llms.txt' },
  { id: 'bitso', name: 'Bitso', route: ['SPEI', 'Bitso', 'Solana USDC'],
    sourceUrl: 'https://docs.bitso.com/bitso-payouts-funding/docs/how-to-complete-a-usdc-payout' },
  { id: 'moonpay', name: 'MoonPay via Turnkey', route: ['Fiat payment', 'MoonPay', 'Solana USDC'],
    sourceUrl: 'https://dev.moonpay.com/widget/on-ramp-integrate-using-simple-url' },
];

function isSolanaAddress(value) {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  const numeric = [...value].reduce((accumulator, digit) => accumulator * 58n + BigInt(BASE58.indexOf(digit)), 0n);
  const leadingZeros = /^1*/.exec(value)[0].length;
  const significantBytes = numeric ? Math.ceil(numeric.toString(16).length / 2) : 0;
  return leadingZeros + significantBytes === 32;
}

function decimal(rawAmount) {
  const fraction = (rawAmount % UNIT).toString().padStart(6, '0').replace(/0+$/, '');
  return `${rawAmount / UNIT}${fraction ? `.${fraction}` : ''}`;
}

function money(asset, rawAmount) {
  return { asset, amount: decimal(rawAmount) };
}

function quoteAmount(value, zero = false) {
  return units(value, 'invalid_provider_quote', { zero });
}

function result(status, reason, extra = {}) {
  return { status, reason, environment: null, netReceive: null, fees: [], expiresAt: null, rank: null,
    providerMinimum: null, executable: false, ...extra };
}

function providerFailure(error, environment) {
  const setup = [401, 403, 404, 409].includes(error?.httpStatus);
  return result(setup ? 'setup_required' : 'unavailable', setup ? 'provider_access_required' : 'quote_unavailable',
    { environment });
}

function providerJson(fetchImpl, url, { body, headers = {} } = {}) {
  return publicJson(async (target, options) => {
    const response = await fetchImpl(target, {
      ...options, cache: 'no-store', headers: { Accept: 'application/json', ...options.headers, ...headers },
    });
    if (!response.ok || response.redirected) {
      throw Object.assign(new Error('funding_provider_unavailable'), { httpStatus: response.status });
    }
    return response;
  }, url, body);
}

async function bitsoReference(fx, now, deposit) {
  try {
    const { bid, ask, timeMs } = await fx();
    const bidRate = units(bid, 'invalid_fx');
    const askRate = units(ask, 'invalid_fx');
    const checkedAt = now();
    const expiresAt = Math.min(checkedAt + QUOTE_TTL_MS, timeMs + FX_TTL_MS);
    if (!Number.isSafeInteger(timeMs) || timeMs > checkedAt + MAX_CLOCK_SKEW_MS
      || expiresAt <= checkedAt || bidRate > askRate) return null;
    return { rate: deposit ? askRate : bidRate, expiresAt };
  } catch {
    return null;
  }
}

function providerQuote({ environment, netReceive, fees, expiresAt }) {
  const live = environment === 'production';
  return result(live ? 'quoted' : 'sandbox_quote', live ? 'provider_net_quote' : 'sandbox_provider_net_quote', {
    environment, netReceive, fees, expiresAt: new Date(expiresAt).toISOString(),
  });
}

async function etherfuseQuote({ deposit, debit, env, fetchImpl, now, walletAddress, etherfuseAccount }) {
  const environment = env.WORM_ETHERFUSE_ENVIRONMENT || 'production';
  if (!Object.hasOwn(ETHERFUSE_ORIGINS, environment)) return result('setup_required', 'provider_access_required');
  if (environment === 'sandbox' && deposit && Number(debit.amount) > 500) {
    return result('unavailable', 'sandbox_amount_limit', { environment, providerMaximum: { asset: 'MXN', amount: '500' } });
  }
  if (!walletAddress || !etherfuseAccount) return result('setup_required', 'customer_payment_accounts_required', { environment });
  const { organizationId, bankPaymentAccountId, walletPaymentAccountId } = etherfuseAccount;
  // The read API omits the account identifier. The caller must load this binding from trusted user records.
  if (etherfuseAccount.walletAddress !== walletAddress || ![organizationId, bankPaymentAccountId, walletPaymentAccountId]
    .every(value => typeof value === 'string' && UUID.test(value)) || bankPaymentAccountId === walletPaymentAccountId) {
    return result('setup_required', 'wallet_binding_mismatch', { environment });
  }
  if (!debit) return result('unavailable', 'reference_fx_unavailable', { environment });
  const apiKey = env.WORM_ETHERFUSE_API_KEY;
  const prefix = environment === 'sandbox' ? /^api_sand[:_][!-~]+$/i : /^api_prod[:_][!-~]+$/i;
  if (typeof apiKey !== 'string' || !prefix.test(apiKey)) return result('setup_required', 'provider_access_required', { environment });

  const origin = ETHERFUSE_ORIGINS[environment];
  const base = `${origin}/organization/${organizationId}`;
  const mint = environment === 'sandbox' ? DEVNET_USDC_MINT : WORM_USDC_MINT;
  const headers = { Authorization: apiKey };
  try {
    const [wallet, bank] = await Promise.all([walletPaymentAccountId, bankPaymentAccountId].map(id =>
      providerJson(fetchImpl, `${base}/payment_account/${id}`, { headers })));
    const walletDirection = deposit ? 'destination' : 'source';
    const bankDirection = deposit ? 'source' : 'destination';
    if (wallet?.kind !== 'wallet' || wallet.id !== walletPaymentAccountId || bank?.kind !== 'bank'
      || bank.id !== bankPaymentAccountId || wallet.rails?.solana?.[walletDirection]?.status !== 'ready'
      || bank.rails?.spei?.currency !== 'MXN' || bank.rails.spei[bankDirection]?.status !== 'ready') {
      return result('setup_required', 'customer_payment_accounts_required', { environment });
    }
    const body = {
      source: { type: 'stored', id: deposit ? bankPaymentAccountId : walletPaymentAccountId },
      destination: { type: 'stored', id: deposit ? walletPaymentAccountId : bankPaymentAccountId },
      sourceAsset: deposit ? 'MXN' : mint, destinationAsset: deposit ? mint : 'MXN',
      sourceAmount: debit.amount,
      sourceRail: deposit ? 'spei' : 'solana', destinationRail: deposit ? 'solana' : 'spei',
      partnerFeeBpsOverride: 0,
    };
    const quote = await providerJson(fetchImpl, `${base}/quote`, { body, headers });
    const checkedAt = now();
    const createdAt = Date.parse(quote?.createdAt);
    const expiresAt = Date.parse(quote?.expiresAt);
    if (!UUID.test(quote?.quoteId ?? '') || !Array.isArray(quote.fees) || !Number.isFinite(expiresAt)
      || expiresAt <= checkedAt || !Number.isFinite(createdAt) || createdAt > checkedAt + MAX_CLOCK_SKEW_MS
      || expiresAt - createdAt > FX_TTL_MS + MAX_CLOCK_SKEW_MS || expiresAt <= createdAt
      || quote.sourceAsset !== body.sourceAsset || quote.destinationAsset !== body.destinationAsset
      || quote.sourceRail !== body.sourceRail || quote.destinationRail !== body.destinationRail
      || quoteAmount(quote.sourceAmount) !== quoteAmount(debit.amount)) throw checkoutError('invalid_provider_quote');

    const feeTotal = quoteAmount(quote.feeAmount, true);
    if (feeTotal >= quoteAmount(debit.amount)) throw checkoutError('invalid_provider_quote');
    const fees = quote.fees.map(({ type, asset, amount }) => {
      if (typeof type !== 'string' || typeof asset !== 'string' || !FEE_ASSET.test(type) || !FEE_ASSET.test(asset)) {
        throw checkoutError('invalid_provider_quote');
      }
      const value = quoteAmount(amount, true);
      if (type === 'partnerFee' && value !== 0n) throw checkoutError('invalid_provider_quote');
      return { type, ...money(asset === mint ? 'USDC' : asset, value) };
    });
    fees.unshift({ type: 'total_fee', ...money(debit.asset, feeTotal) });
    return providerQuote({ environment, netReceive: money(deposit ? 'USDC' : 'MXN', quoteAmount(quote.destinationAmount)),
      fees, expiresAt });
  } catch (error) {
    return providerFailure(error, environment);
  }
}

async function meldQuote({ deposit, amountMxn, exactUsdc, env, allowMeldQuote, walletAddress, meldCustomerId, meld }) {
  const environment = env.WORM_MELD_ENVIRONMENT || 'sandbox';
  if (env.WORM_MELD_ENABLED !== 'true') return result('optional', 'disabled', { environment });
  if (!allowMeldQuote) return result('setup_required', 'sign_in_for_meld', { environment });
  const input = deposit ? { direction: 'deposit', sourceAmount: amountMxn }
    : exactUsdc == null ? { direction: 'withdrawal', destinationAmountMxn: amountMxn }
      : { direction: 'withdrawal', sourceAmount: decimal(exactUsdc) };
  const quoted = await meld.quote({ ...input, walletAddress: walletAddress || undefined, customerId: meldCustomerId });
  const quote = quoted.quotes[0];
  if (!quote) {
    const listed = quoted.status === 'route_listed' && quoted.routes?.[0];
    return result(listed ? 'route_listed' : 'unavailable', quoted.reason, {
      environment, alternativeRoutes: quoted.alternatives, providerMinimum: listed?.providerMinimum ?? quoted.providerMinimum ?? null,
      ...(listed ? { route: ['SPEI', `${listed.serviceProvider} via Meld`, 'Solana USDC'], depositMode: quoted.depositMode } : {}),
    });
  }
  const route = ['SPEI', `${quote.serviceProvider} via Meld`, 'Solana USDC'];
  return result(environment === 'sandbox' ? 'sandbox_quote' : 'provider_estimate', 'requires_requote', {
    environment, route: deposit ? route : route.reverse(), debit: quote.debit,
    netReceive: quote.estimatedReceive, fees: quote.fees, expiresAt: quote.expiresAt,
    requiresRequote: quote.requiresRequote, eligibility: quote.eligibility,
  });
}

// Identity and payment account IDs are optional trusted server context. Public callers omit them all.
export async function getWormFundingOptions({ direction, mxnAmount, walletAddress = null, usdcAmount, etherfuseAccount,
  meldCustomerId, allowMeldQuote = false, fetchImpl = globalThis.fetch, env = process.env, now = Date.now,
  fx = checkoutData({ fetchImpl, now }).fx, meld = createMeldFundingQuoteService({
    apiKey: env.WORM_MELD_API_KEY, environment: env.WORM_MELD_ENVIRONMENT || 'sandbox', fetchImpl, now, timeoutMs: 4_500,
  }) } = {}) {
  const amountMxn = typeof mxnAmount === 'string' && /^(100|300|1000)$/.test(mxnAmount) ? Number(mxnAmount) : mxnAmount;
  if (!['deposit', 'cashout'].includes(direction) || !TICKETS_MXN.includes(amountMxn)
    || (walletAddress != null && (!isSolanaAddress(walletAddress) || walletAddress === '1'.repeat(32)))
    || (meldCustomerId != null && (typeof meldCustomerId !== 'string' || !/^[A-Za-z0-9]{1,80}$/.test(meldCustomerId)))
    || (direction === 'deposit' && usdcAmount != null)) throw checkoutError('invalid_query');
  const deposit = direction === 'deposit';
  const exactUsdc = usdcAmount == null ? null : units(usdcAmount, 'invalid_query');
  const reference = await bitsoReference(fx, now, deposit);
  const debitUsdc = exactUsdc ?? (reference ? BigInt(amountMxn) * UNIT ** 2n / reference.rate : null);
  const debit = deposit ? { asset: 'MXN', amount: String(amountMxn) }
    : debitUsdc > 0n ? money('USDC', debitUsdc) : null;
  const context = { deposit, debit, env, fetchImpl, now, walletAddress, etherfuseAccount, meldCustomerId };
  const providerResults = await Promise.all([
    etherfuseQuote(context),
    meldQuote({ deposit, amountMxn, exactUsdc, env, allowMeldQuote, walletAddress, meldCustomerId, meld }),
    reference ? result('indicative', 'partner_quote_required', {
      expiresAt: new Date(reference.expiresAt).toISOString(),
      fees: ['spei', 'conversion', 'network'].map(type => ({ type, asset: null, amount: null })),
    }) : result('unavailable', 'reference_fx_unavailable'),
    result(deposit ? 'setup_required' : 'unavailable', deposit ? 'hosted_route_unverified' : 'hosted_cashout_not_supported'),
  ]);
  const checkedAt = now();
  const derivedCashoutExpiry = !deposit && exactUsdc == null ? reference?.expiresAt : null;
  const staleCashout = derivedCashoutExpiry != null && derivedCashoutExpiry <= checkedAt;
  const options = PROVIDERS.map((provider, index) => {
    const route = deposit ? provider.route : provider.id === 'moonpay' ? [] : [...provider.route].reverse();
    const quote = providerResults[index];
    if (!quote.expiresAt) return { ...provider, route, ...quote };
    const expiresAt = Math.min(Date.parse(quote.expiresAt), derivedCashoutExpiry ?? Infinity);
    if (expiresAt > checkedAt) return { ...provider, route, ...quote, expiresAt: new Date(expiresAt).toISOString() };
    return { ...provider, route, ...result('unavailable', staleCashout ? 'reference_fx_unavailable' : 'quote_unavailable',
      { environment: quote.environment }) };
  });
  const ranked = options.filter(option => option.status === 'quoted').sort((a, b) => {
    const left = quoteAmount(a.netReceive.amount);
    const right = quoteAmount(b.netReceive.amount);
    return left === right ? a.id.localeCompare(b.id) : left > right ? -1 : 1;
  });
  ranked.forEach((option, index) => { option.rank = index + 1; });
  return {
    direction, mxnAmount: amountMxn, network: WORM_FUNDING_NETWORK, usdcMint: WORM_USDC_MINT, walletAddress,
    debit: staleCashout ? null : debit, debitBasis: deposit || exactUsdc != null ? 'source_amount' : 'reference_fx',
    referenceRateMxn: reference && reference.expiresAt > checkedAt ? decimal(reference.rate) : null,
    rankingScope: deposit ? 'provider_net_receive' : 'provider_net_receive_before_wallet_gas',
    options, bestProviderId: ranked[0]?.id ?? null, executable: false, pronosFeeMxn: '0', pronosSubsidyMxn: '0',
  };
}

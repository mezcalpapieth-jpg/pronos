// Server only. This module requests prices and coverage; it never creates an order,
// customer, bank account or payment, and never sends funds.
// https://docs.meld.io/docs/meld-api/getting-started
// https://docs.meld.io/docs/stablecoins/headless-integration/shared-flows/quotes
// https://docs.meld.io/api-reference/crypto/retail-ramp/crypto-quote-get
const HOSTS = { sandbox: 'https://api-sb.meld.io', production: 'https://api.meld.io' };
const VERSION = '2026-05-01';
const CURRENCY = 'USDC_SOLANA';
const NETWORK = 'SOLANA';
const NATIVE_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const FEES = [['networkFee', 'network_fee'], ['transactionFee', 'provider_fee'],
  ['partnerFee', 'partner_fee'], ['totalFee', 'total_fee']];

function decimal(value, maxDecimals, { zero = false } = {}) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && (!Number.isFinite(value) || value < 0)) return null;
  const raw = String(value);
  if (!/^\d{1,12}(?:\.\d{1,12})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  if (trimmed.length > maxDecimals) return null;
  const normalized = `${BigInt(whole)}${trimmed ? `.${trimmed}` : ''}`;
  if (!zero && Number(normalized) <= 0) return null;
  return normalized;
}

function safeIdentifier(value, { wallet = false } = {}) {
  if (value == null) return undefined;
  if (typeof value !== 'string' || value.length > 200 || !value.length) return null;
  return (wallet ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^[A-Za-z0-9._:-]+$/).test(value) ? value : null;
}

function minimum(limits, type) {
  const amount = decimal(limits?.[type], 6, { zero: true });
  return amount == null || limits?.currencyCode !== 'MXN' ? null : { asset: 'MXN', amount };
}

function bankRoutes(rows, source, destination, routeCategory) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    if (row?.source !== source || row.destination !== destination
      || typeof row.partner !== 'string' || !/^[A-Z0-9_]{1,60}$/.test(row.partner)
      || !Array.isArray(row.paymentMethods)) return [];
    return row.paymentMethods.filter(method => method?.headlessSupported === true
      && method.paymentType === 'BANK_TRANSFER' && typeof method.name === 'string'
      && /^[A-Z0-9_]{1,60}$/.test(method.name))
      .map(method => ({ serviceProvider: row.partner, paymentMethodType: method.name, routeCategory,
        speiVerified: method.name === 'SPEI', providerMinimum: minimum(method.limits, 'min'),
        providerMaximum: minimum(method.limits, 'max') }));
  });
}

function failureReason(status, code) {
  if (status === 401) return 'meld_credentials_rejected';
  if (status === 403 && code === 'WHITELABEL_NOT_ENABLED') return 'meld_headless_not_enabled';
  if (status === 403 && code === 'KYC_NOT_COMPLETED') return 'meld_verification_required';
  if (status === 403) return 'meld_access_denied';
  if (status === 404) return 'meld_route_unavailable';
  if (status === 408) return 'meld_quote_timeout';
  if (status === 429) return 'meld_rate_limited';
  return 'meld_provider_unavailable';
}

function normalizeQuote(row, { deposit, source, destination, providers }) {
  if (!row || row.countryCode !== 'MX' || !providers.has(row.serviceProvider)
    || row.paymentMethodType !== 'SPEI' || row.sourceCurrencyCode !== source
    || row.destinationCurrencyCode !== destination
    || row.transactionType !== (deposit ? 'CRYPTO_PURCHASE' : 'CRYPTO_SELL')
    || (row.integrationMode != null && row.integrationMode !== 'HEADLESS')
    || (deposit && row.destinationNetworkCode != null && row.destinationNetworkCode !== NETWORK)
    || (!deposit && row.sourceNetworkCode != null && row.sourceNetworkCode !== NETWORK)) return null;
  // Use provider amounts verbatim. destinationAmount is already the receive amount;
  // sourceAmount can include fees above the amount requested. Never deduct twice.
  const debit = decimal(row.sourceAmount, deposit ? 2 : 6);
  const receive = decimal(row.destinationAmount, deposit ? 6 : 2);
  if (debit == null || receive == null) return null;
  const fees = FEES.map(([field, type]) => {
    const amount = row[field] == null ? null : decimal(row[field], 12, { zero: true });
    return { type, amount, asset: null, currencyStatus: 'not_documented',
      status: amount == null ? 'unavailable' : 'provider_quote', includedInEstimate: amount != null };
  });
  // Do not infer the currency or Pronos revenue from partnerFee: the public quote
  // schema does not declare fee denominations or the commercial settlement split.
  if (FEES.some(([field], index) => row[field] != null && fees[index].amount == null)) return null;
  return {
    serviceProvider: row.serviceProvider, paymentMethodType: 'SPEI', speiVerified: true,
    debit: { asset: deposit ? 'MXN' : 'USDC', amount: debit },
    estimatedReceive: { asset: deposit ? 'USDC' : 'MXN', amount: receive },
    minimumReceive: null, fees, feeRowsAreAdditive: false,
    eligibility: row.customerKyc?.reachable === false ? 'verification_required' : 'not_checked',
    requiresRequote: true, expiresAt: null, executable: false,
    pronosFeeMxn: null, pronosSubsidyMxn: '0', costPayer: 'customer',
  };
}

/**
 * dependency injectable, quote-only direct MXN/SPEI <-> native Solana USDC adapter.
 * apiKey is a raw, server-held, environment-specific Meld key. Sandbox is default.
 * sourceAmount is MXN on deposit and USDC on withdrawal; exact MXN cashouts are not
 * supported by the generic crypto quote API. No FX-based input conversion occurs.
 */
export function createMeldFundingQuoteService({ apiKey, environment = 'sandbox',
  fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 20_000 } = {}) {
  const host = Object.hasOwn(HOSTS, environment) ? HOSTS[environment] : null;
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const configured = key.length > 0 && key.length <= 4096 && !/[\r\n]/.test(key);

  async function request(path, body) {
    try {
      const response = await fetchImpl(`${host}${path}`, {
        method: body == null ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { Authorization: `BASIC ${key}`, 'Meld-Version': VERSION, Accept: 'application/json',
          ...(body == null ? {} : { 'Content-Type': 'application/json' }) },
        signal: AbortSignal.timeout(timeoutMs), ...(body == null ? {} : { body: JSON.stringify(body) }),
      });
      const payload = await response.json();
      if (!response.ok) return { error: failureReason(response.status, payload?.code) };
      return { payload };
    } catch {
      // Provider error text can contain account data; no raw messages or responses
      // leave this module, including fetch exceptions that could echo headers.
      return { error: 'meld_provider_unavailable' };
    }
  }

  return {
    async quote(input = {}) {
      if (input == null || typeof input !== 'object' || Array.isArray(input)) input = {};
      const { direction, sourceAmount, destinationAmountMxn, walletAddress, customerId } = input;
      const deposit = direction === 'deposit';
      const source = deposit ? 'MXN' : CURRENCY;
      const destination = deposit ? CURRENCY : 'MXN';
      const amountMode = destinationAmountMxn != null ? 'destination' : 'source';
      const amount = decimal(amountMode === 'destination' ? destinationAmountMxn : sourceAmount,
        amountMode === 'destination' || deposit ? 2 : 6);
      const result = {
        provider: 'meld', environment, direction, amountMode,
        requestedAmount: { asset: amountMode === 'destination' || deposit ? 'MXN' : 'USDC', amount },
        sourceCurrencyCode: source, destinationCurrencyCode: destination, network: 'solana',
        paymentMethod: 'SPEI', integrationMode: 'HEADLESS',
        status: 'unavailable', reason: 'invalid_request', executable: false,
        quotes: [], routes: [], alternatives: [], routeCategory: null, depositMode: null,
        quotedAt: null, expiresAt: null, requiresRequote: true,
        pronosFeeMxn: null, pronosSubsidyMxn: '0', costPayer: 'customer',
      };
      const wallet = safeIdentifier(walletAddress, { wallet: true });
      const customer = safeIdentifier(customerId);
      if (!['deposit', 'withdrawal'].includes(direction) || amount == null || wallet === null || customer === null) return result;
      if (amountMode === 'destination') return { ...result, reason: 'output_amount_quote_unsupported' };
      if (!host) return { ...result, reason: 'meld_environment_invalid' };
      if (!configured) return { ...result, reason: 'meld_not_configured' };

      const category = deposit ? 'CRYPTO_ONRAMP' : 'CRYPTO_OFFRAMP';
      const [currencies, routes, virtualAccountRoutes] = await Promise.all([
        request(`/network-partner/supported/currencies?country=MX&network=${NETWORK}&headless=true`),
        request(`/network-partner/supported/routes/${category}/MX/${source}/${destination}?headless=true&paymentType=BANK_TRANSFER`),
        deposit ? request(`/network-partner/supported/routes/CRYPTO_VIRTUAL_ACCOUNT_ONRAMP/MX/${source}/${destination}?headless=true&paymentType=BANK_TRANSFER`)
          : Promise.resolve({ payload: [] }),
      ]);
      if (currencies.error || routes.error || virtualAccountRoutes.error) {
        return { ...result, reason: currencies.error ?? routes.error ?? virtualAccountRoutes.error };
      }
      const native = Array.isArray(currencies.payload?.currencies)
        ? currencies.payload.currencies.filter(row => row?.currencyCode === CURRENCY) : [];
      if (native?.length !== 1 || native[0].chainCode !== NETWORK || native[0].contract !== NATIVE_USDC_MINT
        || native[0].decimalPlaces !== 6) return { ...result, reason: 'meld_native_usdc_unavailable' };
      const methods = bankRoutes(routes.payload, source, destination, category);
      const standing = bankRoutes(virtualAccountRoutes.payload, source, destination, 'CRYPTO_VIRTUAL_ACCOUNT_ONRAMP');
      result.routes = [...methods, ...standing].filter(method => method.speiVerified);
      result.alternatives = [...methods, ...standing].filter(method => !method.speiVerified);
      // If the same provider/method is listed in both categories, the quote API
      // has no discriminator with which to prove which flow it priced.
      const spei = methods.filter(method => method.speiVerified && !standing.some(other => other.speiVerified
        && other.serviceProvider === method.serviceProvider));
      if (!spei.length && standing.some(method => method.speiVerified)) {
        // The VA guide permits optional pricing via the same quote endpoint, but
        // quote rows carry no VA discriminator, and its payment-method examples
        // do not yet include SPEI. A listing is not a verified VA commercial quote.
        // https://docs.meld.io/docs/stablecoins/virtual-account-integration/payins
        return { ...result, status: 'route_listed', reason: 'virtual_account_quote_unverified',
          routeCategory: 'CRYPTO_VIRTUAL_ACCOUNT_ONRAMP', depositMode: 'standing_virtual_account' };
      }
      if (!spei.length) return { ...result, reason: methods.length || standing.length ? 'spei_route_unverified' : 'meld_route_unavailable' };
      const available = spei.filter(method => !deposit
        || ((method.providerMinimum == null || Number(amount) >= Number(method.providerMinimum.amount))
          && (method.providerMaximum == null || Number(amount) <= Number(method.providerMaximum.amount))));
      if (!available.length) return { ...result, reason: 'outside_provider_limits' };
      const providers = new Set(available.map(method => method.serviceProvider));
      const body = {
        countryCode: 'MX', sourceCurrencyCode: source, destinationCurrencyCode: destination,
        sourceAmount: Number(amount), paymentMethodType: 'SPEI', serviceProviders: [...providers],
        ...(deposit ? { destinationNetworkCode: NETWORK } : {}),
        ...(wallet ? { walletAddress: wallet } : {}), ...(customer ? { customerId: customer } : {}),
      };
      const quoted = await request('/payments/crypto/quote?integrationMode=HEADLESS&includeSwap=false', body);
      if (quoted.error) return { ...result, reason: quoted.error };
      if (!Array.isArray(quoted.payload?.quotes)) return { ...result, reason: 'meld_invalid_quote' };
      // includeSwap=false still permits a swap fallback. Only exact direct types,
      // chain-specific currency codes and catalog-verified SPEI providers pass.
      const quotes = quoted.payload.quotes.map(row => normalizeQuote(row, { deposit, source, destination, providers })).filter(Boolean);
      if (!quotes.length) return { ...result, reason: 'meld_no_direct_spei_quote' };
      return { ...result, status: 'quoted', reason: 'provider_requirements_not_checked',
        routeCategory: category, depositMode: deposit ? 'transactional' : null,
        quotes, quotedAt: new Date(now()).toISOString() };
    },
  };
}

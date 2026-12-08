import { demoError } from './worm-solana-demo-config.js';

const QUOTE_URL = 'https://api-stage.dynerox.com/v1/public/quotes';
const MAX_QUOTE_BYTES = 16_384;
const QUOTE_WINDOW_MS = 60_000;
const QUOTES_PER_ACCOUNT = 8;
const SOURCE_AMOUNT = /^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/;
const PROVIDER_AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;

function normalizedAmount(amount) {
  const [whole, fraction = ''] = amount.split('.');
  const significant = fraction.replace(/0+$/, '');
  return significant ? `${whole}.${significant}` : whole;
}

const unavailable = () => demoError('dynerox_quote_unavailable', 502);

async function readQuote(response) {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_QUOTE_BYTES) {
    throw unavailable();
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_QUOTE_BYTES) throw unavailable();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function validateQuote(quote, mxnAmount) {
  if (typeof quote?.from_amount !== 'string' || !PROVIDER_AMOUNT.test(quote.from_amount)
    || normalizedAmount(quote.from_amount) !== normalizedAmount(mxnAmount)
    || quote.from_currency !== 'MXN' || quote.to_currency !== 'USDC'
    || typeof quote.from_network !== 'string' || quote.from_network.toLowerCase() !== 'spei'
    || typeof quote.to_network !== 'string' || quote.to_network.toLowerCase() !== 'solana'
    || typeof quote.to_amount !== 'string' || !PROVIDER_AMOUNT.test(quote.to_amount)) throw unavailable();

  // A quoted value can carry more precision than a USDC token amount. Truncate
  // towards zero so we never display a higher amount than the estimate.
  const [whole, fraction = ''] = quote.to_amount.split('.');
  const netUsdc = normalizedAmount(`${whole}.${fraction.slice(0, 6)}`);
  if (netUsdc === '0') throw unavailable();
  return { provider: 'dynerox', environment: 'stage', sourceAmountMxn: mxnAmount, netUsdc, executable: false };
}

export function createDyneroxFundingQuote({ env, fetchImpl, now }) {
  // Sessions are limited to the configured demo enrollment. This ceiling also
  // applies across multiple concurrent requests in the same warm instance.
  const requestsByAccount = new Map();
  let windowExpiresAt = 0;

  return async function fundingQuote({ mxnAmount, session, res }) {
    if (typeof session?.sub !== 'string' || !session.sub) throw demoError('not_authenticated', 401);
    if (typeof mxnAmount !== 'string' || !SOURCE_AMOUNT.test(mxnAmount)
      || Number(mxnAmount) <= 0 || Number(mxnAmount) > 10_000) throw demoError('invalid_request');

    const apiKey = env.DYNEROX_API_KEY?.trim();
    if (!/^sk_dev_[\x21-\x7e]{1,512}$/.test(apiKey ?? '')) throw demoError('dynerox_not_configured', 503);

    const time = now();
    if (time >= windowExpiresAt) {
      requestsByAccount.clear();
      windowExpiresAt = time + QUOTE_WINDOW_MS;
    }
    const count = requestsByAccount.get(session.sub) ?? 0;
    if (count >= QUOTES_PER_ACCOUNT) {
      res.setHeader('Retry-After', String(Math.ceil((windowExpiresAt - time) / 1_000)));
      throw demoError('dynerox_rate_limited', 429);
    }
    requestsByAccount.set(session.sub, count + 1);

    let response;
    try {
      response = await fetchImpl(QUOTE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ from_currency: 'MXN', from_network: 'spei', to_currency: 'USDC',
          to_network: 'solana', from_amount: mxnAmount }),
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4_000),
      });
    } catch { throw unavailable(); }

    if (response.status !== 201) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) throw demoError('dynerox_not_configured', 503);
      throw unavailable();
    }
    try { return validateQuote(await readQuote(response), mxnAmount); }
    catch { throw unavailable(); }
  };
}

// Off-ramp direction for the Solana recording demo: how many pesos Dynerox
// Stage quotes for USDC on Solana paid out by SPEI. Read-only, never executed.
const OFFRAMP_PROBE_USDC = '10';

export async function requestDyneroxOffRampRate({ apiKey, fetchImpl }) {
  if (!/^sk_dev_[\x21-\x7e]{1,512}$/.test(apiKey ?? '')) throw demoError('dynerox_not_configured', 503);
  let response;
  try {
    response = await fetchImpl(QUOTE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ from_currency: 'USDC', from_network: 'solana', to_currency: 'MXN',
        to_network: 'spei', from_amount: OFFRAMP_PROBE_USDC }),
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4_000),
    });
  } catch { throw unavailable(); }
  if (response.status !== 201) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) throw demoError('dynerox_not_configured', 503);
    throw unavailable();
  }
  let quote;
  try { quote = await readQuote(response); } catch { throw unavailable(); }
  if (typeof quote?.from_amount !== 'string' || normalizedAmount(quote.from_amount) !== OFFRAMP_PROBE_USDC
    || quote.from_currency !== 'USDC' || quote.to_currency !== 'MXN'
    || typeof quote.from_network !== 'string' || quote.from_network.toLowerCase() !== 'solana'
    || typeof quote.to_network !== 'string' || quote.to_network.toLowerCase() !== 'spei'
    || typeof quote.to_amount !== 'string' || !PROVIDER_AMOUNT.test(quote.to_amount)) throw unavailable();
  const rate = Number(quote.to_amount) / Number(OFFRAMP_PROBE_USDC);
  if (!Number.isFinite(rate) || rate <= 0) throw unavailable();
  return { provider: 'dynerox', environment: 'stage', mxnPerUsdc: rate.toFixed(4), executable: false };
}

// On-ramp direction for the Solana recording demo: USDC on Solana that Dynerox
// Stage quotes for a peso amount paid by SPEI. Read-only, never executed.
export async function requestDyneroxOnRampUsdc({ apiKey, fetchImpl, mxnAmount }) {
  if (!/^sk_dev_[\x21-\x7e]{1,512}$/.test(apiKey ?? '')) throw demoError('dynerox_not_configured', 503);
  let response;
  try {
    response = await fetchImpl(QUOTE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ from_currency: 'MXN', from_network: 'spei', to_currency: 'USDC',
        to_network: 'solana', from_amount: mxnAmount }),
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4_000),
    });
  } catch { throw unavailable(); }
  if (response.status !== 201) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  try { return validateQuote(await readQuote(response), mxnAmount).netUsdc; }
  catch { throw unavailable(); }
}

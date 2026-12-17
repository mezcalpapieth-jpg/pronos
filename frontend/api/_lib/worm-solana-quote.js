// Simulated test-MXNP quotes for the Pronos x Worm Solana Devnet tournament.
// Prices come from observed Worm asks (live) or a pinned, labeled fixture
// (replay). Nothing here sends orders or fees to Worm.
//
// Integer math mirrors solana/programs/pronos_tournament/src/math.rs:
// shares and MXNP use 6 decimals; book prices and sizes are parsed at 12.
import { createHash, randomBytes } from 'node:crypto';

export const UNIT = 1_000_000n;
const SCALE = 1_000_000_000_000n;
const MICRO_TO_SCALE = SCALE / UNIT;
const BPS = 10_000n;
export const FEE_POLICY = Object.freeze({ version: 1, feeBps: 500, claimFeeBps: 0, basis: 'notional',
  rounding: 'notional_ceil_fee_ceil' });
export const LIVE_BOOK_MAX_AGE_MS = 5_000;
export const QUOTE_TTL_MS = Object.freeze({ live: 20_000, replay: 120_000 });
export const SIDES = Object.freeze({ yes: 0, no: 1 });
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX32 = /^[0-9a-f]{64}$/;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function divCeil(a, b) {
  return (a + b - 1n) / b;
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return JSON.stringify(value.toString());
    if (typeof value === 'number' && !Number.isSafeInteger(value)) fail('non_canonical_number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export function sha256Hex(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : canonicalJson(value)).digest('hex');
}

// Decimal string ("0.6", "150") -> BigInt at 12 decimals.
function decimal12(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,12})?$/.test(value)) fail('invalid_book_level');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(12, '0'));
}

export function formatMicro(value) {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  const fraction = (abs % UNIT).toString().padStart(6, '0').replace(/0+$/, '');
  return `${sign}${abs / UNIT}${fraction ? `.${fraction}` : ''}`;
}

export function parseMicro(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(value)) fail('invalid_amount');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * UNIT + BigInt(fraction.padEnd(6, '0'));
}

export function feeFor(notional, feeBps = FEE_POLICY.feeBps) {
  return divCeil(notional * BigInt(feeBps), BPS);
}

// Ascending asks only, each 0 < price < 1, sizes > 0.
export function normalizeAsks(asks) {
  if (!Array.isArray(asks) || asks.length === 0 || asks.length > 100) fail('no_asks');
  let previous = 0n;
  return asks.map(level => {
    const price = decimal12(level?.price);
    const shares = decimal12(level?.shares);
    if (price <= previous || price >= SCALE || shares <= 0n) fail('invalid_book_level');
    previous = price;
    return { price, shares };
  });
}

// Requested shares are fixed; sweep visible asks and round notional up.
export function priceBuy({ asks, shares, feeBps = FEE_POLICY.feeBps }) {
  if (typeof shares !== 'bigint' || shares <= 0n) fail('invalid_amount');
  const levels = normalizeAsks(asks);
  let remaining = shares * MICRO_TO_SCALE;
  let cost = 0n; // shares(12) * price(12) / SCALE -> MXNP at 12 decimals
  const fills = [];
  for (const level of levels) {
    if (remaining === 0n) break;
    const taken = level.shares < remaining ? level.shares : remaining;
    cost += taken * level.price;
    remaining -= taken;
    fills.push({ price: level.price, shares: taken });
  }
  if (remaining > 0n) fail('insufficient_depth');
  const notional = divCeil(cost, SCALE * MICRO_TO_SCALE);
  if (notional <= 0n || notional >= shares) fail('price_out_of_range');
  const fee = feeFor(notional, feeBps);
  return { shares, notional, fee, total: notional + fee,
    averagePrice12: cost / (shares * MICRO_TO_SCALE), worstPrice12: fills.at(-1).price, levelsUsed: fills.length };
}

const RECORD_FIELDS = ['deployment', 'mode', 'cycleId', 'marketId', 'wormChildId', 'wormParentId', 'title',
  'rules', 'rulesTranslationEs', 'polymarketConditionId', 'polymarketOutcomes', 'sideOutcomeIndex',
  'kickoffAt', 'tradingCutoff', 'allowedSides', 'ticketShares', 'maxWalletShares', 'maxSideShares',
  'feePolicyVersion', 'feeBps', 'review'];

// The reviewed child-level record. Its digest is pinned on chain and in every fill.
export function validateMarketRecord(record) {
  if (!record || typeof record !== 'object') fail('invalid_record');
  const { mode, cycleId, wormChildId, polymarketConditionId, polymarketOutcomes, sideOutcomeIndex, review } = record;
  if (!['live', 'replay'].includes(mode)) fail('invalid_record');
  if (!Number.isInteger(cycleId) || cycleId <= 0 || cycleId > 0xffff_ffff) fail('invalid_record');
  if (typeof record.deployment !== 'string' || !record.deployment) fail('invalid_record');
  if (typeof record.marketId !== 'string' || !/^[a-z0-9-]{3,64}$/.test(record.marketId)) fail('invalid_record');
  if (!BASE58.test(wormChildId ?? '')) fail('invalid_record');
  if (!/^0x[0-9a-f]{64}$/.test(polymarketConditionId ?? '')) fail('invalid_record');
  if (!Array.isArray(polymarketOutcomes) || polymarketOutcomes.length !== 2) fail('invalid_record');
  if (!sideOutcomeIndex || ![0, 1].includes(sideOutcomeIndex.yes) || sideOutcomeIndex.no !== 1 - sideOutcomeIndex.yes) {
    fail('invalid_record');
  }
  if (!Number.isFinite(Date.parse(record.tradingCutoff)) || !Number.isFinite(Date.parse(record.kickoffAt))) fail('invalid_record');
  if (Date.parse(record.tradingCutoff) > Date.parse(record.kickoffAt) && mode === 'live') fail('invalid_record');
  if (!Array.isArray(record.allowedSides) || !record.allowedSides.every(side => side in SIDES)) fail('invalid_record');
  if (!Array.isArray(record.ticketShares) || !record.ticketShares.every(value => /^\d+$/.test(value))) fail('invalid_record');
  if (record.feePolicyVersion !== FEE_POLICY.version || record.feeBps !== FEE_POLICY.feeBps) fail('invalid_record');
  if (!review || review.status !== 'approved' || typeof review.reviewer !== 'string' || !review.reviewedAt) {
    fail('record_not_reviewed');
  }
  return Object.fromEntries(RECORD_FIELDS.map(field => [field, record[field] ?? null]));
}

export function marketRecordDigest(record) {
  return sha256Hex(validateMarketRecord(record));
}

// Market key on chain: sha256 of the Worm child ID (fits a 32-byte seed).
export function marketKey(record) {
  return sha256Hex(`worm-child:${record.wormChildId}`);
}

// Loads asks for one side. Replay reads the pinned fixture; live reads the
// requested side directly from Worm through the caller's budgeted fetch and
// never through the card or browser caches.
export async function loadQuoteBook({ record, side, fixture = null, getBook = null, now = Date.now() }) {
  if (!(side in SIDES)) fail('invalid_side');
  if (record.mode === 'replay') {
    if (fixture?.kind !== 'pronos.worm-solana.replay-book.v1' || fixture.wormChildId !== record.wormChildId) fail('fixture_mismatch');
    const asks = fixture.books?.[side]?.asks;
    return { source: 'replay_fixture', label: fixture.label, observedAt: fixture.observedAt, asks,
      fixtureDigest: sha256Hex(fixture) };
  }
  if (typeof getBook !== 'function') fail('live_book_unavailable');
  let book;
  try {
    book = await getBook({ marketId: record.wormChildId, outcome: side, depth: 100 });
  } catch (error) {
    fail(error?.code === 'worm_rate_limited' ? 'worm_rate_limited' : 'worm_book_unavailable');
  }
  if (book?.marketId !== record.wormChildId || book.outcome !== side) fail('worm_book_mismatch');
  const observed = Date.parse(book.observedAt);
  if (!Number.isFinite(observed) || now - observed > LIVE_BOOK_MAX_AGE_MS || observed - now > 1_000) fail('stale_book');
  return { source: 'worm_book', observedAt: book.observedAt, asks: book.asks, freshness: book.freshness ?? null };
}

export function evidenceRecord({ record, side, book }) {
  return { kind: 'pronos.worm-solana.quote-evidence.v1', deployment: record.deployment, cycleId: record.cycleId,
    wormChildId: record.wormChildId, side, source: book.source, label: book.label ?? null,
    observedAt: book.observedAt, asks: book.asks, fixtureDigest: book.fixtureDigest ?? null };
}

// Creates an immutable quote. A different book or size gives different
// amounts; a different buyer gives the same amounts and a different quote ID.
export function createQuote({ record, buyer, side, shares, maxTotal = null, book, now = Date.now(),
  nonce = randomBytes(16).toString('hex') }) {
  const recordDigest = marketRecordDigest(record);
  if (!BASE58.test(buyer ?? '')) fail('invalid_buyer');
  if (!record.allowedSides.includes(side)) fail('side_not_allowed');
  if (!record.ticketShares.includes(formatMicro(shares))) fail('ticket_not_allowed');
  const cutoff = Date.parse(record.tradingCutoff);
  if (now >= cutoff) fail('trading_closed');
  const priced = priceBuy({ asks: book.asks, shares, feeBps: record.feeBps });
  if (maxTotal != null && priced.total > maxTotal) fail('max_total_exceeded');
  const evidence = evidenceRecord({ record, side, book });
  const evidenceDigest = sha256Hex(evidence);
  const expiresAtMs = Math.min(now + QUOTE_TTL_MS[record.mode], cutoff);
  const body = {
    kind: 'pronos.worm-solana.quote.v1', deployment: record.deployment, mode: record.mode, cycleId: record.cycleId,
    marketId: record.marketId, wormChildId: record.wormChildId, marketKey: marketKey(record), recordDigest,
    buyer, side, sideCode: SIDES[side], shares: shares.toString(), notional: priced.notional.toString(),
    fee: priced.fee.toString(), total: priced.total.toString(), feeBps: record.feeBps,
    feePolicyVersion: record.feePolicyVersion, averagePrice: formatMicro(priced.averagePrice12 / MICRO_TO_SCALE),
    evidenceDigest, issuedAt: new Date(now).toISOString(), expiresAt: Math.floor(expiresAtMs / 1000), nonce,
  };
  const quoteId = sha256Hex(body);
  return { quoteId, ...body, evidence,
    display: { shares: formatMicro(shares), notional: formatMicro(priced.notional), fee: formatMicro(priced.fee),
      total: formatMicro(priced.total), averagePrice: body.averagePrice, payoutIfWin: formatMicro(shares),
      simulated: true, replay: record.mode === 'replay' } };
}

// Exact on-chain arguments for an accepted quote.
export function buyArgs(quote) {
  if (!HEX32.test(quote.quoteId) || !HEX32.test(quote.evidenceDigest) || !HEX32.test(quote.recordDigest)) fail('invalid_quote');
  return { quoteId: quote.quoteId, side: quote.sideCode, shares: BigInt(quote.shares), notional: BigInt(quote.notional),
    fee: BigInt(quote.fee), total: BigInt(quote.total), expiresAt: BigInt(quote.expiresAt),
    evidenceDigest: quote.evidenceDigest, recordDigest: quote.recordDigest };
}

// Polymarket payout vector [a, b] in outcome order -> on-chain YES/NO payout.
export function payoutForSides({ record, payouts }) {
  if (!Array.isArray(payouts) || payouts.length !== 2) fail('unsupported_payout');
  const vector = payouts.map(value => BigInt(value));
  const binary = (vector[0] === UNIT && vector[1] === 0n) || (vector[0] === 0n && vector[1] === UNIT);
  if (!binary) fail('unsupported_payout');
  return { payoutYes: vector[record.sideOutcomeIndex.yes], payoutNo: vector[record.sideOutcomeIndex.no] };
}

export function claimAmount({ yes, no, payoutYes, payoutNo }) {
  return yes * payoutYes / UNIT + no * payoutNo / UNIT;
}

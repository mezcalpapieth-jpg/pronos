import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buyArgs, claimAmount, createQuote, feeFor, loadQuoteBook, marketRecordDigest, parseMicro, payoutForSides, priceBuy,
  validateMarketRecord,
} from './worm-solana-quote.js';

const M = 1_000_000n;
const BUYER_A = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const BUYER_B = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const CHILD = '8muWnbdkcohe5xFpnbCjBLy4ELqcFzzJpQUmpna9vbRa';
const NOW = Date.parse('2026-12-05T00:00:00Z');

const record = (overrides = {}) => ({
  deployment: 'test', mode: 'replay', cycleId: 1001, marketId: 'replay-1001-tennis', wormChildId: CHILD,
  wormParentId: null, title: 'A vs B', rules: 'A wins', rulesTranslationEs: 'Gana A',
  polymarketConditionId: `0x${'ab'.repeat(32)}`, polymarketOutcomes: ['A', 'B'], sideOutcomeIndex: { yes: 0, no: 1 },
  kickoffAt: '2026-11-01T00:00:00Z', tradingCutoff: '2026-12-05T01:00:00Z', allowedSides: ['yes', 'no'],
  ticketShares: ['10', '100'], maxWalletShares: '200', maxSideShares: '300', feePolicyVersion: 1, feeBps: 500,
  review: { status: 'approved', reviewer: 'ops', reviewedAt: '2026-12-04T00:00:00Z' }, ...overrides,
});
const fixture = { kind: 'pronos.worm-solana.replay-book.v1', label: 'SYNTHETIC', wormChildId: CHILD,
  observedAt: '2026-12-04T00:00:00Z', books: {
    yes: { asks: [{ price: '0.6', shares: '150' }, { price: '0.62', shares: '200' }] },
    no: { asks: [{ price: '0.42', shares: '150' }] } } };

test('roadmap example: 100 YES at 0.60 debits 63 and pays 100', () => {
  const priced = priceBuy({ asks: [{ price: '0.6', shares: '150' }], shares: 100n * M });
  assert.deepEqual([priced.notional, priced.fee, priced.total], [60n * M, 3n * M, 63n * M]);
  assert.equal(claimAmount({ yes: 100n * M, no: 0n, payoutYes: M, payoutNo: 0n }), 100n * M);
});

test('sweeps multiple levels and rounds notional and fee up', () => {
  const priced = priceBuy({ asks: [{ price: '0.333333333333', shares: '1' }, { price: '0.5', shares: '10' }], shares: 2n * M });
  // 1 * 0.333333333333 + 1 * 0.5 = 0.833333333333 -> 0.833334
  assert.equal(priced.notional, 833_334n);
  assert.equal(priced.fee, feeFor(833_334n));
  assert.equal(priced.fee, 41_667n);
  assert.equal(priced.levelsUsed, 2);
});

test('rejects partial depth, bad levels and prices at 1', () => {
  assert.throws(() => priceBuy({ asks: [{ price: '0.6', shares: '1' }], shares: 2n * M }), { code: 'insufficient_depth' });
  assert.throws(() => priceBuy({ asks: [{ price: '0.6', shares: '1' }, { price: '0.5', shares: '1' }], shares: M }),
    { code: 'invalid_book_level' });
  assert.throws(() => priceBuy({ asks: [{ price: '1', shares: '1' }], shares: M }), { code: 'invalid_book_level' });
  assert.throws(() => priceBuy({ asks: [{ price: 'abc', shares: '1' }], shares: M }), { code: 'invalid_book_level' });
  assert.throws(() => priceBuy({ asks: [], shares: M }), { code: 'no_asks' });
  assert.throws(() => priceBuy({ asks: [{ price: '0.9999999', shares: '1' }], shares: 1n }), { code: 'price_out_of_range' });
});

test('same book, side and size give identical amounts for different users', async () => {
  const book = await loadQuoteBook({ record: record(), side: 'yes', fixture });
  const a = createQuote({ record: record(), buyer: BUYER_A, side: 'yes', shares: 100n * M, book, now: NOW });
  const b = createQuote({ record: record(), buyer: BUYER_B, side: 'yes', shares: 100n * M, book, now: NOW });
  for (const field of ['shares', 'notional', 'fee', 'total', 'evidenceDigest', 'recordDigest', 'expiresAt']) {
    assert.equal(a[field], b[field], field);
  }
  assert.notEqual(a.quoteId, b.quoteId);
  assert.equal(a.display.total, '63');
  assert.equal(a.expiresAt, Math.floor((NOW + 120_000) / 1000));
  const args = buyArgs(a);
  assert.equal(args.total, 63n * M);
  assert.equal(args.side, 0);
});

test('a new snapshot only changes future quotes', async () => {
  const book = await loadQuoteBook({ record: record(), side: 'yes', fixture });
  const first = createQuote({ record: record(), buyer: BUYER_A, side: 'yes', shares: 100n * M, book, now: NOW });
  const moved = { ...fixture, books: { ...fixture.books, yes: { asks: [{ price: '0.65', shares: '500' }] } } };
  const second = createQuote({ record: record(), buyer: BUYER_A, side: 'yes', shares: 100n * M,
    book: await loadQuoteBook({ record: record(), side: 'yes', fixture: moved }), now: NOW });
  assert.equal(first.total, String(63n * M));
  assert.equal(second.total, String(68_250_000n));
  assert.notEqual(first.evidenceDigest, second.evidenceDigest);
});

test('quote limits: side, ticket, cap, cutoff and review', async () => {
  const book = await loadQuoteBook({ record: record(), side: 'yes', fixture });
  const base = { buyer: BUYER_A, side: 'yes', shares: 100n * M, book, now: NOW };
  assert.throws(() => createQuote({ ...base, record: record({ allowedSides: ['no'] }) }), { code: 'side_not_allowed' });
  assert.throws(() => createQuote({ ...base, record: record(), shares: 50n * M }), { code: 'ticket_not_allowed' });
  assert.throws(() => createQuote({ ...base, record: record(), maxTotal: parseMicro('62.99') }), { code: 'max_total_exceeded' });
  assert.throws(() => createQuote({ ...base, record: record(), now: Date.parse('2026-12-05T01:00:00Z') }), { code: 'trading_closed' });
  assert.throws(() => createQuote({ ...base, record: record({ review: null }) }), { code: 'record_not_reviewed' });
  // Expiry never passes the trading cutoff.
  const late = createQuote({ ...base, record: record(), now: Date.parse('2026-12-05T00:59:30Z') });
  assert.equal(late.expiresAt, Date.parse('2026-12-05T01:00:00Z') / 1000);
});

test('record digest pins every reviewed field', () => {
  const digest = marketRecordDigest(record());
  assert.equal(digest, marketRecordDigest(record()));
  assert.notEqual(digest, marketRecordDigest(record({ rules: 'B wins' })));
  assert.notEqual(digest, marketRecordDigest(record({ sideOutcomeIndex: { yes: 1, no: 0 } })));
  assert.throws(() => validateMarketRecord(record({ sideOutcomeIndex: { yes: 0, no: 0 } })), { code: 'invalid_record' });
  assert.throws(() => validateMarketRecord(record({ feeBps: 400 })), { code: 'invalid_record' });
  assert.throws(() => validateMarketRecord(record({ mode: 'live', tradingCutoff: '2026-12-01T00:00:00Z', kickoffAt: '2026-11-01T00:00:00Z' })),
    { code: 'invalid_record' });
});

test('live books: direct read, matching child and side, fresh receipt time', async () => {
  const live = record({ mode: 'live', kickoffAt: '2026-12-05T02:00:00Z' });
  const book = { marketId: CHILD, outcome: 'yes', asks: [{ price: '0.6', shares: '150' }], observedAt: new Date(NOW - 1000).toISOString() };
  const loaded = await loadQuoteBook({ record: live, side: 'yes', getBook: async () => book, now: NOW });
  assert.equal(loaded.source, 'worm_book');
  await assert.rejects(loadQuoteBook({ record: live, side: 'yes', now: NOW,
    getBook: async () => ({ ...book, observedAt: new Date(NOW - 6000).toISOString() }) }), { code: 'stale_book' });
  await assert.rejects(loadQuoteBook({ record: live, side: 'no', getBook: async () => book, now: NOW }), { code: 'worm_book_mismatch' });
  await assert.rejects(loadQuoteBook({ record: live, side: 'yes', now: NOW,
    getBook: async () => { throw Object.assign(new Error('x'), { code: 'worm_rate_limited' }); } }), { code: 'worm_rate_limited' });
  await assert.rejects(loadQuoteBook({ record: live, side: 'yes', now: NOW }), { code: 'live_book_unavailable' });
  const quote = createQuote({ record: live, buyer: BUYER_A, side: 'yes', shares: 100n * M, book: loaded, now: NOW });
  assert.equal(quote.expiresAt, Math.floor((NOW + 20_000) / 1000));
});

test('replay fixture must match the record', async () => {
  await assert.rejects(loadQuoteBook({ record: record(), side: 'yes', fixture: { ...fixture, wormChildId: BUYER_A } }),
    { code: 'fixture_mismatch' });
});

test('payout vector maps through the reviewed outcome order', () => {
  assert.deepEqual(payoutForSides({ record: record(), payouts: [1_000_000, 0] }), { payoutYes: M, payoutNo: 0n });
  assert.deepEqual(payoutForSides({ record: record({ sideOutcomeIndex: { yes: 1, no: 0 } }), payouts: ['1000000', '0'] }),
    { payoutYes: 0n, payoutNo: M });
  assert.throws(() => payoutForSides({ record: record(), payouts: [500_000, 500_000] }), { code: 'unsupported_payout' });
  assert.throws(() => payoutForSides({ record: record(), payouts: [0, 0] }), { code: 'unsupported_payout' });
});

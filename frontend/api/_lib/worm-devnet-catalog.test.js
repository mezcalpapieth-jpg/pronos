import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { catalogDigest, catalogRecord, isCatalogMarket } from './worm-devnet-catalog.js';
import { PROGRAM_ID, loadWormSolanaDemoConfig } from './worm-solana-demo-config.js';
import { marketKey } from './worm-solana-quote.js';
import { pdas } from './worm-solana-program.js';

const childId = Keypair.generate().publicKey.toBase58();
const record = {
  deployment: 'devnet-worm-catalog', mode: 'live', cycleId: 3000, marketId: 'worm-0123456789abcdef',
  wormChildId: childId, wormParentId: Keypair.generate().publicKey.toBase58(), title: 'Will it rain?', rules: 'Rules.',
  rulesTranslationEs: null, polymarketConditionId: '0x' + 'ab'.repeat(32), polymarketOutcomes: ['Yes', 'No'],
  sideOutcomeIndex: { yes: 0, no: 1 }, kickoffAt: '2027-01-01T00:00:00Z', tradingCutoff: '2026-12-31T23:00:00Z',
  allowedSides: ['yes', 'no'], ticketShares: ['10', '50', '100'], maxWalletShares: '500', maxSideShares: '2000',
  feePolicyVersion: 1, feeBps: 500,
  review: { status: 'approved', reviewer: 'auto-mapping-v1', reviewedAt: '2026-12-07T00:00:00Z', evidenceDigest: 'c'.repeat(64) },
};
const catalog = { kind: 'pronos.worm-devnet-catalog.v1', deployment: 'devnet-worm-catalog', cycleId: 3000, markets: { [childId]: record } };
const signer = Keypair.generate();
const settings = {
  programId: PROGRAM_ID, programData: Keypair.generate().publicKey.toBase58(), programDataSlot: 1,
  mint: Keypair.generate().publicKey.toBase58(), admin: Keypair.generate().publicKey.toBase58(),
  quoteAuthority: signer.publicKey.toBase58(), resolver: Keypair.generate().publicKey.toBase58(),
  wallets: [Keypair.generate().publicKey.toBase58()], catalog: { cycleId: 3000, digest: catalogDigest(catalog) },
};
const env = (overrides = {}) => ({ WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify({ ...settings, ...overrides }),
  WORM_SOLANA_DEMO_RPC_URL: 'https://api.devnet.solana.com',
  WORM_SOLANA_DEMO_QUOTE_SECRET_KEY: JSON.stringify([...signer.secretKey]) });

test('a listed catalog market loads as a live market on its own PDA', () => {
  assert.equal(isCatalogMarket(childId, catalog), true);
  assert.equal(catalogRecord(childId, catalog).mode, 'live');
  const config = loadWormSolanaDemoConfig(env(), childId, { catalog });
  const expected = pdas(new PublicKey(PROGRAM_ID)).market(3000, marketKey(record));
  assert.equal(config.market.toBase58(), expected.toBase58());
  assert.equal(config.record.wormChildId, childId);
  assert.equal(typeof config.getBook, 'function');
  assert.equal(config.fixture, null);
});

test('an unlisted market or an unpinned catalog is not tradable', () => {
  const other = Keypair.generate().publicKey.toBase58();
  assert.throws(() => loadWormSolanaDemoConfig(env(), other, { catalog }), { message: 'demo_market_unavailable' });
  assert.throws(() => loadWormSolanaDemoConfig(env({ catalog: { cycleId: 3000, digest: 'd'.repeat(64) } }), childId, { catalog }),
    { message: 'demo_market_unavailable' });
  assert.throws(() => loadWormSolanaDemoConfig(env({ catalog: undefined }), childId, { catalog }),
    { message: 'demo_market_unavailable' });
});

test('catalog records must be live, binary and on the catalog cycle', () => {
  const bad = { ...catalog, markets: { [childId]: { ...record, cycleId: 3001 } } };
  assert.throws(() => catalogRecord(childId, bad), { message: 'invalid_catalog_record' });
  const replay = { ...catalog, markets: { [childId]: { ...record, mode: 'replay' } } };
  assert.throws(() => catalogRecord(childId, replay), { message: 'invalid_catalog_record' });
});

test('open catalog listing needs the pinned digest and hides closed markets', async () => {
  const { openCatalogMarkets } = await import('../worm-solana-demo.js');
  const { catalogDigest, devnetCatalog } = await import('./worm-devnet-catalog.js');
  const catalog = devnetCatalog();
  const env = digest => ({ WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify({ catalog: { cycleId: catalog.cycleId, digest } }) });
  assert.throws(() => openCatalogMarkets(env('0'.repeat(64)), { catalog }), /demo_configuration_unavailable/);
  const records = Object.values(catalog.markets);
  const cutoffs = records.map(record => Date.parse(record.tradingCutoff)).sort((a, b) => a - b);
  const now = cutoffs[Math.floor(cutoffs.length / 2)];
  const listed = openCatalogMarkets(env(catalogDigest(catalog)), { catalog, now, limit: 500 });
  assert.equal(listed.open, records.filter(record => Date.parse(record.tradingCutoff) > now + 60_000).length);
  assert.ok(listed.markets.every(row => Date.parse(row.tradingCutoff) > now && catalog.markets[row.marketId]));
  assert.ok(listed.markets.every((row, i, rows) => i === 0 || rows[i - 1].tradingCutoff <= row.tradingCutoff));
  assert.ok(listed.markets.every(row => !/^(.+?): \1: /.test(row.title)));
});

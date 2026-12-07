// Regression for the hosted cycle-rotation recipe in solana/README.md: the
// Preview manifest must be preview-config.mjs output composed through
// `devnet-catalog.mjs manifest`, which adds the catalog pin. Fixture data only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { WORM_SOLANA_DEMO } from '../../../frontend/shared/worm-solana-demo.js';
import { catalogDigest, devnetCatalog } from '../../../frontend/api/_lib/worm-devnet-catalog.js';
import { PROGRAM_ID, loadWormSolanaDemoConfig } from '../../../frontend/api/_lib/worm-solana-demo-config.js';
import { marketKey, marketRecordDigest, sha256Hex } from '../../../frontend/api/_lib/worm-solana-quote.js';
import { openCatalogMarkets } from '../../../frontend/api/worm-solana-demo.js';
import { pdas } from './program.js';

const BIN = new URL('../bin/', import.meta.url);
const BROADCOM = 'DZxKeQ67M1wr2PZhCb1ovNovdzeSE8TguDwS3TZvLebJ';
const fixture = JSON.parse(readFileSync(new URL('../../rehearsal/replay-sol50.fixture.json', import.meta.url), 'utf8'));
const key = () => Keypair.generate().publicKey.toBase58();
const quote = Keypair.generate();
const buyers = [key(), key()];

// A rotated cycle-1052 replay record as `new-cycle` + `setup` would leave it.
const record = {
  deployment: 'devnet-sol50-rehearsal', mode: 'replay', cycleId: 1052, marketId: 'replay-sol-50',
  wormChildId: WORM_SOLANA_DEMO.marketId, wormParentId: WORM_SOLANA_DEMO.eventId, title: 'SOL dips to $50',
  rules: 'Reviewed synthetic rehearsal rules.', polymarketConditionId: WORM_SOLANA_DEMO.conditionId,
  polymarketOutcomes: ['Yes', 'No'], sideOutcomeIndex: { yes: 0, no: 1 }, kickoffAt: '2027-01-01T05:00:00Z',
  tradingCutoff: '2026-12-08T18:00:00Z', allowedSides: ['yes', 'no'], ticketShares: ['10', '50', '100'],
  maxWalletShares: '200', maxSideShares: '300', feePolicyVersion: 1, feeBps: 500,
  review: { status: 'approved', reviewer: 'fixture', reviewedAt: '2026-12-08T17:00:00Z', payouts: [1_000_000, 0],
    evidenceDigest: 'a'.repeat(64), synthetic: true, simulatedWinner: 'yes' },
};
const market = pdas(new PublicKey(PROGRAM_ID)).market(record.cycleId, marketKey(record)).toBase58();
const state = {
  scenario: 'sol-50', record,
  deployment: { programId: PROGRAM_ID, cluster: 'devnet', mint: key(), market, fixtureDigest: sha256Hex(fixture),
    recordDigest: marketRecordDigest(record), setupSignatures: { createMarket: 'fixture-signature' },
    authorities: { admin: key(), quote: quote.publicKey.toBase58(), resolver: key() },
    wallets: { a: buyers[0], b: buyers[1] } },
};

const dir = mkdtempSync(join(tmpdir(), 'pronos-preview-manifest-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, 'state.json'), JSON.stringify(state));
const run = (script, ...args) => execFileSync(process.execPath, [new URL(script, BIN).pathname, ...args], {
  encoding: 'utf8', env: { ...process.env, PRONOS_REHEARSAL_DIR: dir } });
const replayPath = join(dir, 'replay.json');
writeFileSync(replayPath, run('preview-config.mjs'));
const replay = JSON.parse(readFileSync(replayPath, 'utf8'));
const combined = JSON.parse(run('devnet-catalog.mjs', 'manifest', '--base', replayPath));
const catalog = devnetCatalog();
const env = manifest => ({ WORM_SOLANA_DEMO_DEPLOYMENT: JSON.stringify(manifest),
  WORM_SOLANA_DEMO_RPC_URL: 'https://api.devnet.solana.com',
  WORM_SOLANA_DEMO_QUOTE_SECRET_KEY: JSON.stringify([...quote.secretKey]) });

test('the composed manifest keeps the rotated replay record, both buyers and the catalog pin', () => {
  assert.deepEqual(combined.record, replay.record);
  assert.equal(combined.record.cycleId, 1052);
  assert.equal(combined.market, market);
  assert.deepEqual(combined.wallets, buyers);
  assert.deepEqual(combined.catalog, { cycleId: 3000, digest: catalogDigest(catalog) });
  assert.equal(replay.catalog, undefined);
});

test('the composed manifest serves the featured replay child and an open catalog child', () => {
  const featured = loadWormSolanaDemoConfig(env(combined), WORM_SOLANA_DEMO.marketId, { catalog });
  assert.equal(featured.record.mode, 'replay');
  assert.equal(featured.record.cycleId, 1052);
  assert.equal(featured.market.toBase58(), market);
  assert.deepEqual([...featured.wallets.keys()], buyers);

  const live = loadWormSolanaDemoConfig(env(combined), BROADCOM, { catalog });
  assert.equal(live.record.mode, 'live');
  assert.equal(live.record.cycleId, 3000);
  assert.deepEqual([...live.wallets.keys()], buyers);

  const now = Date.parse(catalog.markets[BROADCOM].tradingCutoff) - 3_600_000;
  assert.ok(openCatalogMarkets(env(combined), { catalog, now, limit: 500 }).markets.some(row => row.marketId === BROADCOM));
});

test('the raw preview-config output has no catalog pin and fails closed on the live catalog path', () => {
  assert.throws(() => loadWormSolanaDemoConfig(env(replay), BROADCOM, { catalog }), { message: 'demo_market_unavailable' });
  assert.throws(() => openCatalogMarkets(env(replay), { catalog }), { message: 'demo_configuration_unavailable' });
});

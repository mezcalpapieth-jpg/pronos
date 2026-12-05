#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WORM_SOLANA_DEMO, WORM_SOLANA_DEMO_CYCLES } from '../../../frontend/shared/worm-solana-demo.js';
import { marketRecordDigest, sha256Hex, validateMarketRecord } from '../../../frontend/api/_lib/worm-solana-quote.js';

const PROGRAM_ID = 'FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ';
const PROGRAM_DATA = 'D5J7zTq1STJqcZRFJSxJ9Mr6oYiW9bCnC8W1bgKiaS5s';
const PROGRAM_DATA_SLOT = 529611072;

async function main() {
  const dir = process.argv[2] ?? process.env.PRONOS_REHEARSAL_DIR;
  if (!dir) throw new Error('Provide the reviewed rehearsal directory or set PRONOS_REHEARSAL_DIR');
  const [state, fixture] = await Promise.all([
    readFile(join(dir, 'state.json'), 'utf8').then(JSON.parse),
    readFile(new URL('../../rehearsal/replay-sol50.fixture.json', import.meta.url), 'utf8').then(JSON.parse),
  ]);
  const { deployment } = state;
  if (state.scenario !== 'sol-50' || deployment?.programId !== PROGRAM_ID || deployment.cluster !== 'devnet'
    || !deployment.setupSignatures?.createMarket || deployment.fixtureDigest !== sha256Hex(fixture)) {
    throw new Error('Finish setup for the existing SOL $50 Devnet deployment before exporting its Preview config');
  }

  const record = validateMarketRecord(state.record);
  const review = Object.fromEntries(['status', 'reviewer', 'reviewedAt', 'payouts', 'evidenceDigest',
    'wormVenueKey', 'synthetic', 'simulatedWinner'].map(field => [field, record.review[field]]));
  record.review = review;
  if (record.mode !== 'replay' || record.wormChildId !== WORM_SOLANA_DEMO.marketId
    || record.wormParentId !== WORM_SOLANA_DEMO.eventId || record.polymarketConditionId !== WORM_SOLANA_DEMO.conditionId
    || !WORM_SOLANA_DEMO_CYCLES.includes(record.cycleId) || record.review.synthetic !== true || marketRecordDigest(record) !== deployment.recordDigest) {
    throw new Error('Reviewed record differs from the SOL $50 Devnet deployment');
  }
  const { admin, quote, resolver } = deployment.authorities;
  const { a, b } = deployment.wallets;
  console.log(JSON.stringify({ programId: PROGRAM_ID, programData: PROGRAM_DATA, programDataSlot: PROGRAM_DATA_SLOT,
    mint: deployment.mint, market: deployment.market, admin, quoteAuthority: quote, resolver,
    wallets: [a, b], record, fixture }));
}

try {
  await main();
} catch (error) {
  console.error(error.code ? 'Could not read the rehearsal JSON (' + error.code + ')' : error.message);
  process.exitCode = 1;
}

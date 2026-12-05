#!/usr/bin/env node
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Connection, PublicKey } from '@solana/web3.js';
import { capturePilot, scorePilot } from '../src/pilot.js';
import { inspectLiveResolution } from '../src/pilot-resolution.js';
import { pdas } from '../src/program.js';
import { validateMarketRecord, marketKey } from '../../../frontend/api/_lib/worm-solana-quote.js';

const read = async path => JSON.parse(await readFile(path, 'utf8'));

async function archive(path, value) {
  const serialized = JSON.stringify(value, null, 2) + '\n';
  const temp = path + '.' + randomUUID() + '.tmp';
  await writeFile(temp, serialized, { mode: 0o600, flag: 'wx' });
  try {
    try {
      await link(temp, path);
    } catch (error) {
      if (error.code !== 'EEXIST' || await readFile(path, 'utf8') !== serialized) throw error;
    }
  } finally {
    await unlink(temp);
  }
}

async function main() {
  const [command, seasonPath, capturePath, outputPath, evidencePath] = process.argv.slice(2);
  if (!seasonPath || !capturePath || !['resolution', 'capture', 'score'].includes(command) || (command === 'score' && !outputPath)) {
    throw new Error('Use pilot.mjs resolution MARKET.json DRAFT.json, capture SEASON.json CAPTURE.json, or score SEASON.json CAPTURE.json STANDINGS.json [EVIDENCE.json]');
  }
  const season = await read(seasonPath);
  if (command === 'resolution') {
    const record = validateMarketRecord(season.record);
    const address = pdas(new PublicKey(season.program)).market(record.cycleId, marketKey(record)).toBase58();
    const draft = await inspectLiveResolution({ market: { address, record } });
    await archive(capturePath, draft);
    console.log(draft.evidenceDigest);
    return;
  }
  if (command === 'capture') {
    const rpc = process.env.PRONOS_PILOT_RPC_URL ?? 'https://api.devnet.solana.com';
    if (new URL(rpc).protocol !== 'https:') throw new Error('Pilot archival RPC must use HTTPS');
    const capture = await capturePilot(new Connection(rpc, 'finalized'), season);
    await archive(capturePath, capture);
    console.log(capture.captureDigest);
    return;
  }
  const evidence = evidencePath ? await read(evidencePath) : {};
  const rankings = scorePilot(season, await read(capturePath), evidence.marks, evidence.resolutionReviews);
  await archive(outputPath, rankings);
  console.log(rankings.standingsDigest);
}

try {
  await main();
} catch (error) {
  console.error(error.message.replace(/https?:\/\/\S+/g, '[RPC URL]'));
  process.exitCode = 1;
}

#!/usr/bin/env node
// Devnet rehearsal for the Pronos x Worm tournament program: two prefunded
// test wallets, one reviewed replay child, buy -> finalize -> claim, then a
// reconciliation of finalized transactions. Test MXNP and Devnet SOL only.
//
//   node bin/rehearsal.mjs keys
//   node bin/rehearsal.mjs review --reviewer <name> --condition 0x... --outcomes "A|B" --yes-index 0 \
//        --payouts 1000000,0 --kickoff 2026-11-20T15:00:00Z [--rules-es "..."]
//   node bin/rehearsal.mjs run [--cutoff-minutes 3]
//
// Individual steps: transfer-check, setup, buy --wallet a|b --side yes|no --shares 100,
// pause, unpause, finalize, claim --wallet a|b, reconcile.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { createMint, getAccount, getOrCreateAssociatedTokenAccount, mintTo, transferChecked } from '@solana/spl-token';
import {
  buyArgs, createQuote, formatMicro, loadQuoteBook, marketKey, marketRecordDigest, payoutForSides, sha256Hex,
  UNIT, validateMarketRecord,
} from '../../../frontend/api/_lib/worm-solana-quote.js';
import { getWormMarket } from '../../../frontend/api/_lib/worm-public.js';
import { WORM_SOLANA_DEMO } from '../../../frontend/shared/worm-solana-demo.js';
import { buildBuyTransaction, decode, encodeBuyArgs, instructions, pdas, verifyBuyTransaction } from '../src/program.js';
import { reconcile } from '../src/reconcile.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REHEARSAL = resolve(HERE, '../../rehearsal');
const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const ROLES = ['admin', 'quote', 'resolver', 'a', 'b'];
const VAULT_FUNDING = 1_000n * UNIT;
const WALLET_FUNDING = 500n * UNIT;
const WALLET_SOL = 0.05;
const EXPLORER = sig => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};
const scenario = flag('scenario', 'tennis');
const fixtures = { tennis: 'replay-1001', 'sol-50': 'replay-sol50' };
if (!Object.hasOwn(fixtures, scenario)) throw new Error('unknown rehearsal scenario');
const solDemo = scenario === 'sol-50';
const STATE_DIR = process.env.PRONOS_REHEARSAL_DIR ?? join(REHEARSAL, '.state', ...(solDemo ? ['sol-50'] : []));
const FIXTURE_PATH = join(REHEARSAL, `${fixtures[scenario]}.fixture.json`);
const TEMPLATE_PATH = join(REHEARSAL, 'replay-1001.record.template.json');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2) + '\n');
};
const sleep = ms => new Promise(done => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);

async function keypair(role) {
  return Keypair.fromSecretKey(Uint8Array.from(await readJson(join(STATE_DIR, 'keys', `${role}.json`))));
}
async function loadState() {
  if (!existsSync(join(STATE_DIR, 'state.json'))) return { operations: [] };
  const state = await readJson(join(STATE_DIR, 'state.json'));
  if ((state.scenario ?? 'tennis') !== scenario) throw new Error('state belongs to a different rehearsal scenario');
  return state;
}
const saveState = state => writeJson(join(STATE_DIR, 'state.json'), state);

function programId() {
  const fromEnv = process.env.PRONOS_TOURNAMENT_PROGRAM_ID;
  if (fromEnv) return new PublicKey(fromEnv);
  const toml = readFileSync(resolve(HERE, '../../Anchor.toml'), 'utf8');
  const devnet = toml.split('[programs.devnet]')[1]?.match(/pronos_tournament\s*=\s*"([^"]+)"/)?.[1];
  return new PublicKey(devnet);
}

// Explicit program, cluster and mint checks before any signed step.
async function context({ requireDeployment = true } = {}) {
  const connection = new Connection(RPC, 'confirmed');
  const genesis = await connection.getGenesisHash();
  if (genesis !== DEVNET_GENESIS && (solDemo || process.env.PRONOS_ALLOW_NON_DEVNET !== 'true')) {
    throw new Error(`refusing to run: RPC genesis ${genesis} is not Solana Devnet`);
  }
  const program = programId();
  const info = await connection.getAccountInfo(program);
  if (!info?.executable) throw new Error(`program ${program.toBase58()} is not deployed on this cluster`);
  const state = await loadState();
  if (requireDeployment && !state.deployment) throw new Error('run `setup` first');
  if (state.deployment && state.deployment.programId !== program.toBase58()) {
    throw new Error('state belongs to a different program ID');
  }
  return { connection, program, state, p: pdas(program), ix: instructions(program) };
}

// Signs, submits and waits for finalization. Errors carry the signature so a
// caller can reconcile a timed-out or failed attempt before rebuilding.
async function sendTx(connection, tx, signers, { skipPreflight = false } = {}) {
  if (!tx.recentBlockhash) {
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('finalized');
    tx.recentBlockhash = blockhash;
    tx.lastValidBlockHeight = lastValidBlockHeight;
  }
  if (signers.length) tx.partialSign(...signers);
  const signature = encodeBase58(tx.signature);
  try {
    await connection.sendRawTransaction(tx.serialize(), { skipPreflight });
    const result = await connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash,
      lastValidBlockHeight: tx.lastValidBlockHeight }, 'finalized');
    if (result.value.err) throw new Error(`transaction failed: ${JSON.stringify(result.value.err)}`);
  } catch (error) {
    throw Object.assign(error, { signature });
  }
  return signature;
}

async function solBalance(connection, key) {
  return (await connection.getBalance(key, 'finalized')) / LAMPORTS_PER_SOL;
}

async function cmdKeys() {
  await mkdir(join(STATE_DIR, 'keys'), { recursive: true, mode: 0o700 });
  for (const role of ROLES) {
    const path = join(STATE_DIR, 'keys', `${role}.json`);
    if (!existsSync(path)) await writeFile(path, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
    log(role.padEnd(9), (await keypair(role)).publicKey.toBase58());
  }
  log(`\nFund the admin with about 3 Devnet SOL (faucet.solana.com). The admin funds the other roles.`);
}

async function reviewSolDemo() {
  const reviewer = flag('reviewer');
  const simulatedWinner = flag('simulate-winner');
  if (!reviewer || !['yes', 'no'].includes(simulatedWinner)) {
    throw new Error('SOL review needs --reviewer and an explicit --simulate-winner yes|no');
  }
  const state = await loadState();
  if (state.deployment) throw new Error('the existing market record is already pinned on chain');
  const { eventId, marketId, conditionId } = WORM_SOLANA_DEMO;
  const venueUrl = `https://gamma-api.polymarket.com/markets?condition_ids=${conditionId}`;
  const [template, fixture, worm, venueResponse] = await Promise.all([
    readJson(TEMPLATE_PATH), readJson(FIXTURE_PATH), getWormMarket({ marketId }), fetch(venueUrl),
  ]);
  if (!venueResponse.ok) throw new Error(`Polymarket market lookup returned ${venueResponse.status}`);
  const venue = (await venueResponse.json()).find(row => row.conditionId === conditionId);
  const wormVenue = worm.venues.find(row => row.venue === 'polymarket' && row.marketKey === conditionId);
  const outcomes = JSON.parse(venue?.outcomes ?? 'null');
  const wormYes = worm.outcomes.find(row => row.is_yes)?.text;
  const wormNo = worm.outcomes.find(row => !row.is_yes)?.text;
  if (fixture.wormChildId !== marketId || worm.id !== marketId || worm.eventId !== eventId
    || worm.state !== 'open' || wormVenue?.settlement?.state !== 'open' || venue?.closed !== false
    || !/Solana dip to \$50 by December 31, 2026/i.test(venue.question)
    || !Array.isArray(outcomes) || outcomes.length !== 2 || !outcomes.includes(wormYes)
    || !outcomes.includes(wormNo) || wormYes === wormNo || !Number.isFinite(Date.parse(worm.resolutionAt))) {
    throw new Error('could not verify the open $50 SOL contract and its outcome mapping');
  }
  const yesIndex = outcomes.indexOf(wormYes);
  const winnerIndex = simulatedWinner === 'yes' ? yesIndex : 1 - yesIndex;
  const payouts = outcomes.map((_, index) => index === winnerIndex ? Number(UNIT) : 0);
  const retrievedAt = new Date().toISOString();
  const evidence = { kind: 'pronos.worm-solana.simulated-resolution.v1', synthetic: true, simulatedWinner,
    retrievedAt, conditionId, venueUrl, question: venue.question, venueClosed: venue.closed, wormMarket: worm,
    outcomes, payouts, fixtureDigest: sha256Hex(fixture) };
  const evidenceDigest = sha256Hex(evidence);
  state.scenario = scenario;
  state.reviewedRecord = { ...template, deployment: 'devnet-sol50-rehearsal', cycleId: 1050,
    marketId: 'replay-sol-50', wormChildId: marketId, wormParentId: eventId, title: venue.question,
    rules: venue.description ?? worm.description, polymarketConditionId: conditionId, polymarketOutcomes: outcomes,
    sideOutcomeIndex: { yes: yesIndex, no: 1 - yesIndex }, kickoffAt: worm.resolutionAt,
    review: { status: 'approved', reviewer, reviewedAt: retrievedAt, payouts, evidenceDigest,
      wormVenueKey: wormVenue.marketKey, synthetic: true, simulatedWinner } };
  validateMarketRecord({ ...state.reviewedRecord, tradingCutoff: retrievedAt });
  await writeJson(join(STATE_DIR, 'evidence', `resolution-${evidenceDigest}.json`), evidence);
  await saveState(state);
  log(`Verified ${venue.question} | real market open | simulated Devnet winner: ${simulatedWinner.toUpperCase()}`);
}

async function cmdReview() {
  if (solDemo) return reviewSolDemo();
  const required = ['reviewer', 'condition', 'outcomes', 'yes-index', 'payouts', 'kickoff'];
  const missing = required.filter(name => !flag(name));
  if (missing.length) throw new Error(`review needs --${missing.join(', --')}`);
  const template = await readJson(TEMPLATE_PATH);
  const fixture = await readJson(FIXTURE_PATH);
  const conditionId = flag('condition').toLowerCase();
  const retrievedAt = new Date().toISOString();
  const worm = await getWormMarket({ marketId: template.wormChildId, includeEventSchedule: true });
  const resolutionUrl = `https://data-api.polymarket.com/v2/resolutions?condition=${conditionId}`;
  const resolutionText = await (await fetch(resolutionUrl)).text();
  if (!resolutionText.toLowerCase().includes(conditionId)) throw new Error('Polymarket response does not mention the condition');
  const venue = worm.venues.find(v => v.venue === 'polymarket');
  log('Worm child:', worm.id, '|', worm.title, '|', worm.eventTitle, '| state', worm.state);
  log('Worm outcomes:', JSON.stringify(worm.outcomes), '| polymarket venue key', venue?.marketKey ?? '(none)',
    '| settlement', JSON.stringify(venue?.settlement ?? null));
  log('Polymarket resolution:', resolutionText.slice(0, 2000));
  const yesIndex = Number(flag('yes-index'));
  const outcomes = flag('outcomes').split('|');
  const payouts = flag('payouts').split(',').map(Number);
  const evidence = { kind: 'pronos.worm-solana.resolution-evidence.v1', conditionId, retrievedAt, resolutionUrl,
    resolutionText, wormMarket: worm, outcomes, payouts, fixtureDigest: sha256Hex(fixture) };
  const evidenceDigest = sha256Hex(evidence);
  await writeJson(join(STATE_DIR, 'evidence', `resolution-${evidenceDigest}.json`), evidence);
  const record = { ...template,
    wormParentId: worm.eventId ?? null, title: worm.title, rules: worm.rules ?? worm.description ?? null,
    rulesTranslationEs: flag('rules-es'), polymarketConditionId: conditionId, polymarketOutcomes: outcomes,
    sideOutcomeIndex: { yes: yesIndex, no: 1 - yesIndex }, kickoffAt: new Date(flag('kickoff')).toISOString(),
    review: { status: 'approved', reviewer: flag('reviewer'), reviewedAt: retrievedAt, payouts, evidenceDigest,
      wormVenueKey: venue?.marketKey ?? null } };
  payoutForSides({ record, payouts });
  const state = await loadState();
  state.reviewedRecord = record;
  await saveState(state);
  log(`\nReviewed record saved. Evidence digest ${evidenceDigest}. Rehearsal cutoff is set by \`setup\`.`);
}

async function cmdTransferCheck() {
  const { connection, state } = await context();
  const mint = new PublicKey(state.deployment.mint);
  const [a, b] = [await keypair('a'), await keypair('b')];
  const from = new PublicKey(state.deployment.tokenAccounts.a);
  const to = new PublicKey(state.deployment.tokenAccounts.b);
  const before = [(await getAccount(connection, from, 'finalized')).amount, (await getAccount(connection, to, 'finalized')).amount];
  const signature = await transferChecked(connection, a, from, mint, to, a, UNIT, 6, [], { commitment: 'finalized' });
  const after = [(await getAccount(connection, from, 'finalized')).amount, (await getAccount(connection, to, 'finalized')).amount];
  // Send it back so both wallets start the market at 500.
  const back = await transferChecked(connection, b, to, mint, from, b, UNIT, 6, [], { commitment: 'finalized' });
  const result = { signature, back, deltas: { a: (after[0] - before[0]).toString(), b: (after[1] - before[1]).toString() } };
  state.transferCheck = result;
  await saveState(state);
  log('Signed SPL transfer finalized:', EXPLORER(signature), result.deltas);
  return result;
}

async function cmdSetup() {
  const connection = new Connection(RPC, 'confirmed');
  const genesis = await connection.getGenesisHash();
  if (genesis !== DEVNET_GENESIS) throw new Error('setup only runs on Devnet');
  const program = programId();
  if (!(await connection.getAccountInfo(program))?.executable) throw new Error('deploy the program first');
  const state = await loadState();
  if (!state.reviewedRecord) throw new Error('run `review` first');
  if (state.deployment) throw new Error('already set up; use a new PRONOS_REHEARSAL_DIR for a new rehearsal');
  const cutoffMinutes = Number(flag('cutoff-minutes', '3'));
  if (!Number.isFinite(cutoffMinutes) || cutoffMinutes <= 0) throw new Error('cutoff must be a positive number of minutes');
  validateMarketRecord({ ...state.reviewedRecord, tradingCutoff: new Date().toISOString() });
  const p = pdas(program);
  if (await connection.getAccountInfo(p.config, 'finalized')) {
    throw new Error('the rehearsal program already has a config; refusing to initialize it again');
  }
  const [admin, quote, resolver, a, b] = await Promise.all(ROLES.map(keypair));
  if (await solBalance(connection, admin.publicKey) < 1) throw new Error('fund the admin with Devnet SOL first');
  const fundTx = new Transaction().add(...[quote, resolver, a, b].map(k => SystemProgram.transfer({
    fromPubkey: admin.publicKey, toPubkey: k.publicKey, lamports: Math.round(WALLET_SOL * LAMPORTS_PER_SOL) })));
  fundTx.feePayer = admin.publicKey;
  const fundSig = await sendTx(connection, fundTx, [admin]);
  const mint = await createMint(connection, admin, admin.publicKey, null, 6, undefined, { commitment: 'finalized' });
  const ix = instructions(program);
  const init = new Transaction().add(ix.initialize({ admin: admin.publicKey, mint,
    quoteAuthority: quote.publicKey, resolutionAuthority: resolver.publicKey }));
  init.feePayer = admin.publicKey;
  const initSig = await sendTx(connection, init, [admin]);
  await mintTo(connection, admin, mint, p.vault, admin, VAULT_FUNDING, [], { commitment: 'finalized' });
  const tokenAccounts = {};
  for (const [role, key] of [['a', a], ['b', b]]) {
    const account = await getOrCreateAssociatedTokenAccount(connection, admin, mint, key.publicKey, false, 'finalized');
    await mintTo(connection, admin, mint, account.address, admin, WALLET_FUNDING, [], { commitment: 'finalized' });
    tokenAccounts[role] = account.address.toBase58();
  }
  const record = { ...state.reviewedRecord, tradingCutoff: new Date(Date.now() + cutoffMinutes * 60_000).toISOString() };
  validateMarketRecord(record);
  const args = { cycleId: record.cycleId, marketKey: marketKey(record), recordDigest: marketRecordDigest(record),
    tradingCutoff: BigInt(Math.floor(Date.parse(record.tradingCutoff) / 1000)), feeBps: record.feeBps,
    feePolicyVersion: record.feePolicyVersion, maxWalletShares: BigInt(record.maxWalletShares) * UNIT,
    maxSideShares: BigInt(record.maxSideShares) * UNIT };
  const create = new Transaction().add(ix.createMarket({ admin: admin.publicKey, args }));
  create.feePayer = admin.publicKey;
  const marketSig = await sendTx(connection, create, [admin]);
  state.record = record;
  state.deployment = { cluster: 'devnet', rpc: RPC, programId: program.toBase58(), mint: mint.toBase58(),
    config: p.config.toBase58(), vault: p.vault.toBase58(), market: p.market(args.cycleId, args.marketKey).toBase58(),
    recordDigest: args.recordDigest, marketKey: args.marketKey, tokenAccounts,
    authorities: { admin: admin.publicKey.toBase58(), quote: quote.publicKey.toBase58(), resolver: resolver.publicKey.toBase58() },
    wallets: { a: a.publicKey.toBase58(), b: b.publicKey.toBase58() },
    setupSignatures: { fund: fundSig, initialize: initSig, createMarket: marketSig } };
  await saveState(state);
  log('Deployment ready:', state.deployment);
}

// Quote service (server role) and wallet (buyer role) in one process for the
// rehearsal. The quote authority signs only the message built for the quote.
async function cmdBuy({ wallet = flag('wallet'), side = flag('side'), shares = flag('shares', '100'), expectFailure = false } = {}) {
  const { connection, program, state, p } = await context();
  const buyer = await keypair(wallet);
  const quoteAuthority = await keypair('quote');
  const fixture = await readJson(FIXTURE_PATH);
  const book = await loadQuoteBook({ record: state.record, side, fixture });
  const quote = createQuote({ record: state.record, buyer: buyer.publicKey.toBase58(), side, shares: BigInt(shares) * UNIT, book });
  await writeJson(join(STATE_DIR, 'evidence', `quote-${quote.quoteId}.json`), quote);
  log(`Quote ${quote.quoteId.slice(0, 12)}… ${side.toUpperCase()} ${quote.display.shares} shares @ ${quote.display.averagePrice}:`,
    `notional ${quote.display.notional} + simulated fee ${quote.display.fee} = ${quote.display.total} test MXNP,`,
    `expires ${new Date(quote.expiresAt * 1000).toISOString()} [${book.label}]`);
  const args = buyArgs(quote);
  const market = new PublicKey(state.deployment.market);
  const mint = new PublicKey(state.deployment.mint);
  const buyerToken = new PublicKey(state.deployment.tokenAccounts[wallet]);
  const op = { kind: 'buy', wallet: buyer.publicKey.toBase58(), role: wallet, quoteId: quote.quoteId, side,
    shares: quote.shares, total: quote.total, attempts: [], expectFailure };
  state.operations.push(op);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (await connection.getAccountInfo(p.receipt(quote.quoteId), 'finalized')) {
      op.status = 'filled_previously';
      break;
    }
    if (Date.now() / 1000 >= quote.expiresAt) { op.status = 'quote_expired_unfilled'; break; }
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('finalized');
    const { tx, messageHash } = buildBuyTransaction({ programId: program, quote, args, buyer: buyer.publicKey,
      quoteAuthority, market, mint, buyerToken, recentBlockhash: blockhash, lastValidBlockHeight });
    verifyBuyTransaction({ tx, programId: program, expectedData: encodeBuyArgs(args), buyer: buyer.publicKey,
      quoteAuthority: quoteAuthority.publicKey });
    const record = { attempt, messageHash, quoteId: quote.quoteId, operation: 'buy', blockhash,
      lastValidBlockHeight, amounts: { shares: quote.shares, notional: quote.notional, fee: quote.fee, total: quote.total } };
    op.attempts.push(record);
    try {
      record.signature = await sendTx(connection, tx, [buyer], { skipPreflight: expectFailure });
      record.status = 'finalized';
      op.signature = record.signature;
      op.status = 'finalized';
      break;
    } catch (error) {
      Object.assign(record, { signature: error.signature, status: 'error', error: error.message });
      if (expectFailure || /custom program error|transaction failed/i.test(error.message)) {
        op.signature = record.signature;
        op.status = 'rejected';
        break;
      }
      // Timed out or dropped: re-check the receipt before re-signing the same quote.
      await sleep(2_000);
    }
  }
  await saveState(state);
  log(`Buy ${op.status}${op.signature ? `: ${EXPLORER(op.signature)}` : ''}`);
  return op;
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encodeBase58(bytes) {
  let n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const byte of bytes) { if (byte !== 0) break; out = `1${out}`; }
  return out;
}

async function adminTx(build, label) {
  const { connection, ix, state } = await context();
  const admin = await keypair('admin');
  const tx = new Transaction().add(build(ix, admin, state));
  tx.feePayer = admin.publicKey;
  const signature = await sendTx(connection, tx, [admin]);
  state.operations.push({ kind: label, signature, wallet: admin.publicKey.toBase58() });
  await saveState(state);
  log(`${label}: ${EXPLORER(signature)}`);
  return signature;
}

async function waitForCutoff(connection, cutoffSeconds) {
  for (;;) {
    const slot = await connection.getSlot('finalized');
    const time = await connection.getBlockTime(slot);
    if (time != null && time > cutoffSeconds) return time;
    log(`Waiting for the trading cutoff (${Math.max(0, cutoffSeconds - (time ?? 0))}s)…`);
    await sleep(10_000);
  }
}

async function cmdFinalize() {
  const { connection, ix, state } = await context();
  const resolver = await keypair('resolver');
  const cutoff = Math.floor(Date.parse(state.record.tradingCutoff) / 1000);
  await waitForCutoff(connection, cutoff);
  const { payoutYes, payoutNo } = payoutForSides({ record: state.record, payouts: state.record.review.payouts });
  const evidenceDigest = state.record.review.evidenceDigest;
  const tx = new Transaction().add(ix.finalize({ resolutionAuthority: resolver.publicKey,
    market: new PublicKey(state.deployment.market), payoutYes, payoutNo, evidenceDigest }));
  tx.feePayer = resolver.publicKey;
  const signature = await sendTx(connection, tx, [resolver]);
  state.operations.push({ kind: 'finalize', signature, wallet: resolver.publicKey.toBase58(),
    payoutYes: payoutYes.toString(), payoutNo: payoutNo.toString(), evidenceDigest });
  await saveState(state);
  log(`Finalized YES=${payoutYes} NO=${payoutNo}: ${EXPLORER(signature)}`);
}

async function cmdClaim({ wallet = flag('wallet'), expectFailure = false } = {}) {
  const { connection, ix, state } = await context();
  const owner = await keypair(wallet);
  const tx = new Transaction().add(ix.claim({ owner: owner.publicKey, market: new PublicKey(state.deployment.market),
    mint: new PublicKey(state.deployment.mint), ownerToken: new PublicKey(state.deployment.tokenAccounts[wallet]) }));
  tx.feePayer = owner.publicKey;
  const op = { kind: 'claim', wallet: owner.publicKey.toBase58(), role: wallet, expectFailure };
  state.operations.push(op);
  try {
    op.signature = await sendTx(connection, tx, [owner], { skipPreflight: expectFailure });
    op.status = 'finalized';
  } catch (error) {
    op.signature = error.signature ?? null;
    op.status = 'rejected';
    op.error = error.message;
  }
  await saveState(state);
  log(`Claim ${wallet} ${op.status}${op.signature ? `: ${EXPLORER(op.signature)}` : ''}`);
  return op;
}

async function snapshot(connection, state) {
  const p = pdas(programId());
  const out = { vault: (await getAccount(connection, p.vault, 'finalized')).amount.toString(), wallets: {} };
  for (const role of ['a', 'b']) {
    const owner = new PublicKey(state.deployment.wallets[role]);
    out.wallets[role] = { sol: await solBalance(connection, owner),
      mxnp: (await getAccount(connection, new PublicKey(state.deployment.tokenAccounts[role]), 'finalized')).amount.toString() };
  }
  const config = decode.Config((await connection.getAccountInfo(p.config, 'finalized')).data);
  out.liability = config.liability.toString();
  return out;
}

// Reference odds are never touched by local buys. For a replay the reference
// is the pinned fixture; a live Worm read is recorded when available.
async function referenceOdds(state) {
  const fixture = await readJson(FIXTURE_PATH);
  let live = null;
  try {
    const { getWormBook } = await import('../../../frontend/api/_lib/worm-public.js');
    const book = await getWormBook({ marketId: state.record.wormChildId, outcome: 'yes', depth: 5 });
    live = { bestBid: book.bestBid, bestAsk: book.bestAsk, observedAt: book.observedAt };
  } catch (error) {
    live = { unavailable: error?.code ?? error?.message };
  }
  return { fixtureDigest: sha256Hex(fixture), yesBestAsk: fixture.books.yes.asks[0].price,
    noBestAsk: fixture.books.no.asks[0].price, wormLive: live };
}

async function cmdReconcile() {
  const { connection, program, state } = await context();
  const result = await reconcile(connection, { programId: program, mint: new PublicKey(state.deployment.mint),
    market: new PublicKey(state.deployment.market), operations: state.operations });
  state.reconciliation = result;
  await saveState(state);
  log(result.ok ? 'Reconciled: positions and payouts match finalized transactions.' : `Problems:\n${result.problems.join('\n')}`);
  return result;
}

async function cmdRun() {
  const commit = execSync('git rev-parse HEAD', { cwd: HERE }).toString().trim();
  const dirty = execSync('git status --porcelain', { cwd: HERE }).toString().trim() !== '';
  let state = await loadState();
  if (!state.deployment) { await cmdSetup(); state = await loadState(); }
  const transferCheck = await cmdTransferCheck();
  const { connection } = await context();
  const oddsBefore = await referenceOdds(state);
  const before = await snapshot(connection, state);
  const buyA = await cmdBuy({ wallet: 'a', side: 'yes', shares: '100' });
  const buyB = await cmdBuy({ wallet: 'b', side: 'no', shares: '100' });
  const oddsAfter = await referenceOdds(state);
  if (solDemo) {
    await adminTx((ix, admin, current) => ix.setMarketPaused({ admin: admin.publicKey,
      market: new PublicKey(current.deployment.market), paused: true }), 'pause_market');
  } else {
    await adminTx((ix, admin) => ix.setBuysPaused({ admin: admin.publicKey, paused: true }), 'pause_buys');
  }
  await cmdFinalize();
  const claimA = await cmdClaim({ wallet: 'a' });
  const claimB = await cmdClaim({ wallet: 'b' });
  const repeat = await cmdClaim({ wallet: 'a', expectFailure: true });
  const after = await snapshot(connection, await loadState());
  const reconciliation = await cmdReconcile();
  state = await loadState();
  const pass = buyA.status === 'finalized' && buyB.status === 'finalized' && claimA.status === 'finalized'
    && claimB.status === 'finalized' && repeat.status === 'rejected' && reconciliation.ok
    && oddsBefore.fixtureDigest === oddsAfter.fixtureDigest;
  const proof = { kind: 'pronos.worm-solana.rehearsal-proof.v1', pass, commit, dirtyWorkingTree: dirty,
    recordedAt: new Date().toISOString(), deployment: state.deployment, record: state.record,
    recordDigest: marketRecordDigest(state.record), fixture: await readJson(FIXTURE_PATH), transferCheck,
    referenceOdds: { before: oddsBefore, after: oddsAfter }, balances: { before, after },
    operations: state.operations.map(op => ({ ...op, explorer: op.signature ? EXPLORER(op.signature) : null })),
    reconciliation, summary: {
      a: `YES 100 for ${formatMicro(BigInt(buyA.total))}, claim ${claimA.status}`,
      b: `NO 100 for ${formatMicro(BigInt(buyB.total))}, claim ${claimB.status}`,
      repeatClaim: repeat.status } };
  const path = join(REHEARSAL, 'runs', `${state.record.deployment}-${proof.recordedAt.replace(/[:.]/g, '-')}.json`);
  await writeJson(path, proof);
  log(`\n${pass ? 'PASS' : 'FAIL'}: proof written to ${path}`);
  if (!pass) process.exitCode = 1;
}

const COMMANDS = {
  keys: cmdKeys, review: cmdReview, setup: cmdSetup, 'transfer-check': cmdTransferCheck, buy: () => cmdBuy(),
  pause: () => adminTx((ix, admin) => ix.setBuysPaused({ admin: admin.publicKey, paused: true }), 'pause_buys'),
  unpause: () => adminTx((ix, admin) => ix.setBuysPaused({ admin: admin.publicKey, paused: false }), 'unpause_buys'),
  finalize: cmdFinalize, claim: () => cmdClaim(), reconcile: cmdReconcile, run: cmdRun,
};

if (!COMMANDS[command]) {
  log(`usage: rehearsal.mjs <${Object.keys(COMMANDS).join('|')}>`);
  process.exitCode = 1;
} else {
  COMMANDS[command]().catch(error => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}

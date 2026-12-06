#!/usr/bin/env node
// Devnet rehearsal for the Pronos x Worm tournament program: two prefunded
// test wallets, one reviewed replay child, buy -> finalize -> claim, then a
// reconciliation of finalized transactions. Test MXNP and Devnet SOL only.
//
//   node bin/rehearsal.mjs keys
//   node bin/rehearsal.mjs review --reviewer <name> --condition 0x... --outcomes "A|B" --yes-index 0 \
//        --payouts 1000000,0 --kickoff 2026-11-20T15:00:00Z [--rules-es "..."]
//   node bin/rehearsal.mjs run [--cutoff-minutes 5]
//
// Individual steps: transfer-check, setup, buy --wallet a|b --side yes|no --shares 100,
// pause, unpause, finalize, claim --wallet a|b, reconcile.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import {
  createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToInstruction,
  createTransferCheckedInstruction, getAccount, getAssociatedTokenAddressSync, MINT_SIZE, TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  buyArgs, createQuote, formatMicro, loadQuoteBook, marketKey, marketRecordDigest, payoutForSides, sha256Hex,
  UNIT, validateMarketRecord,
} from '../../../frontend/api/_lib/worm-solana-quote.js';
import { getWormMarket } from '../../../frontend/api/_lib/worm-public.js';
import { WORM_SOLANA_DEMO, WORM_SOLANA_DEMO_CYCLES } from '../../../frontend/shared/worm-solana-demo.js';
import { buildBuyTransaction, decode, encodeBuyArgs, instructions, pdas, verifyBuyTransaction } from '../src/program.js';
import { reconcile } from '../src/reconcile.js';
import { finalizedBlockhash, runFinalizedStep, withRehearsalLock, writePrivateJson as writeJson } from '../src/rehearsal-journal.js';
import { assertConfig, assertInstruction, assertMarket, assertMint, assertReceipt, assertTransfer, assertWalletAccounts,
  finalizedTransaction, requireMatch, verifyBrowserBuy, verifyBrowserClaim } from '../src/rehearsal-evidence.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REHEARSAL = resolve(HERE, '../../rehearsal');
const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const AUTHORITY_ROLES = ['admin', 'quote', 'resolver'];
const BUYER_ROLES = ['a', 'b'];
const ROLES = [...AUTHORITY_ROLES, ...BUYER_ROLES];
const VAULT_FUNDING = 1_000n * UNIT;
const WALLET_FUNDING = 500n * UNIT;
const COFOUNDER_PROGRAM = 'FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ';
const INTENDED_ROLES = {
  admin: '8WE5LBLah6avdAPzQ5nRNAccYMEun4MdVpu7bsxW5s8B',
  quote: 'KiSRtYXm5wUs9LhtJT2MGdmhKKASp9Yy3yhZMMJrMqs',
  resolver: '78VG6u1DyLgqa1BzovMirgqZBWoYEdCmUjwN6q73Yk3b',
  a: 'D4xJ57RsutkwXMsT98xteqkzDWUhbLumrznZ1jL7dUr8',
  b: '83s4rRdPcTtLGrdvDrX4JpU9qgU2vPK4dC2NBU7oAJX5',
};
const PROGRAM_LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const ERRORS = { BuysPaused: 6003, MarketNotOpen: 6004, TradingOpen: 6006, AlreadyClaimed: 6020 };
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
const sleep = ms => new Promise(done => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);

async function keypair(role) {
  return Keypair.fromSecretKey(Uint8Array.from(await readJson(join(STATE_DIR, 'keys', `${role}.json`))));
}
async function loadState() {
  if (!existsSync(join(STATE_DIR, 'state.json'))) return { scenario, operations: [], journal: {} };
  const state = await readJson(join(STATE_DIR, 'state.json'));
  if ((state.scenario ?? 'tennis') !== scenario) throw new Error('state belongs to a different rehearsal scenario');
  state.journal ??= {};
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

function assertLocalAuthority(program, role, address, deployment) {
  if (program.toBase58() === COFOUNDER_PROGRAM && !(deployment?.browserBuyers && BUYER_ROLES.includes(role))) {
    requireMatch(address, INTENDED_ROLES[role], `intended Devnet rehearsal signer ${role}`);
  }
  if (deployment) {
    requireMatch(address, deployment.authorities[role] ?? deployment.wallets[role], `pinned Devnet rehearsal signer ${role}`);
  }
}

async function signer({ program, state }, role) {
  if (!ROLES.includes(role)) throw new Error(`Unknown rehearsal wallet: ${role}`);
  const pinned = state.deployment ?? state.setup;
  if (pinned?.browserBuyers && BUYER_ROLES.includes(role)) throw new Error(`Wallet ${role} signs in the browser`);
  const key = await keypair(role);
  assertLocalAuthority(program, role, key.publicKey, pinned);
  return key;
}

async function context({ requireDeployment = true } = {}) {
  const connection = new Connection(RPC, 'confirmed');
  const genesis = await connection.getGenesisHash();
  if (genesis !== DEVNET_GENESIS) throw new Error(`Expected Solana Devnet, got genesis ${genesis}`);
  const program = programId();
  const info = await connection.getAccountInfo(program, 'finalized');
  if (!info?.executable || !info.owner.equals(PROGRAM_LOADER)) {
    throw new Error(`Expected finalized upgradeable program ${program.toBase58()} on Devnet`);
  }
  const state = await loadState();
  const { deployment } = state;
  if (requireDeployment && !deployment) throw new Error('run setup first');
  const pinned = deployment ?? state.setup;
  let market;
  if (pinned) {
    requireMatch(pinned.programId, program, 'pinned program ID');
    requireMatch(pinned.cluster, 'devnet', 'pinned cluster');
    for (const [role, address] of Object.entries({ ...pinned.authorities, ...pinned.wallets })) {
      assertLocalAuthority(program, role, address, pinned);
    }
  }
  const ctx = { connection, program, state, p: pdas(program), ix: instructions(program) };
  if (deployment) {
    await assertConfig(connection, { ...ctx, deployment });
    await assertWalletAccounts(connection, deployment);
    requireMatch(deployment.marketKey, marketKey(state.record), 'reviewed child market key');
    market = await assertMarket(connection, { ...ctx, deployment, record: state.record, recordDigest: marketRecordDigest(state.record) });
  }
  return { ...ctx, market };
}

function step({ connection, state }, id, build, options = {}) {
  return runFinalizedStep({ connection, journal: state.journal, id, build, save: () => saveState(state), ...options });
}

function transaction(payer, ...instructionsToSend) {
  const tx = new Transaction().add(...instructionsToSend);
  tx.feePayer = payer.publicKey;
  return { tx, signers: [payer] };
}

async function solBalance(connection, key) {
  return (await connection.getBalance(key, 'finalized')) / LAMPORTS_PER_SOL;
}

async function cmdKeys() {
  await mkdir(join(STATE_DIR, 'keys'), { recursive: true, mode: 0o700 });
  const program = programId();
  const state = await loadState();
  const pinned = state.deployment ?? state.setup;
  for (const role of ROLES) {
    if (pinned?.browserBuyers && BUYER_ROLES.includes(role)) {
      log(role.padEnd(9), pinned.wallets[role], '(browser signs)');
      continue;
    }
    const path = join(STATE_DIR, 'keys', `${role}.json`);
    if (!existsSync(path)) {
      if (program.toBase58() === COFOUNDER_PROGRAM) {
        throw new Error(`Missing authorized ${role} signer ${INTENDED_ROLES[role]}. Supply the existing signer in the private rehearsal directory.`);
      }
      await writeFile(path, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: 'wx' });
    }
    const key = await keypair(role);
    assertLocalAuthority(program, role, key.publicKey, pinned);
    log(role.padEnd(9), key.publicKey.toBase58());
  }
  log('Fund the admin with Devnet SOL. Setup transfers only role funding shortfalls.');
}

async function reviewSolDemo() {
  const reviewer = flag('reviewer');
  const simulatedWinner = flag('simulate-winner');
  if (!reviewer || !['yes', 'no'].includes(simulatedWinner)) {
    throw new Error('SOL review needs --reviewer and an explicit --simulate-winner yes|no');
  }
  const state = await loadState();
  if (state.deployment || state.setup) throw new Error('the rehearsal record is already pinned');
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
  if (state.deployment || state.setup) throw new Error('the rehearsal record is already pinned');
  state.reviewedRecord = record;
  await saveState(state);
  log(`\nReviewed record saved. Evidence digest ${evidenceDigest}. Rehearsal cutoff is set by \`setup\`.`);
}

async function cmdSetup() {
  const ctx = await context({ requireDeployment: false });
  const { connection, program, state, p, ix } = ctx;
  if (state.deployment) return;
  if (!state.reviewedRecord) throw new Error('run review first');
  const cutoffMinutes = Number(flag('cutoff-minutes', '5'));
  if (!Number.isFinite(cutoffMinutes) || cutoffMinutes <= 0) throw new Error('cutoff must be a positive number of minutes');
  const reviewed = state.reviewedRecord;
  validateMarketRecord({ ...reviewed, tradingCutoff: new Date().toISOString() });
  const fixture = await readJson(FIXTURE_PATH);
  requireMatch(fixture.wormChildId, reviewed.wormChildId, 'reviewed replay fixture child');
  requireMatch(fixture.synthetic, true, 'synthetic replay fixture');
  if (solDemo) {
    requireMatch(reviewed.wormParentId, WORM_SOLANA_DEMO.eventId, 'SOL December parent');
    requireMatch(reviewed.wormChildId, WORM_SOLANA_DEMO.marketId, 'SOL $50 child');
    requireMatch(reviewed.polymarketConditionId, WORM_SOLANA_DEMO.conditionId, 'SOL $50 venue condition');
    if (!WORM_SOLANA_DEMO_CYCLES.includes(reviewed.cycleId)) throw new Error(`SOL $50 cycle ${reviewed.cycleId} is not allowed`);
    requireMatch(reviewed.review.synthetic, true, 'synthetic resolution label');
    const payout = payoutForSides({ record: reviewed, payouts: reviewed.review.payouts });
    requireMatch(reviewed.review.simulatedWinner, payout.payoutYes === UNIT ? 'yes' : 'no', 'explicit simulated winner');
    requireMatch(fixture.books.yes.asks[0].price, '0.74', 'SOL $50 YES fixture quote');
    requireMatch(fixture.books.no.asks[0].price, '0.27', 'SOL $50 NO fixture quote');
  }
  const [admin, quote, resolver] = await Promise.all(AUTHORITY_ROLES.map(role => signer(ctx, role)));
  const browserBuyers = state.setup?.browserBuyers === true;
  const [a, b] = browserBuyers
    ? BUYER_ROLES.map(role => new PublicKey(state.setup.wallets[role]))
    : (await Promise.all(BUYER_ROLES.map(role => signer(ctx, role)))).map(key => key.publicKey);
  const existingConfig = await connection.getAccountInfo(p.config, 'finalized');
  if (existingConfig && !state.journal['setup:initialize']?.length) {
    throw new Error('Program already has a config outside this rehearsal. Refusing to initialize or take it over.');
  }
  const mintPath = join(STATE_DIR, 'keys', 'mint.json');
  if (!state.setup) {
    if (!existsSync(mintPath)) await writeJson(mintPath, [...Keypair.generate().secretKey]);
    const mint = (await keypair('mint')).publicKey;
    state.setup = { cluster: 'devnet', programId: program.toBase58(), mint: mint.toBase58(),
      config: p.config.toBase58(), vault: p.vault.toBase58(), cutoffMinutes,
      fixtureDigest: sha256Hex(fixture),
      authorities: { admin: admin.publicKey.toBase58(), quote: quote.publicKey.toBase58(), resolver: resolver.publicKey.toBase58() },
      wallets: { a: a.toBase58(), b: b.toBase58() },
      tokenAccounts: { a: getAssociatedTokenAddressSync(mint, a).toBase58(),
        b: getAssociatedTokenAddressSync(mint, b).toBase58() } };
    await saveState(state);
  }
  const deployment = state.setup;
  requireMatch(deployment.fixtureDigest, sha256Hex(fixture), 'checkpointed fixture digest');
  const mint = await keypair('mint');
  requireMatch(mint.publicKey, deployment.mint, 'checkpointed mint signer');
  if (existingConfig) await assertConfig(connection, { ...ctx, deployment });
  const verifyAbsent = (address, label) => async () => {
    if (await connection.getAccountInfo(address, 'finalized')) throw new Error(`${label} exists without its finalized signature`);
  };

  const fundId = 'setup:fund';
  if (!state.funding) {
    // A buy rents both the Anchor position (106 bytes) and quote receipt (226).
    const [walletRent, positionRent, receiptRent] = await Promise.all(
      [0, 106, 226].map(size => connection.getMinimumBalanceForRentExemption(size, 'finalized')),
    );
    const walletFees = walletRent + 100_000;
    const buyerFunds = walletFees + positionRent + receiptRent;
    // Anchor validates and provisionally creates the paused diagnostic's
    // receipt before the handler returns MarketNotOpen and rolls it back.
    const targets = [[quote.publicKey, walletFees], [resolver.publicKey, walletFees], [a, buyerFunds + receiptRent], [b, buyerFunds]];
    state.funding = await Promise.all(targets.map(async ([recipient, target]) => {
      const current = await connection.getBalance(recipient, 'finalized');
      return { recipient: recipient.toBase58(), current, lamports: Math.max(0, target - current) };
    }));
    await saveState(state);
  }
  const funding = state.funding.filter(row => row.lamports > 0);
  const setupSignatures = {};
  if (!Object.keys(state.journal).length) {
    const [available, ...rent] = await Promise.all([
      connection.getBalance(admin.publicKey, 'finalized'),
      ...[MINT_SIZE, 165, 165, 165, 179, 178].map(size => connection.getMinimumBalanceForRentExemption(size, 'finalized')),
    ]);
    const required = funding.reduce((total, row) => total + row.lamports, 100_000) + rent.reduce((total, value) => total + value, 0);
    if (available < required) throw new Error(`The authorized admin needs at least ${required} Devnet lamports to start this rehearsal`);
  }
  if (funding.length) {
    setupSignatures.fund = await step(ctx, fundId, async () => transaction(admin, ...funding.map(row =>
      SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: new PublicKey(row.recipient), lamports: row.lamports }))), {
      recoverExpiry: async () => {
        for (const row of funding) requireMatch(await connection.getBalance(new PublicKey(row.recipient), 'finalized'),
          row.current, `funding baseline for ${row.recipient}`);
      },
    });
  }

  setupSignatures.mint = await step(ctx, 'setup:mint', async () => {
    const rent = await connection.getMinimumBalanceForRentExemption(MINT_SIZE, 'finalized');
    const result = transaction(admin, SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint.publicKey,
      space: MINT_SIZE, lamports: rent, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, 6, admin.publicKey, null));
    result.signers.push(mint);
    return result;
  }, { recoverExpiry: verifyAbsent(mint.publicKey, 'mint') });
  await assertMint(connection, mint.publicKey, admin.publicKey);

  setupSignatures.initialize = await step(ctx, 'setup:initialize', async () => transaction(admin, ix.initialize({
    admin: admin.publicKey, mint: mint.publicKey, quoteAuthority: quote.publicKey, resolutionAuthority: resolver.publicKey,
  })), { recoverExpiry: verifyAbsent(p.config, 'config') });
  await assertConfig(connection, { ...ctx, deployment });

  const startingVault = BigInt(deployment.startingVault ?? VAULT_FUNDING);
  const mintTargets = [
    ['a', a, new PublicKey(deployment.tokenAccounts.a), WALLET_FUNDING],
    ['b', b, new PublicKey(deployment.tokenAccounts.b), WALLET_FUNDING],
  ];
  if (browserBuyers) {
    requireMatch((await getAccount(connection, p.vault, 'finalized')).amount, startingVault, 'browser cycle starting vault');
  } else {
    mintTargets.unshift(['vault', null, p.vault, VAULT_FUNDING]);
  }
  for (const [role, owner, token, amount] of mintTargets) {
    const mintStep = `setup:mint-${role}`;
    const checkBaseline = async () => {
      if (await connection.getAccountInfo(token, 'finalized')) {
        requireMatch((await getAccount(connection, token, 'finalized')).amount, 0n, `${role} balance before mint`);
      }
    };
    if (browserBuyers && !state.journal[mintStep]?.length) await checkBaseline();
    setupSignatures[role] = await step(ctx, mintStep, async () => {
      const create = owner && createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, token, owner, mint.publicKey);
      return transaction(admin, ...[create, createMintToInstruction(mint.publicKey, token, admin.publicKey, amount)].filter(Boolean));
    }, { recoverExpiry: checkBaseline });
    requireMatch((await getAccount(connection, token, 'finalized')).amount, amount, `initial ${role} test MXNP`);
  }

  if (!state.record) {
    const slot = await connection.getSlot('finalized');
    const chainTime = await connection.getBlockTime(slot);
    if (!Number.isFinite(chainTime)) throw new Error('Could not read the finalized Devnet clock');
    state.record = { ...state.reviewedRecord,
      tradingCutoff: new Date((chainTime + deployment.cutoffMinutes * 60) * 1000).toISOString() };
    await saveState(state);
  }
  const { record } = state;
  const args = { cycleId: record.cycleId, marketKey: marketKey(record), recordDigest: marketRecordDigest(record),
    tradingCutoff: BigInt(Math.floor(Date.parse(record.tradingCutoff) / 1000)), feeBps: record.feeBps,
    feePolicyVersion: record.feePolicyVersion, maxWalletShares: BigInt(record.maxWalletShares) * UNIT,
    maxSideShares: BigInt(record.maxSideShares) * UNIT };
  const market = p.market(args.cycleId, args.marketKey);
  setupSignatures.createMarket = await step(ctx, 'setup:market', async () => transaction(admin, ix.createMarket({
    admin: admin.publicKey, args,
  })), { recoverExpiry: verifyAbsent(market, 'market') });
  const ready = { ...deployment, market: market.toBase58(), recordDigest: args.recordDigest, marketKey: args.marketKey, setupSignatures };
  await assertMarket(connection, { ...ctx, deployment: ready, record, recordDigest: args.recordDigest });
  await assertWalletAccounts(connection, ready);
  state.deployment = ready;
  await saveState(state);
  log(`Devnet rehearsal ready: ${ready.market}`);
}

function requestedBrowserBuyers() {
  if (!argv.includes('--browser-wallet-a') && !argv.includes('--browser-wallet-b')) return null;
  return Object.fromEntries(BUYER_ROLES.map(role => {
    const address = flag(`browser-wallet-${role}`);
    try {
      const owner = new PublicKey(address);
      if (owner.toBase58() !== address || !PublicKey.isOnCurve(owner.toBytes())) throw new Error();
      return [role, address];
    } catch {
      throw new Error(`--browser-wallet-${role} must be a canonical on-curve Solana address`);
    }
  }));
}

async function pinBrowserBuyers({ connection, program, state, p, market }, wallets, cutoffMinutes) {
  const { deployment } = state;
  const priorWallets = [deployment, ...(state.previousCycles ?? []).map(row => row.deployment)];
  const used = new Set([...Object.values(deployment.authorities),
    ...priorWallets.flatMap(previous => Object.values(previous.wallets))]);
  if (wallets.a === wallets.b || Object.values(wallets).some(address => used.has(address))) {
    throw new Error('Provide two distinct browser buyer addresses unused by this rehearsal');
  }
  const config = await assertConfig(connection, { p, program, deployment });
  requireMatch(config.liability, 0n, 'prior cycle outstanding liability');
  requireMatch(market.reserved, 0n, 'prior cycle market reserve');
  if (market.status === 2) {
    for (const role of BUYER_ROLES) {
      const address = p.position(new PublicKey(deployment.market), new PublicKey(deployment.wallets[role]));
      const account = await connection.getAccountInfo(address, 'finalized');
      if (account && (!account.owner.equals(program) || !decode.Position(account.data).claimed)) {
        throw new Error(`Finish the prior cycle claim for wallet ${role} before rotating buyers`);
      }
    }
  } else {
    requireMatch(market.yesShares + market.noShares, 0n, 'expired cycle shares');
  }
  const mint = new PublicKey(deployment.mint);
  const vault = await getAccount(connection, p.vault, 'finalized');
  if (vault.amount < VAULT_FUNDING) throw new Error('The existing test vault is below the rehearsal funding floor');
  const tokenAccounts = Object.fromEntries(BUYER_ROLES.map(role => [role,
    getAssociatedTokenAddressSync(mint, new PublicKey(wallets[role])).toBase58()]));
  const { setup } = state;
  return { ...setup, wallets, tokenAccounts, browserBuyers: true, startingVault: vault.amount.toString(), cutoffMinutes };
}

// Reuse the devnet config and mint. An expired empty cycle can reuse its
// original buyers. A new browser pair can also follow a settled cycle.
async function cmdNewCycle() {
  if (!solDemo) throw new Error('new-cycle is only for the SOL $50 rehearsal');
  const browserBuyers = requestedBrowserBuyers();
  const cycleId = Number(flag('cycle-id'));
  const cutoffMinutes = Number(flag('cutoff-minutes'));
  if (!WORM_SOLANA_DEMO_CYCLES.includes(cycleId)) throw new Error(`--cycle-id must be one of ${WORM_SOLANA_DEMO_CYCLES.join(', ')}`);
  if (!Number.isFinite(cutoffMinutes) || cutoffMinutes <= 0) throw new Error('--cutoff-minutes must be a positive number');
  const state = await loadState();
  if (!state.deployment || !state.record || !state.reviewedRecord) throw new Error('finish setup for the current cycle first');
  if (state.record.cycleId === cycleId) throw new Error(`cycle ${cycleId} is already the current cycle`);
  if ((state.previousCycles ?? []).some(row => row.record.cycleId === cycleId)) throw new Error(`cycle ${cycleId} was already used`);
  const activity = Object.keys(state.journal).filter(id => !id.startsWith('setup:'));
  if (!browserBuyers && (activity.length || state.operations?.length || state.browser || state.deployment.browserBuyers)) {
    throw new Error(`the current cycle has activity (${activity.join(', ') || 'operations'}); settle it instead`);
  }
  const ctx = await context();
  const { connection, market } = ctx;
  const slot = await connection.getSlot('finalized');
  const chainTime = await connection.getBlockTime(slot);
  if (!Number.isFinite(chainTime) || chainTime * 1000 < Date.parse(state.record.tradingCutoff)) {
    throw new Error('the current cycle is still open; use it instead of starting a new one');
  }
  let archive = { record: state.record, deployment: state.deployment, marketSignature: state.journal['setup:market'] };
  if (browserBuyers) {
    if (market.status !== 2 && (activity.length || state.operations?.length || state.browser)) {
      throw new Error('Settle the active rehearsal before rotating buyers');
    }
    state.setup = await pinBrowserBuyers(ctx, browserBuyers, cutoffMinutes);
    archive = { ...archive, journal: state.journal, operations: state.operations, reconciliation: state.reconciliation };
    state.journal = Object.fromEntries(['setup:mint', 'setup:initialize'].map(id => [id, state.journal[id]]));
    state.operations = [];
    for (const field of ['funding', 'browser', 'run', 'transferCheck', 'reconciliation']) delete state[field];
  } else {
    requireMatch(market.yesShares + market.noShares, 0n, 'expired cycle shares');
    delete state.journal['setup:market'];
    state.setup = { ...state.setup, cutoffMinutes };
  }
  state.previousCycles = [...(state.previousCycles ?? []), archive];
  delete state.deployment;
  delete state.record;
  state.reviewedRecord = { ...state.reviewedRecord, cycleId };
  await saveState(state);
  log(`Archived cycle ${state.previousCycles.at(-1).record.cycleId}. Run setup to create cycle ${cycleId} with a ${cutoffMinutes}-minute cutoff.`);
}

async function cmdTransferCheck() {
  const ctx = await context();
  const { connection, state } = ctx;
  if (state.transferCheck) return state.transferCheck;
  const { deployment } = state;
  const [a, b] = await Promise.all(['a', 'b'].map(role => signer(ctx, role)));
  const { mint, tokenAccounts: { a: aToken, b: bToken } } = deployment;
  const tokenA = new PublicKey(aToken);
  const tokenB = new PublicKey(bToken);
  const balance = async token => (await getAccount(connection, token, 'finalized')).amount;
  const checked = async (id, payer, from, to, start) => {
    const before = async () => requireMatch(await balance(from), start, `${id} source balance before transfer`);
    if (!state.journal[id]?.length) await before();
    const signature = await step(ctx, id, async () => transaction(payer,
      createTransferCheckedInstruction(from, new PublicKey(mint), to, payer.publicKey, UNIT, 6)), { recoverExpiry: before });
    return assertTransfer(connection, { signature, mint, from: from.toBase58(), to: to.toBase58(), amount: UNIT });
  };
  const forward = await checked('transfer:forward', a, tokenA, tokenB, WALLET_FUNDING);
  const back = await checked('transfer:return', b, tokenB, tokenA, WALLET_FUNDING + UNIT);
  requireMatch(await balance(tokenA), WALLET_FUNDING, 'restored wallet A balance');
  requireMatch(await balance(tokenB), WALLET_FUNDING, 'restored wallet B balance');
  state.transferCheck = { forward, back, restored: WALLET_FUNDING.toString() };
  await saveState(state);
  return state.transferCheck;
}

function operation(state, id, values) {
  const existing = state.operations.find(row => row.id === id);
  if (existing) return existing;
  const entry = { id, ...values };
  state.operations.push(entry);
  return entry;
}

function operationId(kind, id) {
  if (id) return id;
  const label = flag('operation-id', 'default');
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(label ?? '')) throw new Error('Invalid operation ID');
  return `manual:${kind}:${label}`;
}

async function cmdBuy({ wallet = flag('wallet'), side = flag('side'), shares = flag('shares', '100'), id,
  errorCode = null } = {}) {
  const ctx = await context();
  const { connection, program, state, p } = ctx;
  if (!['a', 'b'].includes(wallet)) throw new Error('Choose buyer a or b');
  const [buyer, quoteAuthority] = await Promise.all([signer(ctx, wallet), signer(ctx, 'quote')]);
  const { deployment } = state;
  const opId = operationId(`buy:${wallet}:${side}:${shares}`, id);
  let op = state.operations.find(row => row.id === opId);
  let quote;
  const freshQuote = async () => {
    const fixture = await readJson(FIXTURE_PATH);
    if (deployment.fixtureDigest) requireMatch(sha256Hex(fixture), deployment.fixtureDigest, 'pinned replay fixture');
    const book = await loadQuoteBook({ record: state.record, side, fixture });
    quote = createQuote({ record: state.record, buyer: buyer.publicKey.toBase58(), side, shares: BigInt(shares) * UNIT, book });
    await writeJson(join(STATE_DIR, 'evidence', `quote-${quote.quoteId}.json`), quote);
    op = operation(state, opId, { kind: 'buy', wallet: quote.buyer, role: wallet, side, expectFailure: errorCode != null });
    Object.assign(op, { quoteId: quote.quoteId, shares: quote.shares, total: quote.total });
    await saveState(state);
  };
  if (op) quote = await readJson(join(STATE_DIR, 'evidence', `quote-${op.quoteId}.json`));
  else await freshQuote();
  const recover = async () => {
    if (await connection.getAccountInfo(p.receipt(quote.quoteId), 'finalized')) {
      throw new Error(`Quote receipt ${quote.quoteId} exists without its finalized signature`);
    }
    if (Date.now() / 1000 >= quote.expiresAt) await freshQuote();
  };
  requireMatch(quote.wormChildId, state.record.wormChildId, 'reviewed quote child');
  requireMatch(quote.recordDigest, deployment.recordDigest, 'reviewed quote record digest');
  requireMatch(quote.buyer, buyer.publicKey, 'quote buyer');
  requireMatch(quote.shares, BigInt(shares) * UNIT, 'quote shares');
  requireMatch(quote.side, side, 'quote side');
  const signature = await step(ctx, opId, async latest => {
    if (Date.now() / 1000 >= quote.expiresAt) await recover();
    const args = buyArgs(quote);
    const { tx } = buildBuyTransaction({ programId: program, quote, args, buyer: buyer.publicKey, quoteAuthority,
      market: new PublicKey(deployment.market), mint: new PublicKey(deployment.mint),
      buyerToken: new PublicKey(deployment.tokenAccounts[wallet]), recentBlockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight });
    verifyBuyTransaction({ tx, programId: program, expectedData: encodeBuyArgs(args), buyer: buyer.publicKey,
      quoteAuthority: quoteAuthority.publicKey });
    return { tx, signers: [buyer] };
  }, { errorCode, recoverExpiry: recover });
  op.signature = signature;
  op.status = errorCode == null ? 'finalized' : 'rejected';
  await saveState(state);
  log(`Buy ${op.status}: ${EXPLORER(signature)}`);
  return op;
}

async function marketPause(paused, id) {
  const ctx = await context();
  const { ix, state } = ctx;
  const admin = await signer(ctx, 'admin');
  const action = paused ? 'pause' : 'unpause';
  const kind = `${action}_${solDemo ? 'market' : 'buys'}`;
  const op = operation(state, operationId(kind, id), { kind, wallet: admin.publicKey.toBase58() });
  op.signature = await step(ctx, op.id, async () => transaction(admin, solDemo
    ? ix.setMarketPaused({ admin: admin.publicKey, market: new PublicKey(state.deployment.market), paused })
    : ix.setBuysPaused({ admin: admin.publicKey, paused })), { recoverExpiry: async () => {
    const { connection } = ctx;
    const { deployment, record } = state;
    const market = await assertMarket(connection, { ...ctx, deployment, record, recordDigest: marketRecordDigest(record) });
    if (market.status === 2) throw new Error('Cannot retry a pause for a finalized market');
    const onchainPaused = solDemo ? market.status === 1 : (await assertConfig(connection, { ...ctx, deployment })).buysPaused;
    if (onchainPaused === paused) throw new Error('Pause state already changed without its finalized signature');
  } });
  await saveState(state);
  return op;
}

async function waitForCutoff(connection, cutoffSeconds) {
  for (;;) {
    const time = await connection.getBlockTime(await connection.getSlot('finalized'));
    if (time != null && time >= cutoffSeconds) return;
    log(`Waiting for the trading cutoff (${Math.max(0, cutoffSeconds - (time ?? cutoffSeconds))}s)…`);
    await sleep(5000);
  }
}

async function browserContext(ctx) {
  if (!solDemo) throw new Error('Browser evidence import is available for the SOL $50 scenario');
  const { deployment, record } = ctx.state;
  const fixture = await readJson(FIXTURE_PATH);
  requireMatch(sha256Hex(fixture), deployment.fixtureDigest, 'browser replay fixture digest');
  return { ...ctx, deployment, record, fixture };
}

async function cmdImportBrowser(kind) {
  const role = flag('wallet');
  const signature = flag('signature');
  if (!['a', 'b'].includes(role) || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature ?? '')) {
    throw new Error(`import-${kind} requires --wallet a|b and --signature <finalized transaction signature>`);
  }
  const ctx = await browserContext(await context());
  const { state } = ctx;
  const id = `browser:${kind}:${role}`;
  if (state.run || state.operations.some(row => ['buy', 'claim'].includes(row.kind) && row.source !== 'browser')) {
    throw new Error('This directory already has CLI buy or claim activity');
  }
  const previous = state.operations.find(row => row.kind === kind && row.role === role && !row.expectFailure);
  if (previous && (previous.id !== id || previous.signature !== signature)) {
    throw new Error(`Wallet ${role} already has distinct ${kind} evidence in the journal`);
  }
  if (state.operations.some(row => row.id !== id && row.signature === signature)) {
    throw new Error('This signature is already assigned to another operation');
  }
  if (kind === 'claim') {
    await verifiedBuys(ctx);
    const settlement = state.operations.find(row => row.id === 'settlement:finalize');
    if (!settlement?.signature) throw new Error('Run finalize and confirm settlement before importing a browser claim');
    await assertInstruction(ctx.connection, { program: ctx.program, mint: ctx.deployment.mint,
      signature: settlement.signature, name: 'finalize' });
  }
  const verify = kind === 'buy' ? verifyBrowserBuy : verifyBrowserClaim;
  const result = await verify({ ...ctx, role, signature });
  if (!previous) {
    state.operations.push({ id, ...result });
    await saveState(state);
  }
  log(`Verified browser ${kind} for wallet ${role}: ${EXPLORER(signature)}`);
  return result;
}

async function verifiedBuys(ctx) {
  const { connection, program, p, state } = ctx;
  const { deployment } = state;
  const receipts = {};
  for (const [role, side] of [['a', 'yes'], ['b', 'no']]) {
    const op = state.operations.find(row => row.kind === 'buy' && !row.expectFailure
      && row.role === role && row.side === side && row.shares === (100n * UNIT).toString());
    if (!op?.signature) throw new Error(`Settlement needs finalized wallet ${role} ${side.toUpperCase()} buy`);
    if (op.source === 'browser') {
      const confirmed = await verifyBrowserBuy({ ...await browserContext(ctx), role, signature: op.signature });
      requireMatch(confirmed.quoteId, op.quoteId, 'imported browser quote ID');
      receipts[role] = confirmed.receipt;
    } else {
      await assertInstruction(connection, { program, mint: deployment.mint, signature: op.signature, name: 'buy' });
      const quote = await readJson(join(STATE_DIR, 'evidence', `quote-${op.quoteId}.json`));
      receipts[role] = await assertReceipt(connection, { p, program, deployment, op, quote });
    }
    if (solDemo) {
      const address = p.position(new PublicKey(deployment.market), new PublicKey(deployment.wallets[role]));
      const account = await connection.getAccountInfo(address, 'finalized');
      if (!account?.owner.equals(program)) throw new Error(`Missing exact wallet ${role} position`);
      const position = decode.Position(account.data);
      requireMatch(position.yesShares, side === 'yes' ? 100n * UNIT : 0n, `wallet ${role} YES position`);
      requireMatch(position.noShares, side === 'no' ? 100n * UNIT : 0n, `wallet ${role} NO position`);
      requireMatch(position.totalPaid, receipts[role].total, `wallet ${role} quote cost`);
    }
  }
  return receipts;
}

async function cmdFinalize({ id = 'settlement:finalize', errorCode = null } = {}) {
  const ctx = await context();
  const { connection, ix, state } = ctx;
  await verifiedBuys(ctx);
  const resolver = await signer(ctx, 'resolver');
  const cutoff = Math.floor(Date.parse(state.record.tradingCutoff) / 1000);
  if (errorCode == null) await waitForCutoff(connection, cutoff);
  const { payoutYes, payoutNo } = payoutForSides({ record: state.record, payouts: state.record.review.payouts });
  const evidenceDigest = state.record.review.evidenceDigest;
  const op = operation(state, id, { kind: 'finalize', wallet: resolver.publicKey.toBase58(), expectFailure: errorCode != null,
    payoutYes: payoutYes.toString(), payoutNo: payoutNo.toString(), evidenceDigest });
  op.signature = await step(ctx, op.id, async () => transaction(resolver, ix.finalize({
    resolutionAuthority: resolver.publicKey, market: new PublicKey(state.deployment.market),
    payoutYes, payoutNo, evidenceDigest,
  })), { errorCode, differentFrom: finalizedBlockhash(state.journal, 'settlement:early'),
    recoverExpiry: async () => {
      const market = await assertMarket(connection, { ...ctx, deployment: state.deployment, record: state.record,
        recordDigest: marketRecordDigest(state.record) });
      if (market.status === 2) throw new Error('Market is already settled without its finalized signature');
    },
  });
  await saveState(state);
  return op;
}

async function cmdClaim({ wallet = flag('wallet'), id, errorCode = null } = {}) {
  const ctx = await context();
  const { connection, ix, state, p } = ctx;
  if (!['a', 'b'].includes(wallet)) throw new Error('Choose claimant a or b');
  const owner = await signer(ctx, wallet);
  const { deployment } = state;
  const market = new PublicKey(deployment.market);
  const op = operation(state, id ?? `claim:${wallet}`, { kind: 'claim', wallet: owner.publicKey.toBase58(), role: wallet,
    expectFailure: errorCode != null });
  op.signature = await step(ctx, op.id, async () => transaction(owner, ix.claim({
    owner: owner.publicKey, market, mint: new PublicKey(deployment.mint), ownerToken: new PublicKey(deployment.tokenAccounts[wallet]),
  })), { errorCode, differentFrom: errorCode == null ? undefined : finalizedBlockhash(state.journal, `claim:${wallet}`),
    recoverExpiry: async () => {
      const position = await connection.getAccountInfo(p.position(market, owner.publicKey), 'finalized');
      if (errorCode == null && position && decode.Position(position.data).claimed) {
        throw new Error(`Wallet ${wallet} already claimed without its finalized signature`);
      }
    },
  });
  op.status = errorCode == null ? 'finalized' : 'rejected';
  await saveState(state);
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

async function cmdBrowserProof() {
  const ctx = await browserContext(await context());
  const { connection, program, state, deployment, record } = ctx;
  const { mint } = deployment;
  const cutoff = Math.floor(Date.parse(record.tradingCutoff) / 1000);
  const receipts = await verifiedBuys(ctx);
  const settlement = state.operations.find(row => row.id === 'settlement:finalize');
  if (!settlement?.signature) throw new Error('Missing finalized operator settlement');
  const settled = await assertInstruction(connection, { program, mint, signature: settlement.signature, name: 'finalize' });
  const settlementTx = await finalizedTransaction(connection, settlement.signature);
  if (!Number.isFinite(settlementTx.blockTime) || settlementTx.blockTime < cutoff) throw new Error('Settlement did not follow cutoff');

  const claims = {};
  for (const role of ['a', 'b']) {
    const buy = state.operations.find(row => row.id === `browser:buy:${role}`);
    const claim = state.operations.find(row => row.id === `browser:claim:${role}`);
    if (!buy?.signature || !claim?.signature) throw new Error(`Missing verified browser buy or claim for wallet ${role}`);
    const verified = await verifyBrowserClaim({ ...ctx, role, signature: claim.signature });
    claims[role] = { ...verified, explorer: EXPLORER(claim.signature) };
  }
  const reconciliation = await cmdReconcile();
  if (!reconciliation.ok) throw new Error(reconciliation.problems.join('\n'));
  const balances = await snapshot(connection, state);
  requireMatch(balances.liability, 0n, 'browser rehearsal final liability');
  for (const role of ['a', 'b']) {
    requireMatch(balances.wallets[role].mxnp, WALLET_FUNDING - BigInt(receipts[role].total) + BigInt(claims[role].payout),
      `browser rehearsal final wallet ${role} balance`);
  }
  requireMatch(balances.vault, BigInt(deployment.startingVault ?? VAULT_FUNDING) + BigInt(reconciliation.ledger.vaultDelta),
    'browser rehearsal final vault');
  const setup = {};
  for (const [name, signature] of Object.entries(deployment.setupSignatures)) {
    const tx = await finalizedTransaction(connection, signature);
    requireMatch(tx.meta.err, null, `setup phase ${name} result`);
    setup[name] = { signature, slot: tx.slot, explorer: EXPLORER(signature) };
  }
  const publicDeployment = { ...deployment };
  delete publicDeployment.rpc;
  const proof = { kind: 'pronos.worm-solana.browser-rehearsal-proof.v1', pass: true,
    commit: execSync('git rev-parse HEAD', { cwd: HERE }).toString().trim(),
    recordedAt: new Date().toISOString(), deployment: publicDeployment, setup,
    record, receipts, settlement: { ...settled, explorer: EXPLORER(settlement.signature) }, claims, balances,
    operations: state.operations.map(op => ({ ...op, explorer: EXPLORER(op.signature) })), reconciliation };
  const path = flag('proof-file') ?? join(REHEARSAL, 'runs', `browser-sol50-${proof.recordedAt.replace(/[:.]/g, '-')}.json`);
  await writeJson(path, proof);
  log(`PASS: public Devnet browser proof written to ${path}`);
}

async function cmdRun() {
  const commit = execSync('git rev-parse HEAD', { cwd: HERE }).toString().trim();
  const dirtyWorkingTree = execSync('git status --porcelain', { cwd: HERE }).toString().trim() !== '';
  const previous = await loadState();
  if ((previous.deployment ?? previous.setup)?.browserBuyers) {
    throw new Error('This cycle uses browser buyers. Use the hosted flow and browser-proof.');
  }
  if (previous.operations.some(row => row.source === 'browser')) {
    throw new Error('This is a browser rehearsal. Finish with finalize and browser-proof instead.');
  }
  if (!previous.deployment) await cmdSetup();
  const transferCheck = await cmdTransferCheck();

  const initial = await context();
  if (!initial.state.run) {
    if (initial.state.operations.length) throw new Error('Run needs a rehearsal without manual market operations');
    initial.state.run = { before: await snapshot(initial.connection, initial.state),
      oddsBefore: await referenceOdds(initial.state) };
    await saveState(initial.state);
  }

  await cmdBuy({ wallet: 'a', side: 'yes', id: 'buy:a' });
  await cmdBuy({ wallet: 'b', side: 'no', id: 'buy:b' });
  let ctx = await context();
  const receipts = await verifiedBuys(ctx);
  const { connection, program } = ctx;
  const { mint } = ctx.state.deployment;
  const early = await cmdFinalize({ id: 'settlement:early', errorCode: ERRORS.TradingOpen });
  const earlyProof = await assertInstruction(connection, { program, mint, signature: early.signature,
    name: 'finalize', errorCode: ERRORS.TradingOpen });
  const pause = await marketPause(true, 'market:pause');
  await assertInstruction(connection, { program, mint, signature: pause.signature,
    name: solDemo ? 'set_market_paused' : 'set_buys_paused' });
  const pausedError = solDemo ? ERRORS.MarketNotOpen : ERRORS.BuysPaused;
  const paused = await cmdBuy({ wallet: 'a', side: 'yes', id: 'buy:paused', errorCode: pausedError });
  const pauseProof = await assertInstruction(connection, { program, mint, signature: paused.signature,
    name: 'buy', errorCode: pausedError });
  const settlement = await cmdFinalize();
  await assertInstruction(connection, { program, mint, signature: settlement.signature, name: 'finalize' });
  const claimA = await cmdClaim({ wallet: 'a' });
  const claimB = await cmdClaim({ wallet: 'b' });
  for (const claim of [claimA, claimB]) {
    await assertInstruction(connection, { program, mint, signature: claim.signature, name: 'claim' });
  }
  const payout = payoutForSides({ record: ctx.state.record, payouts: ctx.state.record.review.payouts });
  const winner = payout.payoutYes === UNIT ? 'a' : 'b';
  const repeat = await cmdClaim({ wallet: winner, id: 'claim:duplicate', errorCode: ERRORS.AlreadyClaimed });
  const duplicateProof = await assertInstruction(connection, { program, mint, signature: repeat.signature,
    name: 'claim', errorCode: ERRORS.AlreadyClaimed });
  const reconciliation = await cmdReconcile();

  ctx = await context();
  const { state } = ctx;
  const { deployment, record } = state;
  const { before, oddsBefore } = state.run;
  const after = await snapshot(connection, state);
  const oddsAfter = await referenceOdds(state);
  const finalized = await assertMarket(connection, { ...ctx, deployment, record,
    recordDigest: marketRecordDigest(record) });
  requireMatch(finalized.status, 2, 'final market status');
  requireMatch(finalized.payoutYes, payout.payoutYes, 'final YES payout');
  requireMatch(finalized.payoutNo, payout.payoutNo, 'final NO payout');
  requireMatch(finalized.evidenceDigest, record.review.evidenceDigest, 'settlement evidence digest');
  requireMatch(oddsAfter.fixtureDigest, oddsBefore.fixtureDigest, 'replay fixture digest');
  requireMatch(before.vault, VAULT_FUNDING, 'starting vault');
  requireMatch(before.liability, 0n, 'starting liability');
  requireMatch(after.liability, 0n, 'remaining liability');
  requireMatch(finalized.reserved, 0n, 'remaining market reserve');
  if (!reconciliation.ok) throw new Error(reconciliation.problems.join('\n'));
  if (!transferCheck.forward?.signature || !transferCheck.back?.signature) throw new Error('Missing both transfer signatures');
  requireMatch(transferCheck.restored, WALLET_FUNDING, 'restored test balances');
  const expectedA = WALLET_FUNDING - BigInt(receipts.a.total) + payout.payoutYes * 100n;
  const expectedB = WALLET_FUNDING - BigInt(receipts.b.total) + payout.payoutNo * 100n;
  const expectedVault = VAULT_FUNDING + BigInt(receipts.a.total) + BigInt(receipts.b.total)
    - (payout.payoutYes + payout.payoutNo) * 100n;
  for (const [role, expected, sidePayout] of [['a', expectedA, payout.payoutYes], ['b', expectedB, payout.payoutNo]]) {
    requireMatch(before.wallets[role].mxnp, WALLET_FUNDING, `wallet ${role} starting balance`);
    requireMatch(after.wallets[role].mxnp, expected, `wallet ${role} final balance`);
    requireMatch(reconciliation.ledger.positions[deployment.wallets[role]]?.payout, sidePayout * 100n,
      `wallet ${role} finalized claim`);
  }
  requireMatch(after.vault, expectedVault, 'final vault balance');
  requireMatch(reconciliation.ledger.vaultDelta, expectedVault - VAULT_FUNDING, 'reconciled vault delta');
  if (solDemo) {
    requireMatch(receipts.a.total, 77_700_000n, 'SOL $50 YES quote');
    requireMatch(receipts.b.total, 28_350_000n, 'SOL $50 NO quote');
    requireMatch(record.review.synthetic, true, 'SOL $50 simulation label');
  }

  const setupTransactions = {};
  for (const [name, signature] of Object.entries(deployment.setupSignatures)) {
    const tx = await finalizedTransaction(connection, signature);
    requireMatch(tx.meta.err, null, `setup phase ${name} result`);
    setupTransactions[name] = { signature, slot: tx.slot, explorer: EXPLORER(signature) };
  }

  const proofDeployment = { ...deployment };
  delete proofDeployment.rpc;
  const proof = { kind: 'pronos.worm-solana.rehearsal-proof.v1', pass: true, commit, dirtyWorkingTree,
    recordedAt: new Date().toISOString(), deployment: proofDeployment, setupTransactions, record,
    recordDigest: marketRecordDigest(record), fixture: await readJson(FIXTURE_PATH), transferCheck,
    referenceOdds: { before: oddsBefore, after: oddsAfter }, balances: { before, after },
    receipts, rejections: { earlyFinalize: earlyProof, pausedBuy: pauseProof, duplicateClaim: duplicateProof },
    operations: state.operations.map(op => ({ ...op, explorer: EXPLORER(op.signature) })), reconciliation,
    summary: { a: `YES 100 for ${formatMicro(BigInt(receipts.a.total))}; claimed ${formatMicro(payout.payoutYes * 100n)}`,
      b: `NO 100 for ${formatMicro(BigInt(receipts.b.total))}; claimed ${formatMicro(payout.payoutNo * 100n)}`,
      repeatClaim: 'rejected' } };
  const path = flag('proof-file') ?? join(REHEARSAL, 'runs', `${record.deployment}-${proof.recordedAt.replace(/[:.]/g, '-')}.json`);
  await writeJson(path, proof);
  log(`PASS: public Devnet proof written to ${path}`);
}

const COMMANDS = {
  keys: cmdKeys, review: cmdReview, setup: cmdSetup, 'new-cycle': cmdNewCycle, 'transfer-check': cmdTransferCheck, buy: () => cmdBuy(),
  pause: () => marketPause(true), unpause: () => marketPause(false),
  'import-buy': () => cmdImportBrowser('buy'), 'import-claim': () => cmdImportBrowser('claim'),
  finalize: () => cmdFinalize(), claim: () => cmdClaim(), reconcile: cmdReconcile, 'browser-proof': cmdBrowserProof, run: cmdRun,
};

if (!Object.hasOwn(COMMANDS, command)) {
  log(`usage: rehearsal.mjs <${Object.keys(COMMANDS).join('|')}>`);
  process.exitCode = 1;
} else {
  await withRehearsalLock(join(STATE_DIR, 'rehearsal.lock'), COMMANDS[command]).catch(error => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}

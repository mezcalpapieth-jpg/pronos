import { PublicKey } from '@solana/web3.js';
import { getMint, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import {
  UNIT, feeFor, marketKey, marketRecordDigest, sha256Hex, validateMarketRecord,
} from '../../../frontend/api/_lib/worm-solana-quote.js';
import { decode, decodeEvents, INSTRUCTION_NAMES, instructions, pdas } from './program.js';

export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAX_PAGES = 20;
const PAGE_SIZE = 100;
const BLOCK = 'finalized';
const DIGEST = /^[0-9a-f]{64}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
function address(value) {
  requireValue(typeof value === 'string' && new PublicKey(value).toBase58() === value, 'Invalid public key');
  return value;
}
function amount(value) {
  requireValue(typeof value === 'string' && /^(?:0|[1-9]\d{0,19})$/.test(value), 'Invalid base-unit amount');
  const units = BigInt(value);
  requireValue(units < 2n ** 64n, 'Base-unit amount exceeds u64');
  return units;
}
function seconds(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  requireValue(Number.isSafeInteger(ms) && ms > 0 && ms % 1000 === 0, 'Invalid UTC timestamp');
  return ms / 1000;
}
function digest(value) {
  requireValue(typeof value === 'string' && DIGEST.test(value) && /[1-9a-f]/.test(value), 'Invalid evidence digest');
  return value;
}
function slotValid(value) {
  return Number.isSafeInteger(value) && value > 0;
}
const unique = rows => new Set(rows).size === rows.length;

export function readPilotSeason(input) {
  requireValue(input?.kind === 'pronos.worm-solana.pilot-season.v1'
    && input.cluster === 'devnet' && input.policy === 'pilot-pnl-all-in-v1', 'Unsupported pilot season');
  const { cycleId, deployment, program, mint, admin, quoteAuthority, resolutionAuthority, opens, cutoff,
    roster, markets, minParents, minAllInMicro, maxMarkAgeSeconds } = input;
  const keys = [program, mint, admin, quoteAuthority, resolutionAuthority].map(address);
  requireValue(unique(keys), 'Distinct program, mint and pilot authorities required');
  requireValue(opens && cutoff && slotValid(opens.slot) && slotValid(cutoff.slot) && opens.slot < cutoff.slot,
    'Invalid finalized slot window');
  [opens.blockhash, cutoff.blockhash].forEach(address);
  const openedAt = seconds(opens.at);
  const cutoffAt = seconds(cutoff.at);
  requireValue(openedAt < cutoffAt, 'Invalid season time window');
  requireValue(Array.isArray(markets) && markets.length >= 1 && markets.length <= 50, 'Invalid pilot market registry');
  const programId = new PublicKey(program);
  const pda = pdas(programId);
  const marketList = markets.map(raw => {
    const record = validateMarketRecord(raw);
    requireValue(record.mode === 'live' && record.deployment === deployment && record.cycleId === cycleId
      && typeof record.review.reviewer === 'string' && record.review.reviewer.trim()
      && seconds(record.review.reviewedAt) <= openedAt && record.review.synthetic !== true
      && seconds(record.tradingCutoff) > openedAt && seconds(record.tradingCutoff) <= cutoffAt,
    'Pilot requires an approved live market reviewed before the season');
    address(record.wormParentId);
    address(record.wormChildId);
    requireValue(typeof record.rules === 'string' && record.rules.trim()
      && record.polymarketOutcomes.every(label => typeof label === 'string' && label.trim())
      && unique(record.polymarketOutcomes), 'Missing reviewed rules or outcome mapping');
    const key = marketKey(record);
    return { record, digest: marketRecordDigest(record), key,
      address: pda.market(cycleId, key).toBase58() };
  });
  requireValue(unique(marketList.map(row => row.address))
    && unique(marketList.map(row => row.record.polymarketConditionId)), 'Duplicate pilot market');
  requireValue(Number.isSafeInteger(minParents) && minParents > 0
    && minParents <= new Set(marketList.map(row => row.record.wormParentId)).size
    && amount(minAllInMicro) > 0n && Number.isSafeInteger(maxMarkAgeSeconds) && maxMarkAgeSeconds > 0,
  'Invalid qualification or cutoff mark policy');
  requireValue(Array.isArray(roster) && roster.length > 0 && roster.length <= 500, 'Invalid reviewed roster');
  const entrants = roster.map(row => {
    const wallet = address(row.wallet);
    requireValue(typeof row.accountId === 'string' && row.accountId.trim()
      && seconds(row.enrolledAt) < cutoffAt && amount(row.openingMicro) > 0n,
    'Invalid reviewed enrollment');
    return { accountId: row.accountId, wallet, enrolledAt: row.enrolledAt, openingMicro: row.openingMicro,
      fundingEvidenceDigest: digest(row.fundingEvidenceDigest) };
  });
  requireValue(unique(entrants.map(row => row.wallet)) && unique(entrants.map(row => row.accountId))
    && entrants.every(row => !keys.includes(row.wallet)), 'Duplicate or reserved participant wallet');
  return { kind: input.kind, cluster: input.cluster, policy: input.policy, cycleId, deployment, program, mint, admin,
    quoteAuthority, resolutionAuthority, opens, cutoff, roster: entrants, markets: marketList,
    minParents, minAllInMicro, maxMarkAgeSeconds };
}

function checkTransfer(meta, messageKeys, season, vaultAddress, wallet, token, change) {
  const rows = new Map();
  for (const [phase, balances] of [['before', meta.preTokenBalances], ['after', meta.postTokenBalances]]) {
    requireValue(Array.isArray(balances), 'Missing finalized SPL balance evidence');
    const seen = new Set();
    for (const row of balances.filter(balance => balance.mint === season.mint)) {
      const account = messageKeys.get(row.accountIndex)?.toBase58();
      requireValue(account && !seen.has(account) && row.programId === TOKEN_PROGRAM_ID.toBase58()
        && row.uiTokenAmount?.decimals === 6, 'Ambiguous finalized SPL balance evidence');
      seen.add(account);
      const entry = rows.get(account) ?? {};
      entry[phase] = { owner: row.owner, units: amount(row.uiTokenAmount.amount) };
      rows.set(account, entry);
    }
  }
  for (const [tokenAddress, owner, delta] of [[token, wallet, change], [vaultAddress, pdas(new PublicKey(season.program)).config.toBase58(), -change]]) {
    const balance = rows.get(tokenAddress);
    requireValue(balance?.before?.owner === owner && balance?.after?.owner === owner
      && balance.after.units - balance.before.units === delta, 'Finalized SPL delta mismatch');
    rows.delete(tokenAddress);
  }
  requireValue([...rows.values()].every(row => row.before?.units === row.after?.units
    && row.before?.owner === row.after?.owner), 'Unexpected movement of pilot mint');
}

function exactInstruction(message, messageKeys, compiled, expected) {
  requireValue(expected.data.equals(Buffer.from(compiled.data))
    && compiled.accountKeyIndexes.length === expected.keys.length
    && expected.keys.every((key, idx) => {
      const index = compiled.accountKeyIndexes[idx];
      return messageKeys.get(index)?.equals(key.pubkey)
        && message.isAccountSigner(index) === key.isSigner
        && message.isAccountWritable(index) === (key.isWritable || index === 0);
    }), 'Unexpected market transaction accounts or data');
}
function eventData(meta, name, expected) {
  const events = decodeEvents(meta.logMessages);
  requireValue(events.length === 1 && events[0].name === name && events[0].data.equals(expected),
    'Unexpected finalized program event');
}

export function readPilotTransaction(season, market, fetched) {
  const { signature, slot, order, transaction, meta, blockTime } = fetched;
  requireValue(transaction?.signatures?.[0] === signature && meta?.err !== undefined, 'Incomplete transaction proof');
  if (meta.err !== null) return null;
  const { message } = transaction;
  const messageKeys = message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses });
  const forProgram = message.compiledInstructions.filter(i => messageKeys.get(i.programIdIndex)?.toBase58() === season.program);
  requireValue(Array.isArray(meta.logMessages), 'Missing finalized invocation logs');
  const invokes = meta.logMessages.filter(line => line.startsWith('Program ' + season.program + ' invoke ['));
  if (!forProgram.length && !invokes.length) return null;
  requireValue(forProgram.length === 1 && invokes.length === 1 && invokes[0].endsWith('[1]'),
    'Unexpected invocation of the pilot program');
  const compiled = forProgram[0];
  const data = Buffer.from(compiled.data);
  const kind = INSTRUCTION_NAMES[data.subarray(0, 8).toString('hex')];
  if (kind === 'create_market' || kind === 'set_market_paused') return null;
  requireValue(message.compiledInstructions.length === 1 && Number.isSafeInteger(blockTime)
    && blockTime >= seconds(season.opens.at) && blockTime <= seconds(season.cutoff.at), 'Unexpected transaction scope or time');
  const scope = { signature, slot, order, blockTime, market: market.address, kind };
  const program = new PublicKey(season.program);
  const ix = instructions(program);
  const vault = pdas(program).vault.toBase58();
  const marketAddress = new PublicKey(market.address);
  const mint = new PublicKey(season.mint);
  const keyAt = i => messageKeys.get(compiled.accountKeyIndexes[i]);
  if (kind === 'buy') {
    requireValue(data.length === 145, 'Unexpected buy data length');
    const args = { quoteId: digest(data.subarray(8, 40).toString('hex')), side: data[40],
      shares: data.readBigUInt64LE(41), notional: data.readBigUInt64LE(49), fee: data.readBigUInt64LE(57),
      total: data.readBigUInt64LE(65), expiresAt: data.readBigInt64LE(73),
      evidenceDigest: digest(data.subarray(81, 113).toString('hex')), recordDigest: data.subarray(113).toString('hex') };
    requireValue(args.recordDigest === market.digest && [0, 1].includes(args.side) && args.shares > 0n
      && args.notional > 0n && args.notional < args.shares && args.fee === feeFor(args.notional)
      && args.total === args.notional + args.fee, 'Buy does not match the reviewed market or fee');
    const wallet = keyAt(0);
    const token = keyAt(7);
    exactInstruction(message, messageKeys, compiled, ix.buy({ buyer: wallet,
      quoteAuthority: new PublicKey(season.quoteAuthority), market: marketAddress, mint, buyerToken: token, args }));
    checkTransfer(meta, messageKeys, season, vault, wallet.toBase58(), token.toBase58(), -args.total);
    eventData(meta, 'BuyFilled', Buffer.concat([data.subarray(8, 40), marketAddress.toBuffer(), wallet.toBuffer(),
      data.subarray(40, 73), data.subarray(81, 113)]));
    return { ...scope, wallet: wallet.toBase58(), quoteId: args.quoteId, evidenceDigest: args.evidenceDigest,
      side: args.side === 0 ? 'yes' : 'no', shares: args.shares.toString(), total: args.total.toString() };
  }
  if (kind === 'finalize') {
    requireValue(data.length === 56, 'Unexpected finalize data length');
    const payoutYes = data.readBigUInt64LE(8);
    const payoutNo = data.readBigUInt64LE(16);
    const evidenceDigest = digest(data.subarray(24).toString('hex'));
    requireValue([payoutYes, payoutNo].includes(UNIT) && payoutYes + payoutNo === UNIT, 'Unsupported resolution on hold');
    exactInstruction(message, messageKeys, compiled, ix.finalize({ resolutionAuthority: new PublicKey(season.resolutionAuthority),
      market: marketAddress, payoutYes, payoutNo, evidenceDigest }));
    eventData(meta, 'MarketFinalized', Buffer.concat([marketAddress.toBuffer(), data.subarray(8)]));
    return { ...scope, evidenceDigest, winner: payoutYes === UNIT ? 'yes' : 'no' };
  }
  requireValue(kind === 'claim', 'Unknown market instruction on hold');
  const wallet = keyAt(0);
  const token = keyAt(5);
  exactInstruction(message, messageKeys, compiled, ix.claim({ owner: wallet, market: marketAddress, mint, ownerToken: token }));
  const event = decodeEvents(meta.logMessages).find(row => row.name === 'Claimed');
  requireValue(event?.data.length === 72, 'Missing finalized claim event');
  const payout = event.data.readBigUInt64LE(64);
  eventData(meta, 'Claimed', Buffer.concat([marketAddress.toBuffer(), wallet.toBuffer(), event.data.subarray(64)]));
  checkTransfer(meta, messageKeys, season, vault, wallet.toBase58(), token.toBase58(), payout);
  return { ...scope, wallet: wallet.toBase58(), payout: payout.toString() };
}

export async function capturePilot(connection, rawSeason) {
  const season = readPilotSeason(rawSeason);
  requireValue(await connection.getGenesisHash() === DEVNET_GENESIS, 'Expected Solana Devnet');
  requireValue(await connection.getFirstAvailableBlock() <= season.opens.slot, 'RPC lacks season history');
  const programId = new PublicKey(season.program);
  const pda = pdas(programId);
  const mint = new PublicKey(season.mint);
  const accounts = await connection.getMultipleAccountsInfo([programId, pda.config, pda.vault,
    ...season.markets.map(row => new PublicKey(row.address))], BLOCK);
  const [executable, configAccount, vaultAccount, ...marketAccounts] = accounts;
  requireValue(executable?.executable && configAccount?.owner.equals(programId)
    && vaultAccount?.owner.equals(TOKEN_PROGRAM_ID), 'Missing finalized pilot program, config or vault');
  const config = decode.Config(configAccount.data);
  requireValue(config.mint.equals(mint) && config.vault.equals(pda.vault) && config.admin.toBase58() === season.admin
    && config.quoteAuthority.toBase58() === season.quoteAuthority
    && config.resolutionAuthority.toBase58() === season.resolutionAuthority
    && (await getMint(connection, mint, BLOCK, TOKEN_PROGRAM_ID)).decimals === 6, 'Unexpected finalized pilot configuration');
  const blocks = new Map();
  async function block(slot) {
    if (!blocks.has(slot)) blocks.set(slot, await connection.getBlockSignatures(slot, BLOCK));
    return blocks.get(slot);
  }
  for (const endpoint of [season.opens, season.cutoff]) {
    const result = await block(endpoint.slot);
    requireValue(result.blockhash === endpoint.blockhash && result.blockTime === seconds(endpoint.at), 'Cutoff anchor mismatch');
  }

  const coverage = [];
  const events = [];
  for (const [index, market] of season.markets.entries()) {
    const account = marketAccounts[index];
    requireValue(account?.owner.equals(programId), 'Missing finalized market');
    const state = decode.Market(account.data);
    requireValue(state.recordDigest === market.digest && state.cycleId === season.cycleId && state.marketKey === market.key,
      'Finalized market differs from the reviewed record');
    const seen = new Set();
    let before;
    let scannedSignatures = 0;
    let complete = false;
    for (let page = 0; page < MAX_PAGES && !complete; page += 1) {
      const rows = await connection.getSignaturesForAddress(new PublicKey(market.address),
        { before, limit: PAGE_SIZE, minContextSlot: season.cutoff.slot }, BLOCK);
      for (const row of rows) {
        requireValue(slotValid(row.slot) && typeof row.signature === 'string' && BASE58.test(row.signature)
          && !seen.has(row.signature), 'Invalid or repeated finalized history entry');
        seen.add(row.signature);
        if (row.slot < season.opens.slot || row.slot > season.cutoff.slot) continue;
        scannedSignatures += 1;
        const fetched = await connection.getTransaction(row.signature, { commitment: BLOCK, maxSupportedTransactionVersion: 0 });
        const finalizedBlock = await block(row.slot);
        const order = finalizedBlock.signatures.indexOf(row.signature);
        requireValue(fetched?.slot === row.slot && order >= 0 && fetched.blockTime === finalizedBlock.blockTime
          && Boolean(row.err) === Boolean(fetched.meta?.err), 'Missing finalized transaction or block evidence');
        const event = readPilotTransaction(season, market, { ...fetched, signature: row.signature, order });
        if (event) events.push(event);
      }
      before = rows.at(-1)?.signature;
      complete = rows.length < PAGE_SIZE || rows.at(-1).slot < season.opens.slot;
    }
    requireValue(complete, 'Season exceeds bounded capture window. Choose an archival backfill.');
    coverage.push({ market: market.address, throughSlot: season.cutoff.slot, scannedSignatures });
  }
  events.sort((a, b) => a.slot - b.slot || a.order - b.order);
  requireValue(unique(events.map(event => event.signature)), 'Repeated scored transaction');
  const capture = { kind: 'pronos.worm-solana.pilot-capture.v1', genesis: DEVNET_GENESIS,
    seasonDigest: sha256Hex(season), opens: season.opens, cutoff: season.cutoff, coverage, events };
  return { ...capture, captureDigest: sha256Hex(capture) };
}

function readReviewedMarks(season, marks, markets) {
  requireValue(Array.isArray(marks) && unique(marks.map(mark => mark.market)), 'Duplicate cutoff mark');
  const cutoff = seconds(season.cutoff.at);
  return new Map(marks.map(mark => {
    const observed = seconds(mark.observedAt);
    const price = amount(mark.yesMicro);
    requireValue(markets.has(mark.market) && price <= UNIT && observed <= cutoff
      && cutoff - observed <= season.maxMarkAgeSeconds && mark.source === 'worm-reviewed-cutoff'
      && typeof mark.reviewer === 'string' && mark.reviewer.trim(), 'Unreviewed or out-of-window cutoff mark');
    return [mark.market, { price, evidenceDigest: digest(mark.evidenceDigest) }];
  }));
}

export function scorePilot(rawSeason, archivedCapture, marks = [], reviews = []) {
  const season = readPilotSeason(rawSeason);
  const { captureDigest, ...capture } = archivedCapture;
  requireValue(capture.kind === 'pronos.worm-solana.pilot-capture.v1' && capture.genesis === DEVNET_GENESIS
    && captureDigest === sha256Hex(capture) && capture.seasonDigest === sha256Hex(season)
    && capture.coverage?.length === season.markets.length
    && season.markets.every(market => capture.coverage.some(row => row.market === market.address
      && row.throughSlot === season.cutoff.slot)), 'Unverified or incomplete pilot capture');
  const markets = new Map(season.markets.map(market => [market.address, { ...market, winner: null }]));
  const markByMarket = readReviewedMarks(season, marks, markets);
  requireValue(Array.isArray(reviews) && unique(reviews.map(review => review.market)), 'Duplicate resolution review');
  const reviewByMarket = new Map(reviews.map(review => [review.market, review]));
  const entrants = new Map(season.roster.map(row => [row.wallet, { ...row, positions: new Map(),
    parents: new Set(), cash: amount(row.openingMicro) }]));
  const signatures = new Set();
  const quotes = new Set();
  let previous;
  for (const event of capture.events) {
    const market = markets.get(event.market);
    requireValue(market && !signatures.has(event.signature) && slotValid(event.slot) && Number.isSafeInteger(event.order)
      && event.order >= 0 && event.slot >= season.opens.slot && event.slot <= season.cutoff.slot
      && Number.isSafeInteger(event.blockTime) && event.blockTime >= seconds(season.opens.at)
      && event.blockTime <= seconds(season.cutoff.at) && (!previous || event.slot > previous.slot
        || (event.slot === previous.slot && event.order > previous.order)), 'Events are outside finalized order or scope');
    signatures.add(event.signature);
    previous = event;
    if (event.kind === 'finalize') {
      const review = reviewByMarket.get(market.address);
      requireValue(!market.winner && ['yes', 'no'].includes(event.winner) && review?.status === 'approved'
        && review.conditionId === market.record.polymarketConditionId && review.evidenceDigest === event.evidenceDigest
        && review.winner === event.winner && typeof review.reviewer === 'string' && review.reviewer.trim()
        && review.evidence?.kind === 'pronos.worm-solana.live-resolution.v1' && review.evidence.market === market.address
        && review.evidence.conditionId === review.conditionId && review.evidence.recordDigest === market.digest
        && review.evidence.payoutYes === (event.winner === 'yes' ? UNIT.toString() : '0')
        && review.evidence.payoutNo === (event.winner === 'no' ? UNIT.toString() : '0')
        && sha256Hex(review.evidence) === review.evidenceDigest
        && Date.parse(review.evidence.observedAt) <= Date.parse(review.reviewedAt)
        && seconds(review.reviewedAt) <= event.blockTime, 'Resolution awaits matching reviewed evidence');
      market.winner = event.winner;
      continue;
    }
    const entrant = entrants.get(event.wallet);
    requireValue(entrant && event.blockTime >= seconds(entrant.enrolledAt), 'Buy or claim outside reviewed enrollment');
    if (!entrant.positions.has(event.market)) entrant.positions.set(event.market, { yes: 0n, no: 0n, claimed: false });
    const position = entrant.positions.get(event.market);
    if (event.kind === 'buy') {
      const total = amount(event.total);
      const shares = amount(event.shares);
      requireValue(!market.winner && !quotes.has(event.quoteId) && ['yes', 'no'].includes(event.side)
        && total > 0n && shares > 0n && entrant.cash >= total
        && event.blockTime < seconds(market.record.tradingCutoff), 'Illegal buy in finalized ledger');
      quotes.add(event.quoteId);
      entrant.cash -= total;
      position[event.side] += shares;
      if (total >= amount(season.minAllInMicro)) entrant.parents.add(market.record.wormParentId);
    } else {
      requireValue(event.kind === 'claim' && market.winner && !position.claimed
        && amount(event.payout) === position[market.winner] && position.yes + position.no > 0n,
      'Claim does not settle a reviewed position');
      entrant.cash += amount(event.payout);
      position.claimed = true;
    }
  }

  const stand = [...entrants.values()].map(entrant => {
    let receivable = 0n;
    for (const [key, position] of entrant.positions) {
      if (position.claimed) continue;
      const winner = markets.get(key).winner;
      if (winner) {
        receivable += position[winner];
        continue;
      }
      const mark = markByMarket.get(key);
      requireValue(mark, 'Missing reviewed cutoff mark for ' + key);
      receivable += (position.yes * mark.price + position.no * (UNIT - mark.price)) / UNIT;
    }
    const equity = entrant.cash + receivable;
    return { wallet: entrant.wallet, cash: entrant.cash.toString(), receivable: receivable.toString(),
      opening: entrant.openingMicro, equity: equity.toString(), pnl: (equity - amount(entrant.openingMicro)).toString(),
      eligible: entrant.parents.size >= season.minParents, qualifyingParents: entrant.parents.size };
  });
  stand.sort((a, b) => Number(b.eligible) - Number(a.eligible)
    || (BigInt(a.pnl) === BigInt(b.pnl) ? (a.wallet < b.wallet ? -1 : 1) : BigInt(a.pnl) > BigInt(b.pnl) ? -1 : 1));
  let rank = 0;
  const standings = { kind: 'pronos.worm-solana.pilot-standings.v1', policy: season.policy,
    seasonDigest: capture.seasonDigest, captureDigest, cutoff: season.cutoff,
    markDigest: sha256Hex([...marks].sort((a, b) => a.market < b.market ? -1 : 1)),
    resolutionReviewsDigest: sha256Hex([...reviews].sort((a, b) => a.market < b.market ? -1 : 1)),
    rows: stand.map(row => ({ ...row, rank: row.eligible ? ++rank : null })) };
  return { ...standings, standingsDigest: sha256Hex(standings) };
}

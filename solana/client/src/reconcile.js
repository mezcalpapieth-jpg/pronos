// Rebuilds positions and payouts from finalized, successful program
// transactions only, then compares the result with on-chain state.
import { PublicKey } from '@solana/web3.js';
import { decode, decodeEvents, INSTRUCTION_NAMES, pdas } from './program.js';

const sum = (rows, owner) => rows.filter(row => row.owner === owner).reduce((acc, row) => acc + BigInt(row.amount), 0n);

function tokenDeltas(meta, mint) {
  const rows = side => (meta[side] ?? []).filter(row => row.mint === mint)
    .map(row => ({ owner: row.owner, amount: row.uiTokenAmount.amount }));
  const pre = rows('preTokenBalances');
  const post = rows('postTokenBalances');
  const owners = new Set([...pre, ...post].map(row => row.owner));
  return Object.fromEntries([...owners].map(owner => [owner, (sum(post, owner) - sum(pre, owner)).toString()]));
}

function tokenMovement(meta, mint) {
  if (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances)) return null;
  const amounts = rows => new Map(rows.filter(row => row.mint === mint)
    .map(row => [row.accountIndex, row.uiTokenAmount.amount]));
  const before = amounts(meta.preTokenBalances);
  const after = amounts(meta.postTokenBalances);
  const accounts = new Set([...before.keys(), ...after.keys()]);
  return [...accounts].some(index => (before.get(index) ?? '0') !== (after.get(index) ?? '0'));
}

export async function fetchFinalizedOperation(connection, { programId, mint, signature }) {
  const tx = await connection.getTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
  if (!tx) return { signature, status: 'not_finalized' };
  const { slot, meta } = tx;
  if (meta?.err === undefined) return { signature, status: 'missing_meta', slot };
  const { message } = tx.transaction;
  const keys = message.staticAccountKeys;
  const ours = message.compiledInstructions.filter(ix => keys[ix.programIdIndex].equals(programId));
  if (ours.length !== 1) return { signature, status: 'unexpected_shape', slot };
  const data = Buffer.from(ours[0].data);
  const instruction = INSTRUCTION_NAMES[data.subarray(0, 8).toString('hex')] ?? 'unknown';
  const base = { signature, slot, blockTime: tx.blockTime, instruction, fee: meta.fee };
  const mintAddress = mint.toBase58();
  if (meta.err !== null) {
    return { ...base, status: 'failed', err: meta.err, tokenMovement: tokenMovement(meta, mintAddress) };
  }
  return { ...base, status: 'finalized', events: decodeEvents(meta.logMessages).map(event => event.name),
    tokenDeltas: tokenDeltas(meta, mintAddress) };
}

const instructionForKind = {
  pause_buys: 'set_buys_paused', unpause_buys: 'set_buys_paused',
  pause_market: 'set_market_paused', unpause_market: 'set_market_paused',
};

export async function reconcile(connection, { programId, mint, market, operations }) {
  const p = pdas(programId);
  const vaultOwner = p.config.toBase58();
  const ledger = { positions: {}, vaultDelta: 0n };
  const evidence = [];
  const problems = [];
  for (const op of operations) {
    if (!op.signature) {
      evidence.push({ ...op, status: 'missing_signature' });
      problems.push(`${op.kind}: missing signature`);
      continue;
    }
    const fetched = await fetchFinalizedOperation(connection, { programId, mint, signature: op.signature });
    evidence.push({ ...op, ...fetched });
    const expectedStatus = op.expectFailure ? 'failed' : 'finalized';
    const expectedInstruction = instructionForKind[op.kind] ?? op.kind;
    const label = `${op.kind} ${op.signature}`;
    if (fetched.status !== expectedStatus) {
      problems.push(`${label}: expected ${expectedStatus}, got ${fetched.status}`);
      continue;
    }
    if (fetched.instruction !== expectedInstruction) {
      problems.push(`${label}: expected instruction ${expectedInstruction}, got ${fetched.instruction}`);
      continue;
    }
    if (op.expectFailure) {
      if (fetched.tokenMovement) problems.push(`${label}: token balances changed despite failure`);
      continue;
    }
    ledger.vaultDelta += BigInt(fetched.tokenDeltas[vaultOwner] ?? '0');
    if (fetched.instruction !== 'buy' && fetched.instruction !== 'claim') continue;

    const wallet = op.wallet;
    const position = ledger.positions[wallet] ??= { yes: 0n, no: 0n, paid: 0n, payout: 0n, claimed: false };
    const delta = BigInt(fetched.tokenDeltas[wallet] ?? '0');
    if (fetched.instruction === 'buy') {
      if (-delta !== BigInt(op.total)) problems.push(`buy ${op.signature}: debit ${-delta} != quoted ${op.total}`);
      position[op.side] += BigInt(op.shares);
      position.paid += -delta;
    } else {
      if (position.claimed) problems.push(`claim ${op.signature}: second successful claim`);
      position.claimed = true;
      position.payout += delta;
    }
  }
  for (const [wallet, expected] of Object.entries(ledger.positions)) {
    const info = await connection.getAccountInfo(p.position(market, new PublicKey(wallet)), 'finalized');
    if (!info) { problems.push(`position ${wallet}: missing on chain`); continue; }
    const onchain = decode.Position(info.data);
    const pairs = [['yes', onchain.yesShares, expected.yes], ['no', onchain.noShares, expected.no],
      ['paid', onchain.totalPaid, expected.paid], ['claimed', onchain.claimed, expected.claimed],
      ['payout', onchain.payout, expected.payout]];
    for (const [field, a, b] of pairs) if (a !== b) problems.push(`position ${wallet}.${field}: chain ${a} != ledger ${b}`);
  }
  return { ok: problems.length === 0, problems, evidence,
    ledger: { vaultDelta: ledger.vaultDelta.toString(), positions: Object.fromEntries(Object.entries(ledger.positions)
      .map(([wallet, row]) => [wallet, Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)]))])) } };
}

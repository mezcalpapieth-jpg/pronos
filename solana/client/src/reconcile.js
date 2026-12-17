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

export async function fetchFinalizedOperation(connection, { programId, mint, signature }) {
  const tx = await connection.getTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
  if (!tx) return { signature, status: 'not_finalized' };
  if (tx.meta?.err) return { signature, status: 'failed', err: tx.meta.err, slot: tx.slot };
  const { message } = tx.transaction;
  const keys = message.staticAccountKeys;
  const ours = message.compiledInstructions.filter(ix => keys[ix.programIdIndex].equals(programId));
  if (ours.length !== 1) return { signature, status: 'unexpected_shape', slot: tx.slot };
  const data = Buffer.from(ours[0].data);
  const name = INSTRUCTION_NAMES[data.subarray(0, 8).toString('hex')] ?? 'unknown';
  return { signature, status: 'finalized', slot: tx.slot, blockTime: tx.blockTime, instruction: name,
    events: decodeEvents(tx.meta.logMessages).map(event => event.name),
    tokenDeltas: tokenDeltas(tx.meta, mint.toBase58()), fee: tx.meta.fee };
}

export async function reconcile(connection, { programId, mint, market, operations }) {
  const p = pdas(programId);
  const vaultOwner = p.config.toBase58();
  const ledger = { positions: {}, vaultDelta: 0n };
  const evidence = [];
  const problems = [];
  for (const op of operations.filter(entry => entry.signature)) {
    const fetched = await fetchFinalizedOperation(connection, { programId, mint, signature: op.signature });
    evidence.push({ ...op, ...fetched });
    if (fetched.status !== 'finalized') {
      if (!op.expectFailure) problems.push(`${op.kind} ${op.signature}: ${fetched.status}`);
      continue;
    }
    const wallet = op.wallet;
    const position = ledger.positions[wallet] ??= { yes: 0n, no: 0n, paid: 0n, payout: 0n, claimed: false };
    const delta = BigInt(fetched.tokenDeltas[wallet] ?? '0');
    ledger.vaultDelta += BigInt(fetched.tokenDeltas[vaultOwner] ?? '0');
    if (fetched.instruction === 'buy') {
      if (-delta !== BigInt(op.total)) problems.push(`buy ${op.signature}: debit ${-delta} != quoted ${op.total}`);
      position[op.side] += BigInt(op.shares);
      position.paid += -delta;
    } else if (fetched.instruction === 'claim') {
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

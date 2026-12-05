import { getAccount, getMint, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { decode, INSTRUCTION_NAMES } from './program.js';

export function requireMatch(actual, expected, label) {
  if (actual?.toString() !== expected?.toString()) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
  }
}

async function programAccount(connection, address, program, type) {
  const account = await connection.getAccountInfo(address, 'finalized');
  if (!account?.owner.equals(program)) throw new Error(`${type} is missing or belongs to the wrong program`);
  return decode[type](account.data);
}

export async function assertMint(connection, mintAddress, admin) {
  const mint = await getMint(connection, mintAddress, 'finalized', TOKEN_PROGRAM_ID);
  requireMatch(mint.decimals, 6, 'test mint decimals');
  requireMatch(mint.mintAuthority, admin, 'test mint authority');
  requireMatch(mint.freezeAuthority, null, 'test mint freeze authority');
  return mint;
}

export async function assertConfig(connection, { p, program, deployment }) {
  const config = await programAccount(connection, p.config, program, 'Config');
  requireMatch(deployment.config, p.config, 'config PDA');
  requireMatch(deployment.vault, p.vault, 'vault PDA');
  for (const [field, expected] of Object.entries({
    admin: deployment.authorities.admin, quoteAuthority: deployment.authorities.quote,
    resolutionAuthority: deployment.authorities.resolver, mint: deployment.mint, vault: p.vault,
  })) requireMatch(config[field], expected, `config ${field}`);
  const mintAddress = new PublicKey(deployment.mint);
  await assertMint(connection, mintAddress, deployment.authorities.admin);
  const vault = await getAccount(connection, p.vault, 'finalized', TOKEN_PROGRAM_ID);
  requireMatch(vault.mint, mintAddress, 'vault mint');
  requireMatch(vault.owner, p.config, 'vault token authority');
  return config;
}

export async function assertMarket(connection, { p, program, deployment, record, recordDigest }) {
  const address = p.market(record.cycleId, deployment.marketKey);
  requireMatch(deployment.market, address, 'market PDA');
  requireMatch(deployment.recordDigest, recordDigest, 'record digest in rehearsal state');
  const market = await programAccount(connection, address, program, 'Market');
  for (const [field, expected] of Object.entries({
    cycleId: record.cycleId, marketKey: deployment.marketKey, recordDigest,
    tradingCutoff: Math.floor(Date.parse(record.tradingCutoff) / 1000), feeBps: record.feeBps,
    feePolicyVersion: record.feePolicyVersion,
  })) requireMatch(market[field], expected, `market ${field}`);
  return market;
}

export async function assertWalletAccounts(connection, deployment) {
  const mint = new PublicKey(deployment.mint);
  for (const [role, address] of Object.entries(deployment.wallets)) {
    const owner = new PublicKey(address);
    const ata = getAssociatedTokenAddressSync(mint, owner);
    requireMatch(deployment.tokenAccounts[role], ata, `wallet ${role} token address`);
    const account = await getAccount(connection, ata, 'finalized', TOKEN_PROGRAM_ID);
    requireMatch(account.mint, mint, `wallet ${role} mint`);
    requireMatch(account.owner, owner, `wallet ${role} token owner`);
  }
}

export async function finalizedTransaction(connection, signature) {
  const tx = await connection.getTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
  if (!tx?.meta || !Object.hasOwn(tx.meta, 'err')) throw new Error(`Missing finalized transaction ${signature}`);
  return tx;
}

export async function assertInstruction(connection, { program, mint, signature, name, errorCode = null }) {
  const { meta, slot, transaction: { message } } = await finalizedTransaction(connection, signature);
  const [instruction, ...extra] = message.compiledInstructions;
  if (!instruction || extra.length || !message.staticAccountKeys[instruction.programIdIndex].equals(program)) {
    throw new Error(`${signature}: wrong program instruction`);
  }
  requireMatch(INSTRUCTION_NAMES[Buffer.from(instruction.data).subarray(0, 8).toString('hex')], name, 'instruction');
  if (errorCode == null) {
    requireMatch(meta.err, null, `${signature} execution error`);
  } else {
    requireMatch(meta.err?.InstructionError?.[0], 0, 'failing instruction index');
    requireMatch(meta.err?.InstructionError?.[1]?.Custom, errorCode, 'program error');
    const before = mintAmounts(meta.preTokenBalances, mint);
    const after = mintAmounts(meta.postTokenBalances, mint);
    for (const account of new Set([...before.keys(), ...after.keys()])) {
      requireMatch(after.get(account) ?? 0n, before.get(account) ?? 0n, `${signature} failed operation token movement`);
    }
  }
  return { signature, slot, errorCode };
}

function mintAmounts(rows, mint) {
  if (!Array.isArray(rows)) throw new Error('RPC omitted token balance evidence');
  return new Map(rows.filter(row => row.mint === mint).map(row => [row.accountIndex, BigInt(row.uiTokenAmount.amount)]));
}

export async function assertTransfer(connection, { signature, mint, from, to, amount }) {
  const { meta, slot, transaction: { message } } = await finalizedTransaction(connection, signature);
  requireMatch(meta.err, null, 'transfer execution error');
  const [instruction, ...extra] = message.compiledInstructions;
  if (extra.length || !instruction || !message.staticAccountKeys[instruction.programIdIndex].equals(TOKEN_PROGRAM_ID)
    || instruction.data[0] !== 12) throw new Error(`${signature}: expected SPL TransferChecked`);
  const before = mintAmounts(meta.preTokenBalances, mint);
  const after = mintAmounts(meta.postTokenBalances, mint);
  const delta = address => {
    const index = message.staticAccountKeys.findIndex(key => key.toBase58() === address);
    if (!before.has(index) || !after.has(index)) throw new Error(`${signature}: missing transfer balance for ${address}`);
    return after.get(index) - before.get(index);
  };
  requireMatch(delta(from), -amount, 'transfer sender debit');
  requireMatch(delta(to), amount, 'transfer recipient credit');
  return { signature, slot, deltas: { from: String(delta(from)), to: String(delta(to)) } };
}

export async function assertReceipt(connection, { p, program, deployment, op, quote }) {
  const receiptAddress = p.receipt(op.quoteId);
  const receipt = await programAccount(connection, receiptAddress, program, 'QuoteReceipt');
  for (const [field, expected] of Object.entries({
    quoteId: op.quoteId, market: deployment.market, buyer: op.wallet, side: quote.sideCode,
    shares: quote.shares, notional: quote.notional, fee: quote.fee, total: op.total,
    evidenceDigest: quote.evidenceDigest, recordDigest: deployment.recordDigest,
  })) requireMatch(receipt[field], expected, `quote receipt ${field}`);
  return { address: receiptAddress.toBase58(), quoteId: op.quoteId, total: op.total, evidenceDigest: receipt.evidenceDigest };
}

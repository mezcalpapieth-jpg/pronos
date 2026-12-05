import { getAccount, getMint, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { decode, INSTRUCTION_NAMES } from './program.js';
import { evidenceRecord, loadQuoteBook, payoutForSides, priceBuy, sha256Hex, UNIT } from '../../../frontend/api/_lib/worm-solana-quote.js';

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

function exactBrowserTransaction(tx, signature, expected, signers) {
  requireMatch(tx.meta.err, null, 'browser transaction result');
  const { transaction: { signatures, message } } = tx;
  requireMatch(signatures[0], signature, 'RPC transaction signature');
  requireMatch(signatures.length, signers.length, 'transaction signer count');
  requireMatch(message.header.numRequiredSignatures, signers.length, 'message signer count');
  signers.forEach((signer, index) => requireMatch(message.staticAccountKeys[index], signer, `signer at index ${index}`));
  const [compiled, ...extra] = message.compiledInstructions;
  if (!compiled || extra.length || !Buffer.from(compiled.data).equals(expected.data)) {
    throw new Error('Finalized browser transaction does not contain the exact expected instruction data');
  }
  requireMatch(message.staticAccountKeys[compiled.programIdIndex], expected.programId, 'transaction program');
  requireMatch(compiled.accountKeyIndexes.length, expected.keys.length, 'instruction account count');
  const expectedAccounts = new Set([expected.programId.toBase58(), ...expected.keys.map(key => key.pubkey.toBase58())]);
  requireMatch(message.staticAccountKeys.length, expectedAccounts.size, 'message account count');
  expected.keys.forEach(({ pubkey, isSigner, isWritable }, item) => {
    const index = compiled.accountKeyIndexes[item];
    requireMatch(message.staticAccountKeys[index], pubkey, `instruction account ${item}`);
    requireMatch(index < signers.length, isSigner, `signer privilege ${item}`);
    requireMatch(message.isAccountWritable(index), isWritable || index === 0, `write privilege ${item}`);
  });
}

function requireTokenDeltas(tx, mint, changes) {
  const { transaction: { message }, meta } = tx;
  const before = mintAmounts(meta.preTokenBalances, mint);
  const after = mintAmounts(meta.postTokenBalances, mint);
  for (const [address, delta] of changes) {
    const index = message.staticAccountKeys.findIndex(key => key.toBase58() === address);
    if (!before.has(index) || !after.has(index)) throw new Error(`RPC omitted token balances for ${address}`);
    requireMatch(after.get(index) - before.get(index), delta, `test token delta for ${address}`);
  }
}

export async function verifyBrowserBuy({ connection, program, ix, p, deployment, record, fixture, role, signature }) {
  const side = role === 'a' ? 'yes' : 'no';
  const sideCode = side === 'yes' ? 0 : 1;
  const shares = 100n * UNIT;
  const book = await loadQuoteBook({ record, side, fixture });
  const expected = priceBuy({ asks: book.asks, shares, feeBps: record.feeBps });
  const evidenceDigest = sha256Hex(evidenceRecord({ record, side, book }));
  const tx = await finalizedTransaction(connection, signature);
  const [instruction] = tx.transaction.message.compiledInstructions;
  const quoteId = Buffer.from(instruction?.data ?? []).subarray(8, 40).toString('hex');
  if (quoteId.length !== 64) throw new Error('Missing on-chain quote ID in the signed buy instruction');
  const receiptAddress = p.receipt(quoteId);
  const receipt = await programAccount(connection, receiptAddress, program, 'QuoteReceipt');
  const wallet = deployment.wallets[role];
  const buyerToken = deployment.tokenAccounts[role];
  for (const [field, value] of Object.entries({
    quoteId, market: deployment.market, buyer: wallet, side: sideCode, shares, notional: expected.notional,
    fee: expected.fee, total: expected.total, evidenceDigest, recordDigest: deployment.recordDigest,
  })) requireMatch(receipt[field], value, `imported buy receipt ${field}`);
  requireMatch(receipt.slot, tx.slot, 'receipt fill slot');
  const cutoff = BigInt(Math.floor(Date.parse(record.tradingCutoff) / 1000));
  if (receipt.filledAt >= receipt.expiresAt || receipt.expiresAt > cutoff) throw new Error('Receipt is outside its reviewed trading window');
  const quoteAuthority = deployment.authorities.quote;
  const expectedInstruction = ix.buy({ buyer: new PublicKey(wallet), quoteAuthority: new PublicKey(quoteAuthority),
    market: new PublicKey(deployment.market), mint: new PublicKey(deployment.mint), buyerToken: new PublicKey(buyerToken),
    args: { quoteId, side: sideCode, shares, notional: expected.notional, fee: expected.fee,
      total: expected.total, expiresAt: receipt.expiresAt, evidenceDigest, recordDigest: deployment.recordDigest } });
  exactBrowserTransaction(tx, signature, expectedInstruction, [wallet, quoteAuthority]);
  requireTokenDeltas(tx, deployment.mint, [[buyerToken, -expected.total], [deployment.vault, expected.total]]);
  return { kind: 'buy', source: 'browser', wallet, role, signature, slot: tx.slot, quoteId, side,
    shares: shares.toString(), total: expected.total.toString(), receipt: {
      address: receiptAddress.toBase58(), quoteId, total: expected.total.toString(), evidenceDigest,
    } };
}

export async function verifyBrowserClaim({ connection, program, ix, p, deployment, record, role, signature }) {
  const wallet = deployment.wallets[role];
  const mint = new PublicKey(deployment.mint);
  const market = new PublicKey(deployment.market);
  const owner = new PublicKey(wallet);
  const ownerToken = deployment.tokenAccounts[role];
  const payout = payoutForSides({ record, payouts: record.review.payouts });
  const onchain = await programAccount(connection, market, program, 'Market');
  requireMatch(onchain.status, 2, 'claim market finalization');
  requireMatch(onchain.evidenceDigest, record.review.evidenceDigest, 'claim market resolution evidence');
  requireMatch(onchain.payoutYes, payout.payoutYes, 'claim market YES payout');
  requireMatch(onchain.payoutNo, payout.payoutNo, 'claim market NO payout');
  const amount = (role === 'a' ? payout.payoutYes : payout.payoutNo) * 100n;
  const tx = await finalizedTransaction(connection, signature);
  exactBrowserTransaction(tx, signature, ix.claim({ owner, market, mint, ownerToken: new PublicKey(ownerToken) }), [wallet]);
  requireTokenDeltas(tx, deployment.mint, [[ownerToken, amount], [deployment.vault, -amount]]);
  const position = await programAccount(connection, p.position(market, owner), program, 'Position');
  requireMatch(position.claimed, true, 'claimed position flag');
  requireMatch(position.payout, amount, 'claimed position payout');
  return { kind: 'claim', source: 'browser', wallet, role, signature, slot: tx.slot, payout: amount.toString() };
}

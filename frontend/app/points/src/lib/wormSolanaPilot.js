import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { Buffer } from 'buffer';

const ENDPOINT = '/api/worm-solana-demo';
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const PROGRAM = new PublicKey('FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ');
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ASSOCIATED_TOKEN = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const BUY_DISCRIMINATOR = Buffer.from('66063d1201daebea', 'hex');
const CLAIM_DISCRIMINATOR = Buffer.from('3ec6d6c1d59f6cd2', 'hex');
const UNIT = 1_000_000n;
const MAX_U64 = (1n << 64n) - 1n;
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const OPEN_STATES = ['issued', 'pending'];
const STATES = [...OPEN_STATES, 'finalized', 'failed', 'expired'];
const SOL_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const HEX_32 = /^[a-f0-9]{64}$/;

function need(value, code = 'unverified_transaction') {
  if (!value) throw Object.assign(new Error(code), { code });
}

function key(value) {
  need(typeof value === 'string');
  const parsed = new PublicKey(value);
  need(parsed.toBase58() === value);
  return parsed;
}

function integer(value) {
  need(typeof value === 'string' && /^(?:0|[1-9][0-9]{0,19})$/.test(value));
  const result = BigInt(value);
  need(result <= MAX_U64);
  return result;
}

function seed(text) {
  return Buffer.from(text);
}

function pda(...seeds) {
  return PublicKey.findProgramAddressSync(seeds, PROGRAM)[0];
}

function wholeShares(value) {
  need(typeof value === 'string' && /^[1-9][0-9]{0,8}$/.test(value));
  return BigInt(value) * UNIT;
}

function wholeSeconds(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function enc64(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

function validBytes(value) {
  need(typeof value === 'string' && value.length <= 1644);
  const bytes = Buffer.from(value, 'base64');
  need(bytes.length > 0 && bytes.toString('base64') === value);
  return bytes;
}

export async function pilotRequest(input, { post = false, signal } = {}) {
  const url = post ? ENDPOINT : ENDPOINT + '?' + new URLSearchParams(input);
  const response = await fetch(url, {
    method: post ? 'POST' : 'GET',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers: post ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
    ...(post ? { body: JSON.stringify(input) } : {}),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.ok !== true || !body.data) {
    throw Object.assign(new Error('pilot_request_failed'), { status: response.status, code: body?.error });
  }
  return body.data;
}

// sha256("worm-child:<exact Worm child ID>"), the program's market seed.
export async function pilotMarketKey(marketId) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode('worm-child:' + marketId));
  return Buffer.from(digest).toString('hex');
}

export async function verifyPilotConfig(data, marketId) {
  need(data?.cluster === 'devnet' && data.genesisHash === GENESIS);
  need(data.programId === PROGRAM.toBase58() && data.tokenProgramId === TOKEN.toBase58());
  need(typeof marketId === 'string' && data.marketId === marketId && ['replay', 'live'].includes(data.mode ?? 'replay'));
  need(data.marketKey === await pilotMarketKey(marketId) && HEX_32.test(data.recordDigest));
  need(Number.isInteger(data.cycleId) && data.cycleId > 0 && data.cycleId <= 0xffffffff);
  need(data.feeBps === 500 && data.feePolicyVersion === 1 && wholeSeconds(data.cutoff));
  need(Array.isArray(data.ticketShares) && data.ticketShares.length > 0 && data.ticketShares.length <= 10);
  need(new Set(data.ticketShares).size === data.ticketShares.length);
  data.ticketShares.forEach(wholeShares);
  const cycle = Buffer.alloc(4);
  cycle.writeUInt32LE(data.cycleId);
  need(pda(seed('config')).toBase58() === data.config);
  need(pda(seed('vault')).toBase58() === data.vault);
  need(pda(seed('market'), cycle, Buffer.from(data.marketKey, 'hex')).toBase58() === data.market);
  key(data.mint);
  need(PublicKey.isOnCurve(key(data.quoteAuthority).toBytes()));
  if (data.wallet !== null) need(data.wallet !== data.quoteAuthority && PublicKey.isOnCurve(key(data.wallet).toBytes()));
  return data;
}

export function verifyPilotPosition(data, config, wallet) {
  need(data?.wallet === wallet && config.wallet === wallet);
  const owner = key(wallet);
  need(PublicKey.isOnCurve(owner.toBytes()));
  const [ata] = PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN.toBuffer(), key(config.mint).toBuffer()], ASSOCIATED_TOKEN);
  need(ata.toBase58() === data.tokenAccount);
  need(['open', 'paused', 'finalized'].includes(data.marketStatus));
  need([data.claimed, data.canClaim, data.buysPaused].every(value => typeof value === 'boolean'));
  const amounts = Object.fromEntries(['tokenBalance', 'yesShares', 'noShares', 'totalPaid', 'payout']
    .map(name => [name, integer(data[name])]));
  need(!data.canClaim || (!data.claimed && data.marketStatus === 'finalized' && amounts.yesShares + amounts.noShares > 0n));
  const claimablePayout = data.claimablePayout == null ? null : integer(data.claimablePayout);
  if (claimablePayout !== null) {
    need(claimablePayout <= amounts.yesShares + amounts.noShares && (data.canClaim || claimablePayout === 0n));
  }
  return { ...data, ...amounts, claimablePayout };
}

export function verifyPilotOperation(data, expected) {
  need(data && typeof data.id === 'string' && ID.test(data.id) && ['buy', 'claim'].includes(data.kind) && STATES.includes(data.state));
  if (expected) {
    need(data.id === expected.id && data.kind === expected.kind && data.message === expected.message && data.expiresAt === expected.expiresAt);
    if (expected.signature) need(data.signature === expected.signature);
  }
  if (data.state === 'pending' || data.state === 'finalized') need(typeof data.signature === 'string' && SOL_SIGNATURE.test(data.signature));
  else if (data.signature != null) need(typeof data.signature === 'string' && SOL_SIGNATURE.test(data.signature));
  need(wholeSeconds(data.expiresAt));
  return data;
}

function verifyQuote(quote, config, wallet, selection, operation, now) {
  const sideCode = selection.side === 'yes' ? 0 : 1;
  need(['yes', 'no'].includes(selection.side) && config.ticketShares.includes(selection.shares));
  need(quote?.kind === 'pronos.worm-solana.quote.v1' && quote.mode === (config.mode ?? 'replay'));
  need(quote.wormChildId === config.marketId && quote.marketKey === config.marketKey && quote.buyer === wallet);
  need(quote.cycleId === config.cycleId && quote.recordDigest === config.recordDigest);
  need(quote.side === selection.side && quote.sideCode === sideCode && quote.feeBps === config.feeBps
    && quote.feePolicyVersion === config.feePolicyVersion);
  need(HEX_32.test(quote.quoteId) && HEX_32.test(quote.evidenceDigest));
  need(wholeSeconds(quote.expiresAt) && now < quote.expiresAt && quote.expiresAt <= Math.min(config.cutoff, now + 125));
  need(operation.expiresAt <= quote.expiresAt);
  const shares = integer(quote.shares);
  const notional = integer(quote.notional);
  const fee = integer(quote.fee);
  const total = integer(quote.total);
  need(shares === wholeShares(selection.shares) && notional > 0n && notional < shares
    && fee === (notional * BigInt(config.feeBps) + 9999n) / 10000n && total === notional + fee);
  const encoded = Buffer.concat([
    BUY_DISCRIMINATOR, Buffer.from(quote.quoteId, 'hex'), Buffer.from([sideCode]),
    enc64(shares), enc64(notional), enc64(fee), enc64(total), enc64(BigInt(quote.expiresAt)),
    Buffer.from(quote.evidenceDigest, 'hex'), Buffer.from(config.recordDigest, 'hex'),
  ]);
  return { encoded, shares, notional, fee, total };
}

function marketInstruction(config, position, wallet, quote, operation) {
  const buyer = key(wallet);
  const market = key(config.market);
  const meta = (address, isSigner = false, isWritable = false) => ({ pubkey: address, isSigner, isWritable });
  const buy = operation.kind === 'buy';
  const keys = [meta(buyer, true, buy)];
  if (buy) keys.push(meta(key(config.quoteAuthority), true));
  keys.push(meta(key(config.config), false, true), meta(market, false, true),
    meta(pda(seed('position'), market.toBuffer(), buyer.toBuffer()), false, true));
  if (buy) keys.push(meta(pda(seed('quote'), Buffer.from(quote.quoteId, 'hex')), false, true));
  keys.push(meta(key(config.mint)), meta(key(position.tokenAccount), false, true),
    meta(key(config.vault), false, true), meta(TOKEN));
  if (buy) keys.push(meta(SystemProgram.programId));
  return keys;
}

function prepareVerifiedTransaction({ config, position, wallet, quote, operation, selection, now = Math.floor(Date.now() / 1000) }) {
  verifyPilotOperation(operation);
  need(operation.state === 'issued' && operation.expiresAt > now && operation.expiresAt <= now + (operation.kind === 'buy' ? 125 : 95));
  const feeLamports = integer(operation.feeLamports);
  need(feeLamports > 0n && feeLamports <= 20_000n);
  const rentalLamports = integer(operation.rentLamports);
  need(rentalLamports <= 5_000_000n && (operation.kind === 'buy' ? rentalLamports > 0n : rentalLamports === 0n));
  need(Number.isSafeInteger(operation.lastValidBlockHeight) && operation.lastValidBlockHeight > 0);
  key(operation.blockhash);
  need(position.wallet === wallet);
  const buy = operation.kind === 'buy';
  const terms = buy ? verifyQuote(quote, config, wallet, selection, operation, now) : null;
  if (buy) {
    need(!position.buysPaused && position.marketStatus === 'open' && terms.total <= position.tokenBalance);
  } else {
    need(position.marketStatus === 'finalized' && !position.claimed && position.canClaim);
  }
  const buyer = key(wallet);
  const expected = new Transaction({ feePayer: buyer, blockhash: operation.blockhash,
    lastValidBlockHeight: operation.lastValidBlockHeight }).add(new TransactionInstruction({
    programId: PROGRAM,
    keys: marketInstruction(config, position, wallet, quote, operation),
    data: buy ? terms.encoded : CLAIM_DISCRIMINATOR,
  }));
  const message = expected.serializeMessage();
  const raw = validBytes(operation.transaction);
  const transaction = Transaction.from(raw);
  // Comparing the complete, independently compiled message also verifies every
  // account, signer/writable flag, the payer and the absence of other instructions.
  need(validBytes(operation.message).equals(message) && transaction.serializeMessage().equals(message));
  need(transaction.serialize({ requireAllSignatures: false }).equals(raw));
  const authSig = buy ? transaction.signatures[1]?.signature : null;
  need(transaction.signatures.length === (buy ? 2 : 1) && transaction.signatures[0].publicKey.equals(buyer)
    && transaction.signatures[0].signature == null);
  if (buy) {
    need(wallet !== config.quoteAuthority && transaction.signatures[1].publicKey.toBase58() === config.quoteAuthority
      && authSig && transaction.verifySignatures(false));
  }
  return { transaction, message, originalAuthoritySignature: authSig && Buffer.from(authSig), terms, feeLamports, rentalLamports };
}

export function verifyPilotTransaction(input) {
  try {
    return prepareVerifiedTransaction(input);
  } catch {
    need(false);
  }
}

function serializedVerifiedSignature(signed, verified) {
  // An injected wallet may return its own SDK instance. Reparse and verify it locally.
  need(typeof signed?.serialize === 'function');
  const raw = Buffer.from(signed.serialize({ requireAllSignatures: false, verifySignatures: false }));
  need(raw.length <= 1232);
  const parsed = Transaction.from(raw);
  need(parsed.serializeMessage().equals(verified.message));
  const original = verified.originalAuthoritySignature;
  need(!original || parsed.signatures[1]?.signature?.equals(original));
  // All required signatures, including the buyer, must verify on precisely these bytes.
  need(parsed.verifySignatures() && parsed.serialize().equals(raw));
  return raw.toString('base64');
}

export function verifiedSignedBytes(signed, verified) {
  try {
    return serializedVerifiedSignature(signed, verified);
  } catch {
    need(false);
  }
}

export function verifyStoredSignature(value, verified) {
  const bytes = validBytes(value);
  const signed = Transaction.from(bytes);
  need(verifiedSignedBytes(signed, verified) === value);
  return value;
}

export function verifyPostedSignature(operation, value) {
  if (operation.signature == null) return;
  const signed = Transaction.from(validBytes(value));
  need(signed.signature && bs58.encode(signed.signature) === operation.signature);
}

export function formatPilotUnits(value, decimals = 6) {
  const units = 10n ** BigInt(decimals);
  const digits = (value % units).toString().padStart(decimals, '0').replace(/0+$/, '');
  return String(value / units) + (digits ? '.' + digits : '');
}

export function pilotWallets() {
  const found = [
    { name: 'Phantom', provider: globalThis.phantom?.solana },
    { name: 'Solflare', provider: globalThis.solflare },
    { name: 'Backpack', provider: globalThis.backpack?.solana ?? globalThis.backpack },
    { name: 'Solana', provider: globalThis.solana },
  ];
  return found.filter(({ provider }, index) => typeof provider?.connect === 'function' && typeof provider.signTransaction === 'function'
    && found.findIndex(entry => entry.provider === provider) === index);
}

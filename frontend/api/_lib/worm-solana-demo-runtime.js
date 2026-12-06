import { randomUUID } from 'node:crypto';
import { Transaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount } from '@solana/spl-token';
import bs58 from 'bs58';
import { demoError } from './worm-solana-demo-config.js';
import { buildBuyTransaction, decode, instructions } from './worm-solana-program.js';
import { buyArgs, claimAmount, createQuote, loadQuoteBook, UNIT } from './worm-solana-quote.js';

const TERMINAL = new Set(['finalized', 'failed', 'expired']);
const MAX_TRANSACTION_BYTES = 1_232;
const MAX_FEE_LAMPORTS = 20_000;
const MAX_RENT_LAMPORTS = 5_000_000;
const MAX_TOTAL = 100n * UNIT;
const POSITION_BYTES = 106;
const QUOTE_RECEIPT_BYTES = 226;
const CLAIM_TTL_SECONDS = 90;

export const OPERATION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function operationView(operation) {
  const { id, kind, state, signature, transaction, message, blockhash, lastValidBlockHeight, expiresAt,
    feeLamports, rentLamports } = operation;
  return { id, kind, state, signature, transaction, message, blockhash, lastValidBlockHeight, expiresAt, feeLamports, rentLamports };
}

function verifySignedTransaction(operation, input) {
  try {
    if (typeof input !== 'string' || input.length > 4 * Math.ceil(MAX_TRANSACTION_BYTES / 3)) throw new Error();
    const bytes = Buffer.from(input, 'base64');
    if (bytes.length > MAX_TRANSACTION_BYTES || bytes.toString('base64') !== input) throw new Error();
    const transaction = Transaction.from(bytes);
    if (transaction.serializeMessage().toString('base64') !== operation.message || !transaction.verifySignatures()
      || !transaction.serialize().equals(bytes)) throw new Error();
    return { bytes, signature: bs58.encode(transaction.signature) };
  } catch { throw demoError('invalid_signed_transaction'); }
}

export function createWormSolanaDemoRuntime({ config, deployment, store, wallet, now = Date.now }) {
  const { conn, record, recordDigest, fixture, programId, p, market, mint, signer } = config;
  const walletId = wallet.toBase58();
  const positionAddress = p.position(market, wallet);
  const tokenAddress = getAssociatedTokenAddressSync(mint, wallet);

  function authorized(operation) {
    if (!operation || operation.wallet !== walletId) {
      throw demoError('operation_not_found', 404);
    }
    return operation;
  }

  async function walletState() {
    const [tokenInfo, positionInfo] = await conn.getMultipleAccountsInfo([tokenAddress, positionAddress], 'finalized');
    const token = tokenInfo ? unpackAccount(tokenAddress, tokenInfo, TOKEN_PROGRAM_ID) : null;
    if (token && (!token.owner.equals(wallet) || !token.mint.equals(mint) || !token.isInitialized || token.isFrozen)) {
      throw demoError('demo_wallet_unavailable', 409);
    }
    const position = positionInfo && positionInfo.owner.equals(programId) ? decode.Position(positionInfo.data) : null;
    if (positionInfo && (!position || !position.market.equals(market) || !position.owner.equals(wallet))) {
      throw demoError('demo_wallet_unavailable', 409);
    }
    return { token, position };
  }

  async function position() {
    const { token, position: found } = await walletState();
    const claimable = Boolean(found && !found.claimed && deployment.marketStatus === 'finalized');
    return { wallet: walletId, tokenAccount: tokenAddress.toBase58(), tokenBalance: (token?.amount ?? 0n).toString(),
      yesShares: (found?.yesShares ?? 0n).toString(), noShares: (found?.noShares ?? 0n).toString(),
      totalPaid: (found?.totalPaid ?? 0n).toString(), payout: (found?.payout ?? 0n).toString(), claimed: found?.claimed === true,
      claimablePayout: claimable ? positionPayout(found) : '0', canClaim: Boolean(token && claimable),
      buysPaused: deployment.buysPaused || now() >= config.cutoff * 1_000, marketStatus: deployment.marketStatus };
  }

  function positionPayout({ yesShares, noShares }) {
    const { payoutYes, payoutNo } = deployment.activeMarket;
    return claimAmount({ yes: yesShares, no: noShares, payoutYes, payoutNo }).toString();
  }

  async function replace(operation, patch) {
    const next = { ...operation, ...patch };
    if (await store.replace(operation, next)) return next;
    return authorized(await store.get(operation.id));
  }

  async function verifiedReceipt(operation) {
    const address = p.receipt(operation.quote.quoteId);
    const info = await conn.getAccountInfo(address, 'finalized');
    if (!info) return null;
    if (!info.owner.equals(programId)) throw demoError('operation_evidence_unavailable', 503);
    const receipt = decode.QuoteReceipt(info.data);
    const quote = operation.quote;
    if (receipt.quoteId !== quote.quoteId || !receipt.buyer.equals(wallet) || !receipt.market.equals(market)
      || receipt.recordDigest !== recordDigest || receipt.evidenceDigest !== quote.evidenceDigest || receipt.side !== quote.sideCode
      || receipt.shares !== BigInt(quote.shares) || receipt.notional !== BigInt(quote.notional) || receipt.fee !== BigInt(quote.fee)
      || receipt.total !== BigInt(quote.total) || receipt.expiresAt !== BigInt(quote.expiresAt)) {
      throw demoError('operation_evidence_unavailable', 503);
    }
    return address;
  }

  async function verifyFinalizedSignature(operation, signature, expectedFailure = false) {
    const result = await conn.getTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    if (!result?.meta || !Object.hasOwn(result.meta, 'err') || Boolean(result.meta.err) !== expectedFailure
      || Buffer.from(result.transaction.message.serialize()).toString('base64') !== operation.message) return false;
    return true;
  }

  async function evidenceAddress(operation) {
    if (operation.kind === 'buy') return verifiedReceipt(operation);
    const { position: found } = await walletState();
    return found?.claimed === true && found.payout === BigInt(operation.expectedPayout) ? positionAddress : null;
  }

  async function refresh(operation) {
    if (TERMINAL.has(operation.state)) return operation;
    const status = operation.signature
      ? (await conn.getSignatureStatuses([operation.signature], { searchTransactionHistory: true })).value[0]
      : null;
    if (status?.confirmationStatus === 'finalized') {
      if (!await verifyFinalizedSignature(operation, operation.signature, Boolean(status.err))) return operation;
      if (status.err) return replace(operation, { state: 'failed' });
      if (await evidenceAddress(operation)) return replace(operation, { state: 'finalized' });
      return operation;
    }
    if (status || await conn.getBlockHeight('finalized') <= operation.lastValidBlockHeight) return operation;

    // A wallet can submit the frozen message directly. Check the receipt or
    // claimed position before freeing the active-operation slot.
    const address = await evidenceAddress(operation);
    if (address) {
      const candidates = await conn.getSignaturesForAddress(address, { limit: 6 }, 'finalized');
      for (const candidate of candidates) {
        if (candidate.err === null && await verifyFinalizedSignature(operation, candidate.signature)) {
          return replace(operation, { state: 'finalized', signature: candidate.signature });
        }
      }
      // A receipt ID is unique to this issued operation. Keep it under review
      // if an RPC momentarily cannot return its exact finalized transaction.
      if (operation.kind === 'buy') return operation;
    }
    return replace(operation, { state: 'expired' });
  }

  async function current() {
    const id = await store.active(walletId);
    return id ? refresh(authorized(await store.get(id))) : null;
  }

  async function prepare(action, input) {
    const kind = action === 'quote' ? 'buy' : 'claim';
    const buy = kind === 'buy';
    if (buy && (deployment.buysPaused || now() >= config.cutoff * 1_000)) throw demoError('demo_buys_paused', 409);
    if (!buy && deployment.marketStatus !== 'finalized') throw demoError('claim_unavailable', 409);
    if (buy && (!record.allowedSides.includes(input.side) || typeof input.shares !== 'string' || !record.ticketShares.includes(input.shares))) {
      throw demoError('invalid_ticket');
    }
    const existing = await current();
    if (existing && !TERMINAL.has(existing.state)) {
      if (existing.kind !== kind || (buy && (existing.quote.side !== input.side || existing.quote.display.shares !== input.shares))) {
        throw demoError('operation_in_progress', 409);
      }
      return { operation: operationView(existing), ...(buy ? { quote: existing.quote } : {}) };
    }

    const [{ token, position: existingPosition }, { blockhash, lastValidBlockHeight }] = await Promise.all([
      walletState(), conn.getLatestBlockhash('finalized'),
    ]);
    if (!token) throw demoError('demo_wallet_unfunded', 409);
    const common = { feePayer: wallet, blockhash, lastValidBlockHeight };
    let quote, tx, expectedPayout;
    const rents = [];
    if (buy) {
      const shares = BigInt(input.shares) * UNIT;
      const book = await loadQuoteBook({ record, side: input.side, fixture, getBook: config.getBook, now: now() });
      quote = createQuote({ record, buyer: walletId, side: input.side, shares, maxTotal: MAX_TOTAL, book, now: now() });
      if (token.amount < BigInt(quote.total)) throw demoError('insufficient_test_mxnp', 409);
      const { activeMarket: live } = deployment;
      const afterWallet = (existingPosition?.yesShares ?? 0n) + (existingPosition?.noShares ?? 0n) + shares;
      const afterYes = live.yesShares + (input.side === 'yes' ? shares : 0n);
      const afterNo = live.noShares + (input.side === 'no' ? shares : 0n);
      const afterReserve = afterYes > afterNo ? afterYes : afterNo;
      if (afterWallet > live.maxWalletShares || afterReserve > live.maxSideShares) throw demoError('demo_exposure_limit', 409);
      if (deployment.vaultBalance + BigInt(quote.total) < deployment.liability - live.reserved + afterReserve) {
        throw demoError('demo_vault_limit', 409);
      }
      ({ tx } = buildBuyTransaction({ programId, quote, args: buyArgs(quote), buyer: wallet, quoteAuthority: signer,
        market, mint, buyerToken: tokenAddress, recentBlockhash: blockhash, lastValidBlockHeight }));
      rents.push(QUOTE_RECEIPT_BYTES);
      if (!existingPosition) rents.push(POSITION_BYTES);
    } else {
      if (!existingPosition || existingPosition.claimed) throw demoError('claim_unavailable', 409);
      expectedPayout = positionPayout(existingPosition);
      tx = new Transaction(common).add(instructions(programId).claim({ owner: wallet, market, mint, ownerToken: tokenAddress }));
    }
    const [fee, balance, ...rent] = await Promise.all([
      conn.getFeeForMessage(tx.compileMessage(), 'finalized'), conn.getBalance(wallet, 'finalized'),
      ...rents.map(bytes => conn.getMinimumBalanceForRentExemption(bytes, 'finalized')),
    ]);
    const rentLamports = rent.reduce((total, amount) => total + amount, 0);
    if (!Number.isSafeInteger(fee.value) || fee.value < 1 || fee.value > MAX_FEE_LAMPORTS
      || !Number.isSafeInteger(rentLamports) || rentLamports < 0 || rentLamports > MAX_RENT_LAMPORTS) {
      throw demoError('demo_fee_unavailable', 503);
    }
    if (balance < fee.value + rentLamports) throw demoError('insufficient_devnet_sol', 409);
    const operation = { id: randomUUID(), kind, state: 'issued', wallet: walletId, signature: null,
      transaction: tx.serialize({ requireAllSignatures: false }).toString('base64'),
      message: tx.serializeMessage().toString('base64'), blockhash, lastValidBlockHeight,
      expiresAt: quote?.expiresAt ?? Math.floor(now() / 1_000) + CLAIM_TTL_SECONDS,
      feeLamports: String(fee.value), rentLamports: String(rentLamports), issuedAt: new Date(now()).toISOString(),
      ...(buy ? { quote } : { expectedPayout }) };
    if (operation.expiresAt <= Math.floor(now() / 1_000)) throw demoError('operation_expired', 409);
    if (await store.create(operation) !== operation.id) throw demoError('operation_in_progress', 409);
    return { operation: operationView(operation), ...(buy ? { quote } : {}) };
  }

  async function submit(input) {
    const initial = authorized(await store.get(input.operationId));
    let operation = await refresh(initial);
    const { bytes, signature } = verifySignedTransaction(operation, input.signedTransaction);
    if (operation.signature && operation.signature !== signature) throw demoError('operation_signature_conflict', 409);
    if (TERMINAL.has(operation.state)) return { operation: operationView(operation) };
    if (operation.kind === 'buy' && (deployment.buysPaused || now() >= config.cutoff * 1_000)) {
      throw demoError('demo_buys_paused', 409);
    }
    if (operation.expiresAt <= Math.floor(now() / 1_000)) throw demoError('operation_expired', 409);
    if (operation.lastBroadcastAt && operation.lastBroadcastAt > now() - 4_000) {
      return { operation: operationView(operation) };
    }
    // Record the exact signed attempt before broadcasting. Recover by checking
    // this signature and receipt, or rebroadcast only these same bytes.
    const pending = { ...operation, state: 'pending', signature, signedTransaction: input.signedTransaction, lastBroadcastAt: now() };
    if (!await store.replace(operation, pending)) {
      operation = authorized(await store.get(operation.id));
      return { operation: operationView(operation) };
    }
    try { await conn.sendRawTransaction(bytes, { preflightCommitment: 'confirmed', maxRetries: 0 }); } catch {
      // The response can fail after acceptance. Retain the attempt until the
      // finalized signature or authoritative blockhash expiry resolves it.
    }
    return { operation: operationView(pending) };
  }

  return { position, prepare, submit, async status(id) {
    const found = await refresh(authorized(await store.get(id)));
    return { operation: operationView(found), ...(found.quote ? { quote: found.quote } : {}) };
  } };
}

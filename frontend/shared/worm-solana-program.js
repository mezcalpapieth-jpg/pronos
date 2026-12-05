// Shared Anchor instruction encoding, PDAs and layouts for pronos_tournament.
import { createHash } from 'node:crypto';

// The standalone rehearsal and hosted API each supply their installed SDK.
export function createWormSolanaProgram({ PublicKey, SystemProgram, Transaction, TransactionInstruction, TOKEN_PROGRAM_ID }) {
  const sha = text => createHash('sha256').update(text).digest();
  const ixDisc = name => sha(`global:${name}`).subarray(0, 8);
  const accountDisc = name => sha(`account:${name}`).subarray(0, 8);
  const eventDisc = name => sha(`event:${name}`).subarray(0, 8);

  const SEEDS = { config: 'config', vault: 'vault', market: 'market', position: 'position', quote: 'quote' };

  function hex32(value) {
    if (!/^[0-9a-f]{64}$/.test(value)) throw new Error('expected 32-byte hex');
    return Buffer.from(value, 'hex');
  }
  const u8 = v => Buffer.from([Number(v)]);
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(Number(v)); return b; };
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(Number(v)); return b; };
  const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
  const i64 = v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
  const bool = v => u8(v ? 1 : 0);

  function pdas(programId) {
    const find = seeds => PublicKey.findProgramAddressSync(seeds, programId)[0];
    return {
      config: find([Buffer.from(SEEDS.config)]),
      vault: find([Buffer.from(SEEDS.vault)]),
      market: (cycleId, marketKeyHex) => find([Buffer.from(SEEDS.market), u32(cycleId), hex32(marketKeyHex)]),
      position: (market, owner) => find([Buffer.from(SEEDS.position), market.toBuffer(), owner.toBuffer()]),
      receipt: quoteIdHex => find([Buffer.from(SEEDS.quote), hex32(quoteIdHex)]),
    };
  }

  const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });

  function encodeBuyArgs(args) {
    return Buffer.concat([hex32(args.quoteId), u8(args.side), u64(args.shares), u64(args.notional), u64(args.fee),
      u64(args.total), i64(args.expiresAt), hex32(args.evidenceDigest), hex32(args.recordDigest)]);
  }

  function encodeCreateMarketArgs(args) {
    return Buffer.concat([u32(args.cycleId), hex32(args.marketKey), hex32(args.recordDigest), i64(args.tradingCutoff),
      u16(args.feeBps), u16(args.feePolicyVersion), u64(args.maxWalletShares), u64(args.maxSideShares)]);
  }

  function instructions(programId) {
    const p = pdas(programId);
    const ix = (name, keys, data = Buffer.alloc(0)) => new TransactionInstruction({ programId, keys,
      data: Buffer.concat([ixDisc(name), data]) });
    return {
      initialize: ({ admin, mint, quoteAuthority, resolutionAuthority }) => ix('initialize', [
        meta(admin, true, true), meta(p.config, false, true), meta(mint, false, false), meta(p.vault, false, true),
        meta(TOKEN_PROGRAM_ID, false, false), meta(SystemProgram.programId, false, false),
      ], Buffer.concat([quoteAuthority.toBuffer(), resolutionAuthority.toBuffer()])),
      setBuysPaused: ({ admin, paused }) => ix('set_buys_paused', [meta(admin, true, false), meta(p.config, false, true)],
        bool(paused)),
      createMarket: ({ admin, args }) => ix('create_market', [
        meta(admin, true, true), meta(p.config, false, false), meta(p.market(args.cycleId, args.marketKey), false, true),
        meta(SystemProgram.programId, false, false),
      ], encodeCreateMarketArgs(args)),
      setMarketPaused: ({ admin, market, paused }) => ix('set_market_paused', [
        meta(admin, true, false), meta(p.config, false, false), meta(market, false, true)], bool(paused)),
      buy: ({ buyer, quoteAuthority, market, mint, buyerToken, args }) => ix('buy', [
        meta(buyer, true, true), meta(quoteAuthority, true, false), meta(p.config, false, true), meta(market, false, true),
        meta(p.position(market, buyer), false, true), meta(p.receipt(args.quoteId), false, true), meta(mint, false, false),
        meta(buyerToken, false, true), meta(p.vault, false, true), meta(TOKEN_PROGRAM_ID, false, false),
        meta(SystemProgram.programId, false, false),
      ], encodeBuyArgs(args)),
      finalize: ({ resolutionAuthority, market, payoutYes, payoutNo, evidenceDigest }) => ix('finalize', [
        meta(resolutionAuthority, true, false), meta(p.config, false, true), meta(market, false, true),
      ], Buffer.concat([u64(payoutYes), u64(payoutNo), hex32(evidenceDigest)])),
      claim: ({ owner, market, mint, ownerToken }) => ix('claim', [
        meta(owner, true, false), meta(p.config, false, true), meta(market, false, true),
        meta(p.position(market, owner), false, true), meta(mint, false, false), meta(ownerToken, false, true),
        meta(p.vault, false, true), meta(TOKEN_PROGRAM_ID, false, false),
      ]),
      withdraw: ({ admin, mint, destination, amount }) => ix('withdraw', [
        meta(admin, true, false), meta(p.config, false, false), meta(mint, false, false), meta(p.vault, false, true),
        meta(destination, false, true), meta(TOKEN_PROGRAM_ID, false, false),
      ], u64(amount)),
    };
  }

  const INSTRUCTION_NAMES = Object.fromEntries(['initialize', 'set_buys_paused', 'create_market',
    'set_market_paused', 'buy', 'finalize', 'claim', 'withdraw'].map(name => [ixDisc(name).toString('hex'), name]));

  class Reader {
    constructor(data, name) {
      if (!data.subarray(0, 8).equals(accountDisc(name))) throw new Error(`not a ${name} account`);
      this.data = data;
      this.offset = 8;
    }
    take(n) { const out = this.data.subarray(this.offset, this.offset + n); this.offset += n; return out; }
    key() { return new PublicKey(this.take(32)); }
    hex() { return this.take(32).toString('hex'); }
    u8() { return this.take(1)[0]; }
    bool() { return this.u8() === 1; }
    u16() { return this.take(2).readUInt16LE(); }
    u32() { return this.take(4).readUInt32LE(); }
    u64() { return this.take(8).readBigUInt64LE(); }
    i64() { return this.take(8).readBigInt64LE(); }
  }

  const decode = {
    Config: data => { const r = new Reader(data, 'Config'); return { admin: r.key(), quoteAuthority: r.key(),
      resolutionAuthority: r.key(), mint: r.key(), vault: r.key(), buysPaused: r.bool(), liability: r.u64(),
      bump: r.u8(), vaultBump: r.u8() }; },
    Market: data => { const r = new Reader(data, 'Market'); return { cycleId: r.u32(), marketKey: r.hex(),
      recordDigest: r.hex(), tradingCutoff: r.i64(), feeBps: r.u16(), feePolicyVersion: r.u16(),
      maxWalletShares: r.u64(), maxSideShares: r.u64(), yesShares: r.u64(), noShares: r.u64(), status: r.u8(),
      payoutYes: r.u64(), payoutNo: r.u64(), evidenceDigest: r.hex(), reserved: r.u64(), bump: r.u8() }; },
    Position: data => { const r = new Reader(data, 'Position'); return { market: r.key(), owner: r.key(),
      yesShares: r.u64(), noShares: r.u64(), totalPaid: r.u64(), claimed: r.bool(), payout: r.u64(), bump: r.u8() }; },
    QuoteReceipt: data => { const r = new Reader(data, 'QuoteReceipt'); return { quoteId: r.hex(), market: r.key(),
      buyer: r.key(), side: r.u8(), shares: r.u64(), notional: r.u64(), fee: r.u64(), total: r.u64(),
      expiresAt: r.i64(), evidenceDigest: r.hex(), recordDigest: r.hex(), filledAt: r.i64(), slot: r.u64(),
      bump: r.u8() }; },
  };

  // Server side of the co-signed buy: build the exact message for one quote and
  // add only the quote authority's signature. The buyer signs the same bytes.
  function buildBuyTransaction({ programId, quote, args, buyer, quoteAuthority, market, mint, buyerToken,
    recentBlockhash, lastValidBlockHeight }) {
    const ix = instructions(programId).buy({ buyer, quoteAuthority: quoteAuthority.publicKey, market, mint,
      buyerToken, args });
    const tx = new Transaction({ feePayer: buyer, blockhash: recentBlockhash, lastValidBlockHeight }).add(ix);
    const message = tx.serializeMessage();
    tx.partialSign(quoteAuthority);
    return { tx, messageHash: createHash('sha256').update(message).digest('hex'), quoteId: quote.quoteId };
  }

  // Buyer side: refuse to sign anything but the single expected buy instruction.
  function verifyBuyTransaction({ tx, programId, expectedData, buyer, quoteAuthority }) {
    if (tx.instructions.length !== 1) throw new Error('unexpected_instructions');
    const [ix] = tx.instructions;
    if (!ix.programId.equals(programId)) throw new Error('unexpected_program');
    if (!ix.data.equals(Buffer.concat([ixDisc('buy'), expectedData]))) throw new Error('unexpected_data');
    if (!tx.feePayer?.equals(buyer)) throw new Error('unexpected_fee_payer');
    const signers = ix.keys.filter(key => key.isSigner).map(key => key.pubkey.toBase58());
    if (signers.length !== 2 || signers[0] !== buyer.toBase58() || signers[1] !== quoteAuthority.toBase58()) {
      throw new Error('unexpected_signers');
    }
    const quoteSig = tx.signatures.find(entry => entry.publicKey.equals(quoteAuthority))?.signature;
    if (!quoteSig) throw new Error('missing_quote_signature');
    return true;
  }

  function decodeEvents(logs = []) {
    const events = [];
    const names = ['BuyFilled', 'MarketFinalized', 'Claimed', 'BuysPaused'];
    for (const line of logs) {
      if (!line.startsWith('Program data: ')) continue;
      const data = Buffer.from(line.slice(14), 'base64');
      const name = names.find(entry => data.subarray(0, 8).equals(eventDisc(entry)));
      if (name) events.push({ name, data: data.subarray(8) });
    }
    return events;
  }

  return { accountDisc, eventDisc, SEEDS, pdas, encodeBuyArgs, encodeCreateMarketArgs, instructions,
    INSTRUCTION_NAMES, decode, buildBuyTransaction, verifyBuyTransaction, decodeEvents };
}

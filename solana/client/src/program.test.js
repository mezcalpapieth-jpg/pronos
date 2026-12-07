import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { buildBuyTransaction, encodeBuyArgs, instructions, pdas, verifyBuyTransaction } from './program.js';

const PROGRAM = new PublicKey('FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ');

// Same vector as `buy_instruction_data_vector` in programs/pronos_tournament/tests/flow.rs.
export const VECTOR_ARGS = { quoteId: '01'.repeat(32), side: 1, shares: 100_000_000n, notional: 60_000_000n,
  fee: 3_000_000n, total: 63_000_000n, expiresAt: 1_800_000_000n, evidenceDigest: '02'.repeat(32),
  recordDigest: '03'.repeat(32) };

test('buy instruction data matches the Rust encoding', async () => {
  const { readFile } = await import('node:fs/promises');
  const expected = (await readFile(new URL('../../programs/pronos_tournament/tests/buy_vector.hex', import.meta.url), 'utf8')).trim();
  const ix = instructions(PROGRAM).buy({ buyer: PROGRAM, quoteAuthority: PROGRAM, market: PROGRAM, mint: PROGRAM,
    buyerToken: PROGRAM, args: VECTOR_ARGS });
  assert.equal(ix.data.toString('hex'), expected);
  assert.equal(encodeBuyArgs(VECTOR_ARGS).length, 32 + 1 + 8 * 5 + 32 + 32);
});

test('co-signed buy: the buyer verifies the exact message before signing', () => {
  const buyer = Keypair.generate();
  const quoteAuthority = Keypair.generate();
  const p = pdas(PROGRAM);
  const market = p.market(1001, '07'.repeat(32));
  const common = { programId: PROGRAM, quote: { quoteId: VECTOR_ARGS.quoteId }, buyer: buyer.publicKey, quoteAuthority,
    market, mint: Keypair.generate().publicKey, buyerToken: Keypair.generate().publicKey,
    recentBlockhash: '11111111111111111111111111111111', lastValidBlockHeight: 10 };
  const { tx } = buildBuyTransaction({ ...common, args: VECTOR_ARGS });
  assert.ok(verifyBuyTransaction({ tx, programId: PROGRAM, expectedData: encodeBuyArgs(VECTOR_ARGS),
    buyer: buyer.publicKey, quoteAuthority: quoteAuthority.publicKey }));
  tx.partialSign(buyer);
  assert.ok(tx.verifySignatures());

  // A changed amount is a different message: the quote signature no longer verifies.
  const tampered = buildBuyTransaction({ ...common, args: { ...VECTOR_ARGS, total: 1n } }).tx;
  assert.throws(() => verifyBuyTransaction({ tx: tampered, programId: PROGRAM, expectedData: encodeBuyArgs(VECTOR_ARGS),
    buyer: buyer.publicKey, quoteAuthority: quoteAuthority.publicKey }), /unexpected_data/);
  tampered.signatures[1].signature = tx.signatures[1].signature;
  tampered.partialSign(buyer);
  assert.equal(tampered.verifySignatures(), false);
});

test('PDAs are deterministic and per-buyer', () => {
  const p = pdas(PROGRAM);
  const market = p.market(1001, '07'.repeat(32));
  assert.notEqual(p.position(market, Keypair.generate().publicKey).toBase58(),
    p.position(market, Keypair.generate().publicKey).toBase58());
  assert.equal(p.receipt('01'.repeat(32)).toBase58(), p.receipt('01'.repeat(32)).toBase58());
});

test('account decoders match the Rust layouts', async () => {
  const { readFile } = await import('node:fs/promises');
  const { decode } = await import('./program.js');
  const [config, market, position, receipt] = (await readFile(
    new URL('../../programs/pronos_tournament/tests/account_vectors.hex', import.meta.url), 'utf8')).trim().split('\n')
    .map(line => Buffer.from(line, 'hex'));
  const key = n => new PublicKey(Buffer.alloc(32, n)).toBase58();
  const c = decode.Config(config);
  assert.deepEqual([c.admin.toBase58(), c.vault.toBase58(), c.buysPaused, c.liability, c.bump, c.vaultBump],
    [key(1), key(5), true, 7n, 8, 9]);
  const m = decode.Market(market);
  assert.deepEqual([m.cycleId, m.marketKey, m.tradingCutoff, m.feeBps, m.yesShares, m.noShares, m.status, m.payoutYes,
    m.evidenceDigest, m.reserved, m.bump], [1001, '01'.repeat(32), -5n, 500, 12n, 13n, 2, 1_000_000n, '03'.repeat(32), 14n, 15]);
  const p = decode.Position(position);
  assert.deepEqual([p.owner.toBase58(), p.yesShares, p.noShares, p.totalPaid, p.claimed, p.payout, p.bump],
    [key(2), 3n, 4n, 5n, true, 6n, 7]);
  const r = decode.QuoteReceipt(receipt);
  assert.deepEqual([r.buyer.toBase58(), r.side, r.total, r.recordDigest, r.filledAt, r.slot, r.bump],
    [key(3), 1, 7n, '0a'.repeat(32), 11n, 12n, 13]);
});

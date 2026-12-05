import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { instructions } from './program.js';
import { reconcile } from './reconcile.js';

const key = () => Keypair.generate().publicKey;
const programId = key();
const mint = key();
const market = key();
const admin = key();
const resolver = key();
const owner = key();
const ownerToken = key();
const ix = instructions(programId);

function rpcTransaction(actor, instruction, meta = { err: null }) {
  const blockhash = SystemProgram.programId.toBase58();
  const message = new Transaction({ feePayer: actor, recentBlockhash: blockhash })
    .add(instruction).compileMessage();
  return { slot: 1, transaction: { message }, meta };
}

function check(operations, transactions) {
  const connection = {
    getTransaction: async (signature, options) => {
      assert.equal(options.commitment, 'finalized');
      return transactions[signature] ?? null;
    },
    getAccountInfo: async () => assert.fail('control and failed transactions have no positions to read'),
  };
  return reconcile(connection, { programId, mint, market, operations });
}

test('reconciles successful pause and finalize without creating trader positions', async () => {
  const result = await check([
    { kind: 'pause_market', signature: 'pause', wallet: admin.toBase58() },
    { kind: 'finalize', signature: 'resolve', wallet: resolver.toBase58() },
  ], {
    pause: rpcTransaction(admin, ix.setMarketPaused({ admin, market, paused: true })),
    resolve: rpcTransaction(resolver, ix.finalize({ resolutionAuthority: resolver, market,
      payoutYes: 1_000_000, payoutNo: 0, evidenceDigest: 'a1'.repeat(32) })),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ledger.positions, {});
  assert.deepEqual(result.evidence.map(row => row.instruction), ['set_market_paused', 'finalize']);
});

test('accepts only a finalized matching failure with unchanged reported token balances', async () => {
  const claim = ix.claim({ owner, market, mint, ownerToken });
  const expectedFailure = { kind: 'claim', signature: 'retry', wallet: owner.toBase58(), expectFailure: true };
  const error = { InstructionError: [0, { Custom: 6016 }] };
  const balance = (accountIndex, amount) => ({ accountIndex, owner: owner.toBase58(), mint: mint.toBase58(),
    uiTokenAmount: { amount } });
  const before = [balance(1, '500'), balance(2, '0')];
  const failed = meta => rpcTransaction(owner, claim, { err: error, preTokenBalances: before, ...meta });

  const proven = await check([expectedFailure], { retry: failed({ postTokenBalances: before }) });
  assert.equal(proven.ok, true);
  assert.equal(proven.evidence[0].tokenMovement, false);
  assert.deepEqual(proven.ledger.positions, {});

  for (const [operation, tx, problem] of [
    [{ ...expectedFailure, signature: null }, null, /missing signature/],
    [expectedFailure, null, /not_finalized/],
    [expectedFailure, rpcTransaction(owner, claim, null), /missing_meta/],
    [expectedFailure, rpcTransaction(owner, claim), /expected failed, got finalized/],
    [expectedFailure, rpcTransaction(admin, ix.setMarketPaused({ admin, market, paused: true }), { err: error }),
      /expected instruction claim/],
    [expectedFailure, failed({ postTokenBalances: [balance(1, '400'), balance(2, '100')] }),
      /token balances changed/],
  ]) {
    const result = await check([operation], { retry: tx });
    assert.equal(result.ok, false);
    assert.match(result.problems[0], problem);
  }
  assert.equal((await check([{ kind: 'buy' }], {})).ok, false);
});

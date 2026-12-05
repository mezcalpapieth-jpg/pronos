import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { runFinalizedStep, withRehearsalLock, writePrivateJson } from './rehearsal-journal.js';

const signer = Keypair.generate();
const blockhash = new PublicKey(Buffer.alloc(32, 3)).toBase58();

function build() {
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: signer.publicKey,
    toPubkey: SystemProgram.programId, lamports: 1 }));
  tx.feePayer = signer.publicKey;
  return { tx, signers: [signer] };
}

test('persists signed bytes before broadcast and recovers after a transport failure', async () => {
  let persisted;
  let observed = null;
  let sends = 0;
  let builds = 0;
  const journal = {};
  const conn = {
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 8 }),
    getSignatureStatuses: async (_, options) => {
      assert.equal(options.searchTransactionHistory, true);
      return { value: [observed] };
    },
    getBlockHeight: async () => 6,
    sendRawTransaction: async bytes => {
      assert.deepEqual(bytes, Buffer.from(persisted.fund[0].bytes, 'base64'));
      assert.equal(persisted.fund[0].status, 'signed');
      sends += 1;
      throw new Error('RPC connection timed out');
    },
  };
  const args = { connection: conn, id: 'fund', journal, save: async () => { persisted = structuredClone(journal); },
    build: () => { builds += 1; return build(); }, wait: async () => {}, pollLimit: 1 };
  await assert.rejects(runFinalizedStep(args), /finalization unverified/);
  assert.equal(persisted.fund[0].status, 'signed');
  const previous = persisted.fund[0].signature;
  observed = { confirmationStatus: 'finalized', err: null, slot: 9 };
  assert.equal(await runFinalizedStep({ ...args, journal: persisted }), previous);
  assert.equal(builds, 1);
  assert.equal(sends, 1);
});

test('requires a clean on-chain guard before replacing expired signed bytes', async () => {
  const previous = { blockhash, lastValidBlockHeight: 4, signature: 'old', bytes: 'AA==', status: 'signed' };
  const journal = { claim: [previous] };
  let builds = 0;
  const connection = { getSignatureStatuses: async () => ({ value: [null] }),
    getBlockHeight: async () => 8, getTransaction: async () => null };
  const args = { id: 'claim', connection, journal, save: async () => {}, build: () => { builds += 1; return build(); } };
  await assert.rejects(runFinalizedStep(args), /expired with no finalized evidence/);
  await assert.rejects(runFinalizedStep({ ...args, recoverExpiry: async () => { throw new Error('claimed already'); } }),
    /claimed already/);
  assert.equal(builds, 0);
  assert.equal(previous.status, 'signed');
});

test('only accepts the requested finalized Anchor error', async () => {
  const connection = {
    getSignatureStatuses: async () => ({ value: [{
      confirmationStatus: 'finalized', slot: 11, err: { InstructionError: [0, { Custom: 6020 }] },
    }] }),
  };
  const journal = { claim: [{ signature: 'old', status: 'signed' }] };
  const args = { id: 'claim', connection, journal, save: async () => {}, build: () => assert.fail('must not rebuild') };
  assert.equal(await runFinalizedStep({ ...args, errorCode: 6020 }), 'old');
  await assert.rejects(runFinalizedStep({ ...args, errorCode: 6006 }), /expected program error 6006/);
  await assert.rejects(runFinalizedStep(args), /expected success/);
});

test('keeps state private and serializes writers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rehearsal-journal-test.'));
  const lock = join(directory, 'rehearsal.lock');
  const file = join(directory, 'state.json');
  try {
    await withRehearsalLock(lock, async () => {
      await assert.rejects(withRehearsalLock(lock, () => assert.fail('second writer entered')), /locked/);
      await writePrivateJson(file, { stage: 'first', amount: 1n });
      await writePrivateJson(file, { stage: 'second', amount: 2n });
      assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { stage: 'second', amount: '2' });
      assert.equal((await stat(file)).mode & 0o777, 0o600);
    });
    await assert.rejects(stat(lock), { code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

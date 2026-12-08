import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, Transaction, TransactionInstruction } from '@solana/web3.js';
import { signPointsSolanaWalletTransaction } from './pointsSolanaSigner.js';

const organizationId = 'user-org';
const walletId = 'user-wallet';
const ethereumAddress = '0x0123456789abcdef0123456789abcdef01234567';
const owner = Keypair.generate();
const quoteAuthority = Keypair.generate();
const other = Keypair.generate();
const address = owner.publicKey.toBase58();
const programId = Keypair.generate().publicKey;

function rehearsalTransaction(buy, payer = owner) {
  const keys = buy ? [{ pubkey: quoteAuthority.publicKey, isSigner: true, isWritable: false }] : [];
  const transaction = new Transaction({ feePayer: payer.publicKey, recentBlockhash: other.publicKey.toBase58() })
    .add(new TransactionInstruction({ keys, programId, data: Buffer.from([buy ? 1 : 2]) }));
  if (buy) transaction.partialSign(quoteAuthority);
  return transaction;
}

function signer({ transaction, account = owner, sign = unsigned => unsigned.partialSign(owner),
  status = 'ACTIVITY_STATUS_COMPLETED', enrolledAddress }) {
  const calls = [];
  const client = {
    async getWalletAccounts(input) {
      assert.equal(enrolledAddress, undefined, 'Scoped signing must not need wallet discovery');
      assert.equal(input.organizationId, organizationId);
      if (!input.walletId) return { accounts: [{ organizationId, walletId,
        addressFormat: 'ADDRESS_FORMAT_ETHEREUM', address: ethereumAddress }] };
      assert.equal(input.walletId, walletId);
      return { accounts: [{ organizationId, walletId, addressFormat: 'ADDRESS_FORMAT_SOLANA',
        curve: 'CURVE_ED25519', address: account.publicKey.toBase58() }] };
    },
    async signTransaction(input) {
      calls.push(input);
      assert.equal(input.organizationId, organizationId);
      assert.equal(input.signWith, address);
      assert.equal(input.type, 'TRANSACTION_TYPE_SOLANA');
      const unsigned = Transaction.from(Buffer.from(input.unsignedTransaction, 'hex'));
      assert.deepEqual(unsigned.serializeMessage(), transaction.serializeMessage());
      assert.ok(unsigned.signatures.every(entry => entry.signature === null));
      sign(unsigned);
      return { activity: { status },
        signedTransaction: unsigned.serialize({ requireAllSignatures: false }).toString('hex') };
    },
  };
  return { calls, run: () => signPointsSolanaWalletTransaction({ client, organizationId, ethereumAddress,
    address, enrolledAddress, transaction }) };
}

test('the owner’s Turnkey address signs the same bytes and preserves the local quote co-signature', async () => {
  const transaction = rehearsalTransaction(true);
  const { run, calls } = signer({ transaction });
  const originalAuthoritySignature = transaction.signatures[1].signature;
  const signed = await run();
  assert.equal(calls.length, 1);
  assert.deepEqual(signed.serializeMessage(), transaction.serializeMessage());
  assert.deepEqual(signed.signatures[1].signature, originalAuthoritySignature);
  assert.ok(signed.verifySignatures());
  assert.equal(transaction.signature, null);
});

test('claim signs as the same wallet without a quote authority', async () => {
  const { run } = signer({ transaction: rehearsalTransaction(false) });
  const signed = await run();
  assert.deepEqual(signed.signatures.map(({ publicKey }) => publicKey.toBase58()), [address]);
  assert.ok(signed.verifySignatures());
});

test('a different Turnkey Solana address or transaction payer cannot request a signature', async () => {
  const wrongAccount = signer({ transaction: rehearsalTransaction(true), account: other });
  await assert.rejects(wrongAccount.run, { code: 'wrong_wallet' });
  const wrongPayer = signer({ transaction: rehearsalTransaction(false, other) });
  await assert.rejects(wrongPayer.run, { code: 'unverified_transaction' });
  assert.equal(wrongAccount.calls.length + wrongPayer.calls.length, 0);
});

test('a scoped browser signs only as its enrolled wallet without discovering other accounts', async () => {
  const transaction = rehearsalTransaction(true);
  const approved = signer({ transaction, enrolledAddress: address });
  assert.ok((await approved.run()).verifySignatures());
  assert.equal(approved.calls.length, 1);
  for (const enrolledAddress of [null, other.publicKey.toBase58()]) {
    const rejected = signer({ transaction, enrolledAddress });
    await assert.rejects(rejected.run, { code: 'wrong_wallet' });
    assert.equal(rejected.calls.length, 0);
  }
});

test('no signature is accepted from a pending activity or a tampered transaction', async () => {
  const transaction = rehearsalTransaction(true);
  await assert.rejects(signer({ transaction, status: 'ACTIVITY_STATUS_PENDING' }).run,
    { code: 'turnkey_signature_incomplete' });
  await assert.rejects(signer({ transaction, sign: unsigned => {
    unsigned.recentBlockhash = quoteAuthority.publicKey.toBase58();
    unsigned.partialSign(owner);
  } }).run, { code: 'unverified_transaction' });
});

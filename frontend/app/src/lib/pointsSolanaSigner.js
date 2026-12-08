import { PublicKey, Transaction } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { getPointsSolanaAccount } from './pointsSolanaWallet.js';

const unverified = () => Object.assign(new Error('unverified_transaction'), { code: 'unverified_transaction' });

export async function signPointsSolanaWalletTransaction({ client, organizationId, ethereumAddress,
  address, enrolledAddress, transaction }) {
  const wrongWallet = () => Object.assign(new Error('wrong_wallet'), { code: 'wrong_wallet' });
  if (enrolledAddress !== undefined && enrolledAddress !== address) throw wrongWallet();
  const payer = new PublicKey(address);
  const wire = transaction.serialize({ requireAllSignatures: false });
  const frozen = Transaction.from(wire);
  if (!frozen.feePayer?.equals(payer) || frozen.signatures[0]?.signature !== null) throw unverified();

  if (enrolledAddress === undefined) {
    const ownedAddress = await getPointsSolanaAccount({ client, organizationId, ethereumAddress });
    if (ownedAddress !== address) throw wrongWallet();
  }

  // Give Turnkey the structured transaction, with every signing slot blank.
  // The quote authority signature is retained on the locally verified copy.
  const unsigned = Transaction.from(wire);
  for (const signer of unsigned.signatures) signer.signature = null;
  const { activity, signedTransaction } = await client.signTransaction({
    organizationId,
    signWith: address,
    unsignedTransaction: unsigned.serialize({ requireAllSignatures: false }).toString('hex'),
    type: 'TRANSACTION_TYPE_SOLANA',
  });
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED') {
    throw Object.assign(new Error('turnkey_signature_incomplete'), { code: 'turnkey_signature_incomplete' });
  }
  if (typeof signedTransaction !== 'string' || !/^(?:[a-f0-9]{2}){1,1232}$/i.test(signedTransaction)) throw unverified();
  try {
    const signed = Transaction.from(Buffer.from(signedTransaction, 'hex'));
    if (!signed.serializeMessage().equals(frozen.serializeMessage()) || !signed.signature) throw unverified();
    frozen.addSignature(payer, signed.signature);
    if (!frozen.verifySignatures()) throw unverified();
    return frozen;
  } catch {
    throw unverified();
  }
}

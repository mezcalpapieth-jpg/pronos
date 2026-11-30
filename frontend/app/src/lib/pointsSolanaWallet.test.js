import assert from 'node:assert/strict';
import test from 'node:test';
import { getPointsSolanaAccount } from './pointsSolanaWallet.js';

const organizationId = 'user-org';
const walletId = 'user-wallet';
const ethereumAddress = '0x0123456789abcdef0123456789abcdef01234567';
const solanaAddress = '5N5PfUTFJJGT1YXJ6p5meUrcXFkRQaBdP1MoT7k36wx6';
const ethereum = { walletId, organizationId, address: ethereumAddress, addressFormat: 'ADDRESS_FORMAT_ETHEREUM' };
const solana = { walletId, organizationId, address: solanaAddress, curve: 'CURVE_ED25519', addressFormat: 'ADDRESS_FORMAT_SOLANA' };

function accountsTestClient({ initial = [], lostResponse = false } = {}) {
  const calls = [];
  const accounts = [...initial];
  const client = {
    async getWalletAccounts(input) {
      assert.equal(input.organizationId, organizationId);
      return { accounts: input.walletId ? [...accounts] : [ethereum, ...accounts] };
    },
    async createWalletAccounts(input) {
      calls.push(input);
      accounts.push(solana);
      if (lostResponse) throw new Error('request timed out');
      return { activity: { status: 'ACTIVITY_STATUS_COMPLETED' } };
    },
  };
  return { client, calls };
}

test('Solana lookup uses the same authenticated Ethereum wallet and never creates an account', async () => {
  const { client, calls } = accountsTestClient({ initial: [solana] });
  assert.equal(await getPointsSolanaAccount({ client, organizationId, ethereumAddress }), solanaAddress);
  assert.equal(calls.length, 0);
  await assert.rejects(getPointsSolanaAccount({
    client, organizationId, ethereumAddress: '0x0123456789abcdef0123456789abcdef01234568', enable: true,
  }), /pronos_wallet_unavailable/);
  assert.equal(calls.length, 0);
});

test('explicit activation reuses the created address after a timeout and on retry', async () => {
  const { client, calls } = accountsTestClient({ lostResponse: true });
  const params = { client, organizationId, ethereumAddress };
  assert.equal(await getPointsSolanaAccount(params), null);
  assert.equal(calls.length, 0);
  assert.equal(await getPointsSolanaAccount({ ...params, enable: true }), solanaAddress);
  assert.equal(await getPointsSolanaAccount({ ...params, enable: true }), solanaAddress);
  assert.deepEqual(calls, [{ organizationId, walletId, accounts: [{
    path: "m/44'/501'/0'/0'", pathFormat: 'PATH_FORMAT_BIP32', curve: 'CURVE_ED25519',
    addressFormat: 'ADDRESS_FORMAT_SOLANA',
  }] }]);
});

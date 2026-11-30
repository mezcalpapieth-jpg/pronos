const defaultPath = "m/44'/501'/0'/0'";
const isSolanaAccount = account => account.addressFormat === 'ADDRESS_FORMAT_SOLANA'
  && account.curve === 'CURVE_ED25519'
  && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(account.address);

export async function getPointsSolanaAccount({ client, organizationId, ethereumAddress, enable = false }) {
  if (!/^0x[0-9a-f]{40}$/i.test(ethereumAddress)) throw new Error('pronos_wallet_required');
  const { accounts } = await client.getWalletAccounts({ organizationId });
  const account = accounts.find(entry => entry.organizationId === organizationId
    && entry.addressFormat === 'ADDRESS_FORMAT_ETHEREUM'
    && entry.address?.toLowerCase() === ethereumAddress.toLowerCase());
  if (!account?.walletId) throw new Error('pronos_wallet_unavailable');
  const { walletId } = account;
  async function findAccount() {
    const { accounts } = await client.getWalletAccounts({ organizationId, walletId });
    const solanaAccounts = accounts.filter(entry => entry.organizationId === organizationId
      && entry.walletId === walletId && isSolanaAccount(entry));
    const defaultAccount = solanaAccounts.find(entry => entry.path === defaultPath);
    if (defaultAccount) return defaultAccount.address;
    if (solanaAccounts.length > 1) throw new Error('solana_wallet_ambiguous');
    return solanaAccounts[0]?.address ?? null;
  }
  const existing = await findAccount();
  if (existing || !enable) return existing;
  try {
    const { activity } = await client.createWalletAccounts({ organizationId, walletId, accounts: [{
      curve: 'CURVE_ED25519',
      pathFormat: 'PATH_FORMAT_BIP32',
      path: defaultPath,
      addressFormat: 'ADDRESS_FORMAT_SOLANA',
    }] });
    if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED') throw new Error('solana_wallet_not_confirmed');
  } catch (error) {
    // Another tab or a timed-out response may already have derived this path.
    const recovered = await findAccount();
    if (recovered) return recovered;
    throw error;
  }
  const address = await findAccount();
  if (!address) throw new Error('solana_wallet_not_confirmed');
  return address;
}

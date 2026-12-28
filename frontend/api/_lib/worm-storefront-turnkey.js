import { Turnkey } from '@turnkey/sdk-server';
import { initTournamentOtp, verifyTournamentOtp } from './worm-tournament-turnkey-otp.js';

export function createWormStorefrontTurnkey(env) {
  const organizationId = env.TURNKEY_ORGANIZATION_ID?.trim();
  const apiPublicKey = env.WORM_STOREFRONT_TURNKEY_API_PUBLIC_KEY?.trim();
  const apiPrivateKey = env.WORM_STOREFRONT_TURNKEY_API_PRIVATE_KEY?.trim();
  if (!organizationId || !apiPublicKey || !apiPrivateKey) return null;
  if (apiPublicKey.toLowerCase() === env.TURNKEY_API_PUBLIC_KEY?.trim().toLowerCase()
    || apiPrivateKey.toLowerCase() === env.TURNKEY_API_PRIVATE_KEY?.trim().toLowerCase()) return null;

  const api = new Turnkey({
    apiBaseUrl: 'https://api.turnkey.com',
    defaultOrganizationId: organizationId,
    apiPublicKey,
    apiPrivateKey,
  }).apiClient();
  const otpAccount = email => ({ email, suborgId: organizationId, apiPublicKey, apiPrivateKey });

  return {
    async start(email, suborgId) {
      const match = await api.getSubOrgIds({ organizationId, filterType: 'EMAIL', filterValue: email });
      if (!match?.organizationIds?.includes(suborgId)) return null;
      return initTournamentOtp(otpAccount(email), { appName: 'Pronos' });
    },
    async verify(email, proof) {
      await verifyTournamentOtp(otpAccount(email), proof);
    },
  };
}

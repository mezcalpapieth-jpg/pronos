import { Turnkey } from '@turnkey/sdk-server';
import { authenticationCredentials, sendOtp, verifyOtp } from './turnkey.js';

export function createWormStorefrontTurnkey(env) {
  const organizationId = env.TURNKEY_ORGANIZATION_ID?.trim();
  if (!organizationId || !env.TURNKEY_AUTH_API_PUBLIC_KEY || !env.TURNKEY_AUTH_API_PRIVATE_KEY) return null;
  const { pubKey, privKey } = authenticationCredentials(env, { requireSeparate: true });

  const api = new Turnkey({
    apiBaseUrl: 'https://api.turnkey.com',
    defaultOrganizationId: organizationId,
    apiPublicKey: pubKey,
    apiPrivateKey: privKey,
  }).apiClient();

  return {
    async start(email, suborgId) {
      const match = await api.getSubOrgIds({ organizationId, filterType: 'EMAIL', filterValue: email });
      if (!match?.organizationIds?.includes(suborgId)) return null;
      return sendOtp(email, { client: api, appName: env.TURNKEY_APP_NAME || 'Pronos' });
    },
    async verify(otpId, code) {
      await verifyOtp(otpId, code, { client: api });
    },
  };
}

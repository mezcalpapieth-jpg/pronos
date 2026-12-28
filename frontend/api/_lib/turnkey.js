/**
 * Server-side Turnkey client for the points-app.
 *
 * Uses the raw `apiClient()` methods from @turnkey/sdk-server. The
 * higher-level `server.*` helpers in that package build their own
 * client from NEXT_PUBLIC_* env vars — Next.js convention that doesn't
 * fit our Vercel serverless setup, so we instantiate directly.
 *
 * Env vars (all required in production, log-only fallback in dev):
 *   TURNKEY_ORGANIZATION_ID   — parent org UUID
 *   TURNKEY_API_PUBLIC_KEY    — hex-encoded P-256 public key registered with Turnkey
 *   TURNKEY_API_PRIVATE_KEY   — hex-encoded P-256 private key for stamping
 *   TURNKEY_AUTH_API_PUBLIC_KEY / TURNKEY_AUTH_API_PRIVATE_KEY — optional
 *     separate parent credential for login, required for accounts where
 *     the default key is installed as a delegated trading signer
 *   TURNKEY_APP_NAME          — optional, defaults to 'Pronos Points'
 *   TURNKEY_API_BASE_URL      — optional, defaults to https://api.turnkey.com
 */

import { Turnkey } from '@turnkey/sdk-server';

let cachedApi = null;
let cachedLoginApi = null;

function missing(name) {
  return !process.env[name] || process.env[name].trim() === '';
}

function getEnv() {
  return {
    orgId: process.env.TURNKEY_ORGANIZATION_ID,
    pubKey: process.env.TURNKEY_API_PUBLIC_KEY,
    privKey: process.env.TURNKEY_API_PRIVATE_KEY,
    appName: process.env.TURNKEY_APP_NAME || 'Pronos',
    apiBase: process.env.TURNKEY_API_BASE_URL || 'https://api.turnkey.com',
  };
}

export function isTurnkeyConfigured() {
  return !missing('TURNKEY_ORGANIZATION_ID')
      && !missing('TURNKEY_API_PUBLIC_KEY')
      && !missing('TURNKEY_API_PRIVATE_KEY');
}

function createApiClient({ orgId, pubKey, privKey, apiBase }) {
  if (!orgId || !pubKey || !privKey) {
    throw new Error('Turnkey not configured: set TURNKEY_ORGANIZATION_ID, TURNKEY_API_PUBLIC_KEY, TURNKEY_API_PRIVATE_KEY');
  }
  return new Turnkey({
    apiBaseUrl: apiBase,
    apiPublicKey: pubKey,
    apiPrivateKey: privKey,
    defaultOrganizationId: orgId,
  }).apiClient();
}

function api() {
  return cachedApi ??= createApiClient(getEnv());
}

function loginApi() {
  if (cachedLoginApi) return cachedLoginApi;
  const pubKey = process.env.TURNKEY_AUTH_API_PUBLIC_KEY?.trim();
  const privKey = process.env.TURNKEY_AUTH_API_PRIVATE_KEY?.trim();
  if (!pubKey && !privKey) return api();
  if (!pubKey || !privKey) throw new Error('Turnkey login not configured: both login keys are required');

  const config = getEnv();
  if (pubKey.toLowerCase() === config.pubKey?.trim().toLowerCase()
    || privKey.toLowerCase() === config.privKey?.trim().toLowerCase()) {
    throw new Error('Turnkey login not configured: login and trading credentials must be separate');
  }
  return cachedLoginApi = createApiClient({ ...config, pubKey, privKey });
}

export function buildSuborgCreationParams(email, { nowMs = Date.now() } = {}) {
  const normalized = String(email || '').toLowerCase().trim();
  return {
    subOrganizationName: `points-${nowMs}`,
    rootQuorumThreshold: 1,
    rootUsers: [
      {
        userName: normalized,
        userEmail: normalized,
        apiKeys: [],
        authenticators: [],
        oauthProviders: [],
      },
    ],
    wallet: {
      walletName: 'Wallet 1',
      accounts: [{
        curve: 'CURVE_SECP256K1',
        pathFormat: 'PATH_FORMAT_BIP32',
        path: "m/44'/60'/0'/0/0",
        addressFormat: 'ADDRESS_FORMAT_ETHEREUM',
      }],
    },
  };
}

/**
 * Find an existing sub-organization for an email. Never creates one:
 * returns null when the email has no account.
 */
export async function findSuborg(email) {
  const { orgId } = getEnv();
  const normalized = email.toLowerCase().trim();
  const login = loginApi();

  let lookup;
  try {
    lookup = await login.getVerifiedSubOrgIds({
      organizationId: orgId,
      filterType: 'EMAIL',
      filterValue: normalized,
    });
  } catch (e) {
    // Fall back to unverified lookup — Turnkey can return an error when
    // the filter matches nothing on the verified view.
    lookup = await login.getSubOrgIds({
      organizationId: orgId,
      filterType: 'EMAIL',
      filterValue: normalized,
    });
  }
  const existing = lookup?.organizationIds?.[0];
  return existing ? { suborgId: existing } : null;
}

/**
 * Find or create the sub-organization (and its wallet) for an email.
 * Not reachable from public login while new accounts are on the waitlist.
 */
export async function getOrCreateSuborg(email) {
  const existing = await findSuborg(email);
  if (existing) return existing;
  const normalized = email.toLowerCase().trim();

  // No match, create a fresh sub-org with only the human
  // email user in the root quorum. The backend must never be installed
  // as root: day-to-day preauthorized investing should be handled by a
  // scoped Turnkey policy, not root authority.
  const created = await loginApi().createSubOrganization(buildSuborgCreationParams(normalized));
  if (!created?.subOrganizationId) {
    throw new Error('createSubOrganization returned no subOrganizationId');
  }
  return { suborgId: created.subOrganizationId };
}

/**
 * Legacy guardrail. Older experiments tried to add the backend API key
 * as a root user so future trades could be signed without per-trade
 * prompts. That grants too much authority because root quorum bypasses
 * policies. Keep this export as a fail-closed tripwire for any stale
 * caller, but do not create root backend users.
 */
export async function ensureBackendRootUser() {
  const err = new Error('backend_root_user_disabled');
  err.status = 409;
  err.detail = 'Use a user-authorized, non-root Turnkey policy for delegated investing.';
  throw err;
}

/**
 * Send an OTP code to the user's email. Turnkey returns an `otpId` we
 * echo back to the client — verify-otp passes it back to complete the
 * flow. `appName` is mandatory in emailCustomization as of Dec 2025.
 */
export async function sendOtp(email, { otpLength = 6 } = {}) {
  const { appName } = getEnv();
  const result = await loginApi().initOtp({
    otpType: 'OTP_TYPE_EMAIL',
    contact: email.toLowerCase().trim(),
    appName,
    otpLength,
    alphanumeric: false,
    emailCustomization: { appName },
  });
  if (!result?.otpId) throw new Error('initOtp returned no otpId');
  return { otpId: result.otpId };
}

export async function verifyOtp(otpId, otpCode) {
  const result = await loginApi().verifyOtp({ otpId, otpCode });
  if (!result?.verificationToken) {
    throw new Error('verifyOtp returned no verificationToken');
  }
  return { verificationToken: result.verificationToken };
}

/**
 * Mint a Turnkey session JWT keyed to the client's ephemeral P-256
 * public key. The field is called `organizationId` at the API layer —
 * it's the sub-org ID the session belongs to.
 */
export async function otpLogin({ suborgId, verificationToken, publicKey, sessionLengthSeconds = 3600 }) {
  const result = await loginApi().otpLogin({
    organizationId: suborgId,
    verificationToken,
    publicKey,
    expirationSeconds: String(sessionLengthSeconds),
  });
  if (!result?.session) throw new Error('otpLogin returned no session');
  return { session: result.session };
}

/**
 * Sign an unsigned Ethereum transaction via the backend API key
 * against the user's sub-organization. Relies on the delegation
 * policy attached to the sub-org (see turnkey-delegation.js) to
 * authorize the backend API key to produce this signature.
 *
 * Turnkey expects the serialized unsigned tx WITHOUT the 0x prefix.
 * ethers.utils.serializeTransaction returns with the prefix, so we
 * strip it here.
 *
 * Returns the signed tx as a 0x-prefixed hex string ready for
 * `provider.sendTransaction()`.
 */
export async function signTransactionForSuborg({ suborgId, signWithAddress, unsignedSerialized }) {
  if (!suborgId) throw new Error('suborgId required');
  if (!signWithAddress) throw new Error('signWithAddress required');
  if (!unsignedSerialized) throw new Error('unsignedSerialized required');
  const hex = unsignedSerialized.startsWith('0x')
    ? unsignedSerialized.slice(2)
    : unsignedSerialized;
  const result = await api().signTransaction({
    organizationId: suborgId,
    signWith: signWithAddress,
    type: 'TRANSACTION_TYPE_ETHEREUM',
    unsignedTransaction: hex,
  });
  const signed = result?.signedTransaction;
  if (!signed) throw new Error('signTransaction returned no signedTransaction');
  return signed.startsWith('0x') ? signed : `0x${signed}`;
}

/**
 * Create a Turnkey policy on the user's sub-organization that
 * grants the backend API key signing authority for specific
 * transaction targets. Returns { policyId }.
 *
 * Policy DSL reference: https://docs.turnkey.com/concepts/policies
 * The consensus expression grants signing rights to whichever
 * API key holds `backendApiPublicKey` (matches our TURNKEY_API_PUBLIC_KEY).
 * The condition restricts to ethereum sign-transaction activities
 * where the destination matches one of the whitelisted contracts.
 *
 * The exact DSL strings below are best-effort per Turnkey docs as
 * of late 2025 — verify against their policy playground once this
 * is deployed. A 400 from createPolicy usually means the condition
 * string needs a syntax tweak for the SDK version in use.
 */
export function buildDelegationPolicyExpressions({
  backendApiPublicKey,
  allowedTargets,
  chainId,
  allowedFunctionSelectors = [],
}) {
  if (!backendApiPublicKey) throw new Error('backendApiPublicKey required');
  if (!Array.isArray(allowedTargets) || allowedTargets.length === 0) {
    throw new Error('allowedTargets[] required');
  }
  const lowerTargets = allowedTargets.map(a => String(a).toLowerCase());
  const targetsList = lowerTargets.map(a => `'${a}'`).join(', ');
  const selectors = Array.isArray(allowedFunctionSelectors)
    ? allowedFunctionSelectors.map(s => String(s).toLowerCase()).filter(Boolean)
    : [];
  const conditions = [
    "activity.type == 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2'",
    "activity.params.type == 'TRANSACTION_TYPE_ETHEREUM'",
  ];
  const numericChainId = Number(chainId);
  if (Number.isInteger(numericChainId) && numericChainId > 0) {
    conditions.push(`eth.tx.chain_id == ${numericChainId}`);
  }
  conditions.push('eth.tx.value == 0');
  conditions.push(`eth.tx.to in [${targetsList}]`);
  if (selectors.length > 0) {
    const selectorList = selectors.map(s => `'${s}'`).join(', ');
    conditions.push(`eth.tx.data[0..10] in [${selectorList}]`);
  }
  return {
    consensus: `credentials.any(credential, credential.public_key == '${backendApiPublicKey}')`,
    condition: conditions.join(' && '),
  };
}

export async function createDelegationPolicyOnSuborg({
  suborgId, backendApiPublicKey, allowedTargets, policyName = 'pronos-delegation-v1',
  notes = 'Pronos delegated signing', chainId, allowedFunctionSelectors,
}) {
  if (!suborgId) throw new Error('suborgId required');
  const { consensus, condition } = buildDelegationPolicyExpressions({
    backendApiPublicKey,
    allowedTargets,
    chainId,
    allowedFunctionSelectors,
  });

  const result = await api().createPolicy({
    organizationId: suborgId,
    policyName,
    effect: 'EFFECT_ALLOW',
    consensus,
    condition,
    notes,
  });
  const policyId = result?.policyId;
  if (!policyId) throw new Error('createPolicy returned no policyId');
  return { policyId };
}

export async function deleteDelegationPolicyOnSuborg({ suborgId, policyId }) {
  if (!suborgId || !policyId) throw new Error('suborgId + policyId required');
  await api().deletePolicy({ organizationId: suborgId, policyId });
  return { ok: true };
}

/**
 * Fetch the verified email of the sub-org's root user.
 *
 * The sub-org is created with a single root user whose `userEmail` is
 * the email that received and verified the login OTP — so this is the
 * authoritative "this user controls this email" answer. The verify-otp
 * endpoint uses it to bind the points_users row + session cookie to a
 * Turnkey-attested email instead of trusting whatever the client put in
 * the request body.
 *
 * Returns null on lookup failure or if no email is recorded — callers
 * should treat null as "don't persist any email", never as "fall back
 * to the body value".
 */
export async function getSuborgRootUserEmail(suborgId) {
  if (!suborgId) return null;
  try {
    const result = await loginApi().getUsers({ organizationId: suborgId });
    const users = result?.users || [];
    if (users.length === 0) return null;
    // Sub-orgs created via getOrCreateSuborg() have exactly one root
    // user. If we ever start creating multi-user sub-orgs, prefer the
    // first user with an email.
    const withEmail = users.find(u => typeof u?.userEmail === 'string' && u.userEmail.length > 0);
    const email = withEmail?.userEmail || null;
    return email ? email.toLowerCase().trim() : null;
  } catch (e) {
    console.warn('[turnkey] getSuborgRootUserEmail failed:', e?.message);
    return null;
  }
}

/**
 * Best-effort: fetch the first Ethereum address on the sub-org's first
 * wallet. Used to populate points_users.wallet_address after signup.
 */
export async function getSuborgWalletAddress(suborgId) {
  try {
    const login = loginApi();
    const wallets = await login.getWallets({ organizationId: suborgId });
    const wallet = wallets?.wallets?.[0];
    if (!wallet?.walletId) return null;
    const accounts = await login.getWalletAccounts({
      organizationId: suborgId,
      walletId: wallet.walletId,
    });
    const first = accounts?.accounts?.find(a => a.addressFormat === 'ADDRESS_FORMAT_ETHEREUM');
    return first?.address || null;
  } catch (e) {
    console.warn('[turnkey] getSuborgWalletAddress failed:', e?.message);
    return null;
  }
}

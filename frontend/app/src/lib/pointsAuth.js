/**
 * Client-side helpers for the points-app auth flow.
 *
 * Public surface:
 *   usePointsAuth()      — React hook for current user + loading state + actions
 *   initOtp(email)       — request a code via /api/points/auth/init-otp
 *   verifyOtp({...})     — submit code; resolves to the me() payload
 *   setUsername(name)    — claim a username after first login
 *   logout()             — clear server cookie + Turnkey client state
 *
 * The hook caches auth state in React context so the whole app shares one
 * source of truth. Hydration runs once on mount via GET /api/points/auth/me.
 */

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Turnkey, TurnkeyIndexedDbClient } from '@turnkey/sdk-browser';
import { createDelegationClient, delegationOwnerClient } from './delegationClient.js';
import { getPointsSolanaAccount } from './pointsSolanaWallet.js';

// ─── Turnkey browser SDK singleton ──────────────────────────────────────────
// The browser client keeps its session + ephemeral keypair in IndexedDB
// so it survives page reloads without us re-writing the auth flow.
let cachedBrowser = null;
function getBrowser() {
  if (cachedBrowser) return cachedBrowser;
  const orgId = import.meta.env.VITE_TURNKEY_ORGANIZATION_ID;
  if (!orgId) {
    console.warn('[pointsAuth] VITE_TURNKEY_ORGANIZATION_ID not set');
  }
  cachedBrowser = new Turnkey({
    apiBaseUrl: import.meta.env.VITE_TURNKEY_API_BASE_URL || 'https://api.turnkey.com',
    defaultOrganizationId: orgId || '00000000-0000-0000-0000-000000000000',
  });
  return cachedBrowser;
}

let cachedIdb = null;
async function getIdbClient() {
  if (cachedIdb) return cachedIdb;
  const tk = getBrowser();
  const client = await tk.indexedDbClient();
  await client.init();
  cachedIdb = client;
  return client;
}

// ─── REST helpers ────────────────────────────────────────────────────────────
async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function getJson(url) {
  const res = await fetch(url, { method: 'GET', credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// ─── Auth API wrappers ───────────────────────────────────────────────────────
export async function initOtp(email) {
  const { ok, data, status } = await postJson('/api/points/auth/init-otp', { email });
  if (!ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.code = data?.error;
    err.detail = data?.detail || null;
    err.hint = data?.hint || null;
    throw err;
  }
  return data; // { otpId, suborgId, otpEncryptionTargetBundle? }
}

async function submitOtpVerification(request) {
  const { ok, data, status } = await postJson('/api/points/auth/verify-otp', request);
  if (!ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.code = data?.error;
    err.detail = data?.detail || null;
    err.hint = data?.hint || null;
    throw err;
  }
  return data;
}

export const solanaWalletEnrollmentEnabled = import.meta.env.BASE_URL === '/solana/'
  && import.meta.env.VITE_WORM_SOLANA_WALLET_ENROLLMENT_ENABLED === 'true';
const solanaWalletEnrollmentPurpose = 'solana_wallet_enrollment';

export async function initSolanaWalletEnrollment(email) {
  if (!solanaWalletEnrollmentEnabled) throw new Error('tournament_enrollment_unavailable');
  const { ok, data, status } = await postJson('/api/points/auth/init-otp', {
    email,
    purpose: solanaWalletEnrollmentPurpose,
  });
  if (!ok) {
    const error = new Error(data?.error || `HTTP ${status}`);
    error.code = data?.error;
    throw error;
  }
  const { otpId, suborgId, otpEncryptionTargetBundle, enrollmentPublicKey } = data;
  if (!otpId || !suborgId || !otpEncryptionTargetBundle || !/^0[23][a-f0-9]{64}$/i.test(enrollmentPublicKey)) {
    throw new Error('tournament_otp_challenge_invalid');
  }
  return { otpId, suborgId, otpEncryptionTargetBundle, enrollmentPublicKey };
}

export async function approveSolanaWalletEnrollment({ email, code, otpId, suborgId, otpEncryptionTargetBundle, enrollmentPublicKey }) {
  if (!solanaWalletEnrollmentEnabled) throw new Error('tournament_enrollment_unavailable');
  const { proveEncryptedPointsOtp } = await import('./pointsEncryptedOtp.js');
  const { data } = await proveEncryptedPointsOtp(
    { email, code, otpId, suborgId, otpEncryptionTargetBundle },
    {
      submit: request => submitOtpVerification({ ...request, purpose: solanaWalletEnrollmentPurpose }),
      sessionPublicKey: enrollmentPublicKey,
    },
  );
  if (!data.ok || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.solanaAddress)) {
    throw new Error('solana_wallet_not_confirmed');
  }
  return data;
}

export async function verifyOtp({ otpId, suborgId, code, email, otpEncryptionTargetBundle }) {
  const idb = await getIdbClient();
  if (otpEncryptionTargetBundle !== undefined) {
    if (typeof otpEncryptionTargetBundle !== 'string' || !otpEncryptionTargetBundle) {
      throw new Error('session_failed');
    }
    const { completeEncryptedPointsOtp } = await import('./pointsEncryptedOtp.js');
    return completeEncryptedPointsOtp(
      { otpId, suborgId, code, email, otpEncryptionTargetBundle },
      { idb, submit: submitOtpVerification },
    );
  }
  // Replace any prior IndexedDB session key so it matches the legacy OTP login.
  await idb.resetKeyPair();
  const publicKey = await idb.getPublicKey();
  if (!publicKey) throw new Error('Could not derive client keypair');
  const data = await submitOtpVerification({ otpId, suborgId, code, publicKey, email });
  await idb.loginWithSession(data.session);
  return data; // { ok, needsUsername, suborgId, walletAddress, username, session }
}

export async function setUsername(username) {
  const { ok, data, status } = await postJson('/api/points/auth/username', { username });
  if (!ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.code = data?.error;
    err.detail = data?.detail || null;
    err.hint = data?.hint || null;
    throw err;
  }

  // After the username is claimed successfully, consume any pending
  // referrer stashed from a /r/<username> landing. Ignore errors here —
  // the signup itself succeeded; a missing/invalid referrer shouldn't
  // block the user.
  try {
    const pending = readPendingReferrer();
    if (pending && pending !== String(username || '').toLowerCase()) {
      await postJson('/api/points/referrals/claim-pending', { referrer: pending });
    }
    if (pending) clearPendingReferrer();
  } catch { /* silent — pending-referrer is best-effort */ }

  return data; // { ok, username }
}

export const POINTS_REFERRER_KEY = import.meta.env.BASE_URL === '/solana/'
  ? 'pronos-solana-pending-referrer'
  : 'pronos-points-pending-referrer';

function readPendingReferrer() {
  try { return localStorage.getItem(POINTS_REFERRER_KEY); } catch { return null; }
}

function clearPendingReferrer() {
  try { localStorage.removeItem(POINTS_REFERRER_KEY); } catch { /* ignore */ }
}

export async function fetchMe() {
  const { data } = await getJson('/api/points/auth/me');
  return data; // { authenticated, suborgId, username, email, walletAddress, balance, displayName, profileImageUrl, phoneNumber, reviewStatus, phoneRequired, apiBlockedAt, needsUsername }
}

export async function logout() {
  await postJson('/api/points/auth/logout', {});
  if (import.meta.env.BASE_URL === '/solana/') {
    try { await getBrowser().logout(); } catch { /* browser storage unavailable */ }
  }
  try {
    const idb = await getIdbClient();
    await idb.clear();
  } catch {
    // Nothing to clear — ignore.
  }
  cachedIdb = null;
}

// ─── Turnkey delegated signing ───────────────────────────────────────────────
// Used by:
//   - PointsLoginModal in the MVP only: prompts new on-chain signups
//     right after username
//   - MVP Portfolio: shows a one-time banner for accounts that skipped
//     or need to refresh delegated signing
// Both surfaces call authorizeDelegation() on accept; status check
// drives whether the prompt/banner shows at all.
export async function fetchDelegationStatus() {
  const { ok, data } = await getJson('/api/points/turnkey/delegation-status');
  if (!ok) {
    // Don't surface as an error to the caller — both the signup
    // prompt and the legacy banner treat "couldn't fetch" the same
    // as "no active policy" and just don't show anything. A real
    // auth/network issue will reappear on the next user action.
    return { active: false };
  }
  return data; // { active, simulated, enabled, expiresAt, dailyCapMxnb, defaults }
}

async function delegationPost(path, body) {
  const { ok, data, status } = await postJson(path, body);
  if (!ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.code = data?.error;
    err.detail = data?.detail || null;
    throw err;
  }
  return data;
}

const delegationClient = createDelegationClient({
  post: delegationPost,
  ownerClient: async organizationId => {
    const client = await getIdbClient();
    return delegationOwnerClient({ browser: getBrowser(), client, organizationId });
  },
});
export const authorizeDelegation = () => delegationClient.authorize();
export const revokeDelegation = () => delegationClient.revoke();

function pointsSolanaOwnerClient(suborgId) {
  return getIdbClient().then(client => delegationOwnerClient({
    browser: getBrowser(), client, organizationId: suborgId,
  }));
}

// Buyers trade from their Pronos (Turnkey) account; there is no "connect a wallet" step.
// External browser wallets stay only for the localhost smoke test, which mocks one.
export const pointsSolanaExternalWalletsForTests = import.meta.env?.VITE_WORM_PILOT_EXTERNAL_WALLETS === 'true';
export const pointsSolanaWalletEnabled = import.meta.env?.VITE_WORM_PREVIEW_ENABLED === 'true'
  && (import.meta.env.VITE_WORM_SOLANA_WALLET_ENABLED === 'true' || !pointsSolanaExternalWalletsForTests);
export const pointsSolanaWalletRequiresEnrollment = import.meta.env.BASE_URL === '/solana/';

async function pointsSolanaWallet({ suborgId, ethereumAddress }, enable = false) {
  const client = await pointsSolanaOwnerClient(suborgId);
  const lookup = () => getPointsSolanaAccount({ client, organizationId: suborgId, ethereumAddress, enable });
  if (enable && globalThis.navigator?.locks) {
    return globalThis.navigator.locks.request(`pronos-solana-wallet:${suborgId}`, lookup);
  }
  return lookup();
}

export async function findPointsSolanaWallet(user) {
  if (pointsSolanaWalletRequiresEnrollment) {
    if (!user.solanaAddress) return null;
    await pointsSolanaOwnerClient(user.suborgId);
    return user.solanaAddress;
  }
  return pointsSolanaWallet(user);
}

export function enablePointsSolanaWallet(user) {
  if (!pointsSolanaWalletEnabled) throw new Error('worm_solana_wallet_disabled');
  if (pointsSolanaWalletRequiresEnrollment) throw Object.assign(new Error('embedded_wallet_not_enrolled'), {
    code: 'embedded_wallet_not_enrolled',
  });
  return pointsSolanaWallet(user, true);
}

export async function signPointsSolanaTransaction({ suborgId, ethereumAddress, solanaAddress }, address, transaction) {
  if (!pointsSolanaWalletEnabled) throw new Error('worm_solana_wallet_disabled');
  const { signPointsSolanaWalletTransaction } = await import('./pointsSolanaSigner.js');
  const client = await pointsSolanaOwnerClient(suborgId);
  const enrolledAddress = pointsSolanaWalletRequiresEnrollment ? solanaAddress ?? null : undefined;
  return signPointsSolanaWalletTransaction({ client, organizationId: suborgId, ethereumAddress,
    address, enrolledAddress, transaction });
}

export async function signPointsWalletTypedData({ address, suborgId, payload }) {
  const client = await delegationOwnerClient({
    browser: getBrowser(), client: await getIdbClient(), organizationId: suborgId,
  });
  const { activity, r, s, v } = await client.signRawPayload({
    organizationId: suborgId,
    signWith: address,
    payload: JSON.stringify(payload),
    encoding: 'PAYLOAD_ENCODING_EIP712',
    hashFunction: 'HASH_FUNCTION_NO_OP',
  });
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED' || !r || !s || !v) {
    throw new Error('Turnkey wallet signature was not completed.');
  }
  const recovery = Number.parseInt(v, 16);
  if (![0, 1, 27, 28].includes(recovery)) throw new Error('Invalid Turnkey recovery ID.');
  return '0x' + r.replace(/^0x/, '').padStart(64, '0') + s.replace(/^0x/, '').padStart(64, '0')
    + (recovery < 27 ? recovery + 27 : recovery).toString(16);
}

// ─── React context ──────────────────────────────────────────────────────────
const AuthContext = createContext(null);

const signedOut = { loading: false, authenticated: false, user: null, error: null };
const recordingAuth = {
  ...signedOut,
  refresh: async () => {},
};

export function PointsAuthProvider({ children, enabled = true }) {
  const [state, setState] = useState({
    loading: true,
    authenticated: false,
    user: null,
    error: null,
  });

  const refresh = useCallback(async () => {
    try {
      const me = await fetchMe();
      if (me.authenticated) {
        setState({
          loading: false,
          authenticated: true,
          user: {
            suborgId: me.suborgId,
            username: me.username,
            email: me.email,
            displayName: me.displayName || null,
            profileImageUrl: me.profileImageUrl || null,
            phoneNumber: me.phoneNumber || null,
            reviewStatus: me.reviewStatus || 'clear',
            phoneRequired: !!me.phoneRequired,
            apiBlockedAt: me.apiBlockedAt || null,
            walletAddress: me.walletAddress,
            ...(pointsSolanaWalletRequiresEnrollment && { solanaAddress: me.solanaAddress || null }),
            balance: Number(me.balance || 0),
            needsUsername: !!me.needsUsername,
          },
          error: null,
        });
      } else {
        setState({ loading: false, authenticated: false, user: null, error: null });
      }
    } catch (e) {
      setState(prev => ({ ...prev, loading: false, error: e?.message || 'fetch_failed' }));
    }
  }, []);

  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);

  const value = {
    ...state,
    refresh,
    initOtp,
    verifyOtp,
    setUsername,
    logout: async () => {
      await logout();
      setState({ loading: false, authenticated: false, user: null, error: null });
    },
  };

  return React.createElement(AuthContext.Provider, { value: enabled ? value : recordingAuth }, children);
}

export function usePointsAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('usePointsAuth must be used inside <PointsAuthProvider>');
  return ctx;
}

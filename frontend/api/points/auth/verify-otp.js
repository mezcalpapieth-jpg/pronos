/**
 * POST /api/points/auth/verify-otp
 * Body: { otpId, suborgId, code, publicKey, email }
 *
 * Step 2 of the email-OTP login flow:
 *   1. Submit the code to Turnkey → receive a verificationToken.
 *   2. Exchange the verificationToken (scoped to the sub-org) for a
 *      Turnkey session JWT bound to the client's ephemeral public key.
 *   3. Upsert a points_users row for the sub-org.
 *   4. Issue our own signed session cookie so subsequent /api/points/*
 *      calls don't need a Turnkey round-trip.
 *
 * The tournament accepts an encrypted code bundle, then a second request
 * with the Turnkey verification token and the browser's proof of possession.
 *
 * Returns:
 *   { ok: true, needsUsername: boolean, session, suborgId, walletAddress? }
 *
 * If the user already has a username on file, `needsUsername` is false and
 * the client can immediately render the app. Otherwise the client shows
 * the username modal and then calls /api/points/auth/username.
 *
 * Error codes:
 *   invalid_input         — missing / malformed body
 *   invalid_code          — Turnkey rejected the code (wrong / expired)
 *   email_mismatch        — body email differs from Turnkey-verified email
 *   session_failed        — otpLogin call did not return a session
 *   turnkey_unavailable   — other Turnkey SDK error
 *   db_unavailable        — Postgres call failed
 */

import { neon } from '@neondatabase/serverless';
import { applyCors } from '../../_lib/cors.js';
import {
  verifyOtp, otpLogin, getSuborgWalletAddress, getSuborgRootUserEmail,
} from '../../_lib/turnkey.js';
import { ensurePointsSchema } from '../../_lib/points-schema.js';
import { createSessionToken, setSessionCookie } from '../../_lib/session.js';
import { rateLimit, clientIp } from '../../_lib/rate-limit.js';
import { SOLANA_WALLET_ENROLLMENT_PURPOSE, finishSolanaWalletEnrollment } from '../../_lib/worm-tournament-wallet-enrollment.js';
import { capturePointsRiskEvent } from '../../_lib/points-risk.js';
import {
  bindWormTournamentOtp, clearWormTournamentOtp, isWormTournamentTurnkeyPilot,
  resolveWormTournamentAccount, verifyWormTournamentOtpBinding,
} from '../../_lib/worm-tournament-turnkey-auth.js';

import { logInTournamentOtp, validTournamentClientSignature, verifyTournamentOtp } from '../../_lib/worm-tournament-turnkey-otp.js';

const sql = neon(process.env.DATABASE_URL);

const PUBKEY_RE = /^[0-9a-fA-F]{66}$/;            // 33-byte compressed P-256 pubkey
const OTP_RE    = /^[0-9]{4,12}$/;                 // numeric OTP
const UUID_RE   = /^[0-9a-fA-F-]{20,48}$/;         // Turnkey org / suborg UUID

export default async function handler(req, res) {
  // Top-level try/catch guarantees we never return a raw 500 with an
  // HTML body — the client parses `data.error` to decide what to show,
  // and an unparseable response leaves it rendering "HTTP 500".
  try {
    const cors = applyCors(req, res, { methods: 'POST, OPTIONS', credentials: true });
    if (cors) return cors;
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    if (req.body?.purpose === SOLANA_WALLET_ENROLLMENT_PURPOSE) return finishSolanaWalletEnrollment(req, res);

    // Tighter limit than init-otp — a correct code arrives on the first or
    // second try. Ten attempts per minute still lets real users recover
    // from typos without letting bots brute-force.
    const limited = rateLimit(req, res, {
      key: `verify-otp:${clientIp(req)}`,
      limit: 10,
      windowMs: 60_000,
    });
    if (limited) return;

    const body = req.body || {};
    const { otpId, suborgId, code, publicKey, email, encryptedOtpBundle, verificationToken, clientSignature } = body;
    const bodyEmailNorm = typeof email === 'string' && email.length > 0
      ? email.toLowerCase().trim()
      : null;
    const tournamentPilot = isWormTournamentTurnkeyPilot();
    if (
      typeof otpId !== 'string' || !otpId || otpId.length > 128 ||
      typeof suborgId !== 'string' || !UUID_RE.test(suborgId) ||
      (!tournamentPilot && (typeof code !== 'string' || !OTP_RE.test(code))) ||
      typeof publicKey !== 'string' || !PUBKEY_RE.test(publicKey) ||
      (email != null && typeof email !== 'string')
    ) {
      return res.status(400).json({ error: 'invalid_input' });
    }

    let tournamentAccount;
    let challenge;
    const completingLogin = verificationToken !== undefined || clientSignature !== undefined;
    if (tournamentPilot) {
      res.setHeader('Cache-Control', 'no-store');
      const { account, status, error } = resolveWormTournamentAccount(bodyEmailNorm);
      if (!account) return res.status(status).json({ error });
      if (code !== undefined || !/^0[23][a-f0-9]{64}$/.test(publicKey)
        || (completingLogin
          ? encryptedOtpBundle !== undefined || !validTournamentClientSignature(body)
          : typeof encryptedOtpBundle !== 'string' || !encryptedOtpBundle || encryptedOtpBundle.length > 8192)) {
        return res.status(400).json({ error: 'invalid_input' });
      }

      challenge = { email: account.email, otpId, suborgId };
      const binding = completingLogin ? { ...challenge, publicKey, verificationToken } : challenge;
      if (suborgId !== account.suborgId || !verifyWormTournamentOtpBinding(req, binding)) {
        return res.status(403).json({ error: 'tournament_otp_challenge_invalid' });
      }
      tournamentAccount = account;
    }

    const otpLimited = rateLimit(req, res, {
      key: `verify-otp-id:${otpId}`,
      limit: 8,
      windowMs: 10 * 60_000,
    });
    if (otpLimited) return;

    const suborgLimited = rateLimit(req, res, {
      key: `verify-otp-suborg:${suborgId}`,
      limit: 20,
      windowMs: 10 * 60_000,
    });
    if (suborgLimited) return;

    if (bodyEmailNorm) {
      const emailLimited = rateLimit(req, res, {
        key: `verify-otp-email:${bodyEmailNorm}`,
        limit: 20,
        windowMs: 10 * 60_000,
      });
      if (emailLimited) return;
    }

    let session;
    let verifiedEmail;
    if (tournamentAccount) {
      if (!completingLogin) {
        try {
          const issuedToken = await verifyTournamentOtp(tournamentAccount, { otpId, encryptedOtpBundle, publicKey });
          bindWormTournamentOtp(res, { ...challenge, publicKey, verificationToken: issuedToken });
          return res.status(200).json({ verificationToken: issuedToken });
        } catch (error) {
          if (error.status === 400 || error.status === 404) return res.status(400).json({ error: 'invalid_code' });
          console.error('[auth/verify-otp] tournament verify failed', { status: error.status });
          return res.status(502).json({ error: 'turnkey_unavailable' });
        }
      }
      try {
        session = await logInTournamentOtp(tournamentAccount, { verificationToken, publicKey, clientSignature });
        verifiedEmail = tournamentAccount.email;
      } catch (error) {
        console.error('[auth/verify-otp] tournament login failed', { status: error.status });
        return res.status(502).json({ error: 'session_failed' });
      }
    } else {
      let legacyToken;
      try {
        const result = await verifyOtp(otpId, code);
        legacyToken = result.verificationToken;
      } catch (e) {
        const msg = (e?.message || '').toLowerCase();
        if (msg.includes('invalid') || msg.includes('not_found') || msg.includes('expired')) {
          return res.status(400).json({ error: 'invalid_code' });
        }
        console.error('[auth/verify-otp] verifyOtp error', { message: e?.message, code: e?.code });
        return res.status(502).json({ error: 'turnkey_unavailable' });
      }

      try {
        const result = await otpLogin({ suborgId, verificationToken: legacyToken, publicKey });
        session = result.session;
      } catch (e) {
        console.error('[auth/verify-otp] otpLogin error', { message: e?.message, code: e?.code });
        return res.status(502).json({ error: 'session_failed' });
      }

      // Persist only the verified email, even if the request supplies another value.
      verifiedEmail = await getSuborgRootUserEmail(suborgId);
      if (bodyEmailNorm && verifiedEmail && bodyEmailNorm !== verifiedEmail) {
        console.warn('[auth/verify-otp] body email does not match Turnkey-verified email', { suborgId });
        return res.status(400).json({ error: 'email_mismatch' });
      }
    }
    const persistEmail = verifiedEmail;

    let username = null;
    let walletAddress = tournamentAccount?.walletAddress ?? null;
    try {
      await ensurePointsSchema(sql);

      // Pull the wallet address best-effort; don't block the login on it.
      walletAddress ??= await getSuborgWalletAddress(suborgId);

      const rows = await sql`
        INSERT INTO points_users (turnkey_sub_org_id, wallet_address, email)
        VALUES (${suborgId}, ${walletAddress}, ${persistEmail})
        ON CONFLICT (turnkey_sub_org_id) DO UPDATE
        SET wallet_address = COALESCE(points_users.wallet_address, EXCLUDED.wallet_address),
            email          = COALESCE(points_users.email, EXCLUDED.email)
        RETURNING username, wallet_address
      `;
      const profile = rows[0];
      if (tournamentAccount && profile?.wallet_address?.toLowerCase() !== tournamentAccount.walletAddress) {
        console.error('[auth/verify-otp] tournament wallet profile does not match enrolled wallet');
        return res.status(409).json({ error: 'session_failed' });
      }
      username = profile?.username || null;
      walletAddress = profile?.wallet_address || walletAddress;
    } catch (e) {
      console.error('[auth/verify-otp] db error', { message: e?.message, code: e?.code });
      return res.status(500).json({ error: 'db_unavailable', detail: e?.message?.slice(0, 240) || null });
    }

    let token;
    try {
      token = createSessionToken({
        suborgId,
        email: persistEmail,
        username,
      });
      setSessionCookie(res, token);
      if (tournamentPilot) clearWormTournamentOtp(res);
    } catch (e) {
      // createSessionToken throws when POINTS_SESSION_SECRET is missing or
      // too short. Surface a distinct error so the client can flag it as a
      // config issue rather than a generic failure.
      console.error('[auth/verify-otp] session token error', { message: e?.message });
      return res.status(500).json({
        error: 'session_config_missing',
        detail: 'POINTS_SESSION_SECRET is not configured on the server.',
      });
    }

    await capturePointsRiskEvent(sql, req, {
      res,
      username,
      accountId: suborgId,
      eventType: 'auth:verify_otp',
      metadata: {
        needsUsername: !username,
        hasWalletAddress: Boolean(walletAddress),
        emailVerified: Boolean(persistEmail),
      },
    });

    return res.status(200).json({
      ok: true,
      needsUsername: !username,
      suborgId,
      walletAddress,
      username,
      // We pass the Turnkey session JWT back to the client so it can store
      // the (privateKey, session) pair locally and optionally stamp its own
      // Turnkey calls later (e.g. if we ever add a real on-chain trade).
      session,
    });
  } catch (e) {
    // Last-resort catch so we always return JSON. If we got here, something
    // threw outside any of the inner try/catch blocks (e.g. a bad request
    // body that crashed JSON parsing, or an unexpected runtime error).
    console.error('[auth/verify-otp] unhandled error', {
      message: e?.message,
      code: e?.code,
      stack: e?.stack?.split('\n').slice(0, 5).join('\n'),
    });
    return res.status(500).json({
      error: 'server_error',
      detail: e?.message?.slice(0, 240) || null,
    });
  }
}

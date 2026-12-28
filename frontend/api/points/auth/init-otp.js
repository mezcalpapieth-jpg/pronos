/**
 * POST /api/points/auth/init-otp
 * Body: { email }
 *
 * Step 1 of the email-OTP login flow:
 *   1. Look up the Turnkey sub-organization for this email. New accounts
 *      are on the waitlist, so an unknown email never creates a wallet.
 *      While accounts are closed, existing ones get the same answer.
 *   2. Send a 6-digit code to the email.
 *   3. Return { otpId, suborgId } so the client can pass both back on verify.
 *
 * This endpoint is unauthenticated — anyone can request a code for any
 * email. We rate-limit by IP to make mass-email harvesting expensive.
 *
 * Error codes (short strings, never raw DB / Turnkey payloads):
 *   invalid_email      — email doesn't parse
 *   account_not_found  — no account that can sign in with this email
 *   turnkey_unavailable — SDK error; actual detail is server-logged
 *   rate_limited       — IP hit the request ceiling
 */

import { neon } from '@neondatabase/serverless';
import { applyCors } from '../../_lib/cors.js';
import { accountsOpen, canUseAccount } from '../../_lib/points-accounts.js';
import { findSuborg, sendOtp } from '../../_lib/turnkey.js';
import { rateLimit, clientIp } from '../../_lib/rate-limit.js';

const sql = neon(process.env.DATABASE_URL);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export default async function handler(req, res) {
  // Top-level try/catch guarantees JSON output — prevents "HTTP 500" from
  // reaching the UI when something throws outside the inner handlers.
  try {
    const cors = applyCors(req, res, { methods: 'POST, OPTIONS', credentials: true });
    if (cors) return cors;
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

    // 3 OTP requests per minute per IP is plenty for a real user who mistyped
    // their email once or twice. Beyond that it's abuse.
    const limited = rateLimit(req, res, {
      key: `init-otp:${clientIp(req)}`,
      limit: 3,
      windowMs: 60_000,
    });
    if (limited) return;

    const { email } = req.body || {};
    const normalizedEmail = normalizeEmail(email);
    if (!email || typeof email !== 'string' || !EMAIL_RE.test(normalizedEmail)) {
      return res.status(400).json({ error: 'invalid_email' });
    }

    const emailLimited = rateLimit(req, res, {
      key: `init-otp-email:${normalizedEmail}`,
      limit: 8,
      windowMs: 15 * 60_000,
    });
    if (emailLimited) return;

    try {
      const account = await findSuborg(normalizedEmail);
      if (!account) return res.status(404).json({ error: 'account_not_found' });
      const { suborgId } = account;
      if (!accountsOpen()) {
        const [user] = await sql`
          SELECT username FROM points_users WHERE turnkey_sub_org_id = ${suborgId} LIMIT 1
        `;
        if (!canUseAccount(req, user?.username)) {
          return res.status(404).json({ error: 'account_not_found' });
        }
      }
      const { otpId } = await sendOtp(normalizedEmail);
      return res.status(200).json({ otpId, suborgId });
    } catch (e) {
      // Keep provider diagnostics in server logs.
      const turnkeyError = e?.response?.data || e?.cause || null;
      console.error('[auth/init-otp] failed', {
        message: e?.message,
        code: e?.code,
        turnkeyError,
        stack: e?.stack?.split('\n').slice(0, 5).join('\n'),
      });
      // Use short hints for known configuration errors.
      let hint = null;
      const msg = (e?.message || '').toLowerCase();
      if (msg.includes('not configured')) hint = 'env_vars_missing';
      else if (msg.includes('invalid') && msg.includes('key')) hint = 'invalid_api_key';
      else if (msg.includes('organization')) hint = 'org_not_found';
      return res.status(502).json({
        error: 'turnkey_unavailable',
        hint,
      });
    }
  } catch (e) {
    console.error('[auth/init-otp] unhandled error', {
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

/**
 * GET /api/points/auth/me
 *
 * Returns the current authenticated user + balance. Used by the client
 * to hydrate auth state on page load and after refresh.
 *
 * Response:
 *   {
 *     authenticated: true, suborgId, username, email, walletAddress, balance,
 *     displayName, profileImageUrl, phoneNumber, reviewStatus, phoneRequired, apiBlockedAt
 *   }
 *   or
 *   { authenticated: false }
 *
 * Never 401s — an unauthenticated caller just gets `authenticated: false`.
 * The client uses this to decide whether to show the login modal.
 */

import { neon } from '@neondatabase/serverless';
import { applyCors } from '../../_lib/cors.js';
import { ensurePointsSchema } from '../../_lib/points-schema.js';
import { readSession, WORM_TOURNAMENT_SESSION_AUDIENCE } from '../../_lib/session.js';
import { ensurePointsRiskDevice, capturePointsRiskEvent } from '../../_lib/points-risk.js';
import { resolveWormTournamentAccount } from '../../_lib/worm-tournament-turnkey-auth.js';

const sql = neon(process.env.DATABASE_READ_URL || process.env.DATABASE_URL);
const schemaSql = neon(process.env.DATABASE_URL);

export default async function handler(req, res) {
  // Top-level try/catch: /auth/me runs on every page load, so a raw 500
  // here would cripple the whole app. Always return JSON.
  try {
    const cors = applyCors(req, res, { methods: 'GET, OPTIONS', credentials: true });
    if (cors) return cors;
    if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });

    res.setHeader('Cache-Control', 'private, no-store');
    const device = ensurePointsRiskDevice(req, res);
    let session = null;
    try {
      session = readSession(req, res);
    } catch (sessionErr) {
      // readSession throws when POINTS_SESSION_SECRET is missing — fall
      // through as unauthenticated so the UI still renders instead of
      // crashing on bootstrap.
      console.error('[auth/me] session verify error', { message: sessionErr?.message });
      return res.status(200).json({ authenticated: false });
    }
    if (!session) {
      return res.status(200).json({ authenticated: false });
    }
    const tournamentAccount = session.aud === WORM_TOURNAMENT_SESSION_AUDIENCE
      ? resolveWormTournamentAccount(session.email).account
      : null;
    if (session.aud === WORM_TOURNAMENT_SESSION_AUDIENCE && tournamentAccount?.suborgId !== session.sub) {
      return res.status(200).json({ authenticated: false });
    }

    try {
      await ensurePointsSchema(schemaSql);
      const rows = await sql`
        SELECT u.turnkey_sub_org_id, u.wallet_address, u.username, u.email,
               u.display_name, u.profile_image_url, u.phone_number,
               u.api_blocked_at,
               COALESCE(r.status, 'clear') AS review_status,
               COALESCE(b.balance, 0) AS balance
        FROM points_users u
        LEFT JOIN points_balances b ON b.username = u.username
        LEFT JOIN points_account_reviews r ON LOWER(r.username) = LOWER(u.username)
        WHERE u.turnkey_sub_org_id = ${session.sub}
        LIMIT 1
      `;
      if (rows.length === 0) {
        // Session cookie references a sub-org we don't have a row for
        // (likely a manual DB edit). Treat as unauthenticated.
        return res.status(200).json({ authenticated: false });
      }
      const r = rows[0];
      if (device.issued) {
        await capturePointsRiskEvent(schemaSql, req, {
          res, username: r.username, accountId: session.sub, eventType: 'auth:device_seen',
        });
      }
      const reviewStatus = r.review_status || 'clear';
      return res.status(200).json({
        authenticated: true,
        suborgId: r.turnkey_sub_org_id,
        username: r.username,
        email: r.email || session.email || null,
        displayName: r.display_name || null,
        profileImageUrl: r.profile_image_url || null,
        phoneNumber: r.phone_number || null,
        reviewStatus,
        phoneRequired: reviewStatus === 'phone_required',
        apiBlockedAt: r.api_blocked_at || null,
        walletAddress: r.wallet_address,
        ...(tournamentAccount && { solanaAddress: tournamentAccount.solanaAddress }),
        balance: Number(r.balance || 0),
        needsUsername: !r.username,
      });
    } catch (e) {
      console.error('[auth/me] db error', { message: e?.message, code: e?.code });
      return res.status(500).json({ error: 'db_unavailable', detail: e?.message?.slice(0, 240) || null });
    }
  } catch (e) {
    console.error('[auth/me] unhandled error', {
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

/**
 * Who can use an account while Pronos only runs a waitlist.
 *
 * Accounts are closed on every Vercel deploy unless POINTS_ACCOUNTS_OPEN is
 * 'true'. While closed, existing users keep their data but can't sign in or
 * use a session they already had. Two groups still can: the admin team, and
 * people who entered the password-protected MVP, which shares this login.
 */
import { readCookie, verifyMvpAccessCookie } from './mvp-access-gate.js';

export function pointsAdminUsernames() {
  // Local dev keeps a "mezcal,frmm,alex" fallback for convenience.
  // Vercel deploys require POINTS_ADMIN_USERNAMES to be set explicitly;
  // an empty list means "no one" — safe default.
  const fallback = process.env.VERCEL_ENV ? '' : 'mezcal,frmm,alex';
  return (process.env.POINTS_ADMIN_USERNAMES || fallback)
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminUsername(username) {
  if (!username) return false;
  return pointsAdminUsernames().includes(String(username).toLowerCase());
}

export function accountsOpen() {
  return !process.env.VERCEL_ENV || process.env.POINTS_ACCOUNTS_OPEN === 'true';
}

export function canUseAccount(req, username) {
  return accountsOpen()
    || isAdminUsername(username)
    || verifyMvpAccessCookie(readCookie(req?.headers));
}

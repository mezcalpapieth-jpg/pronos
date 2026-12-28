/**
 * Admin guard for points-app endpoints.
 *
 * Reads the session cookie (same one used by /api/points/auth/me) and
 * verifies that the caller's username is in POINTS_ADMIN_USERNAMES env
 * var (comma-separated list, case-insensitive). Responds 401/403
 * automatically and returns the session claims on success.
 */
import { isAdminUsername, pointsAdminUsernames } from './points-accounts.js';
import { readSession } from './session.js';

export { isAdminUsername, pointsAdminUsernames };

export function requirePointsAdmin(req, res) {
  const session = readSession(req, res);
  if (!session) {
    res.status(401).json({ error: 'not_authenticated' });
    return null;
  }
  if (!session.username) {
    res.status(403).json({ error: 'username_required' });
    return null;
  }
  if (!isAdminUsername(session.username)) {
    res.status(403).json({ error: 'not_admin' });
    return null;
  }
  return session;
}

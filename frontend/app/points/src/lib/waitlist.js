import { postJson } from './pointsApi.js';

const JOINED_KEY = 'pronos-points-waitlist-joined';

// Pages people reach without wanting to use Pronos: legal text (linked from
// the form itself), the investor material, and the team's own entrance.
const OPEN_PATH = /^\/(admin|deck|investors|privacy|terms)(\/|$)/;

export function hasJoinedWaitlist() {
  try {
    return localStorage.getItem(JOINED_KEY) === '1';
  } catch {
    return false;
  }
}

export function needsWaitlist(pathname) {
  return !OPEN_PATH.test(pathname);
}

// Which campaign brought this visitor: an explicit utm_source, a creator's
// /r/<username> link, or one of the ?p= social links.
export function waitlistSource(pathname, search, publicitySource) {
  const utm = new URLSearchParams(search).get('utm_source');
  if (utm) return utm;
  const referrer = pathname.match(/\/r\/([a-z0-9_]+)\/?$/i)?.[1];
  if (referrer) return `ref-${referrer}`;
  return publicitySource || '';
}

// What "Invita a un amigo" shares. The source shows up on the waitlist, so we
// can tell how many people came from an invitation.
export function inviteLinks(message, origin = window.location.origin) {
  const url = `${origin}/points/?utm_source=invitacion`;
  return { url, whatsapp: `https://wa.me/?text=${encodeURIComponent(`${message} ${url}`)}` };
}

export async function joinWaitlist(email, source, language) {
  await postJson('/api/waitlist', { email, source, language });
  try {
    localStorage.setItem(JOINED_KEY, '1');
  } catch { /* storage blocked: the visitor stays joined until reload */ }
}

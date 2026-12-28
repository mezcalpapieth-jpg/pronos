import { neon } from '@neondatabase/serverless';
import { applyCors } from './_lib/cors.js';
import { sendWaitlistEmail } from './_lib/waitlist-email.js';
import { rateLimit, clientIp } from './_lib/rate-limit.js';

const sql = neon(process.env.DATABASE_URL);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SOURCE_RE = /^[a-z0-9_.-]{1,64}$/;

// Everyone who already had an account joins the waitlist too, without an email.
// It runs once, on the live site only: after that, people who ask to leave the
// list stay off it.
async function addExistingUsers() {
  if (process.env.VERCEL_ENV !== 'production') return;
  const added = await sql`
    INSERT INTO waitlist (email, source)
    SELECT DISTINCT LOWER(TRIM(email)), 'usuario'
    FROM points_users
    WHERE email LIKE '%_@_%'
      AND NOT EXISTS (SELECT 1 FROM waitlist WHERE source = 'usuario')
    ON CONFLICT (email) DO NOTHING
    RETURNING id
  `;
  if (added.length) console.info('[waitlist] existing users added', { count: added.length });
}

let tableReady = null;
function ensureWaitlistTable() {
  tableReady ??= sql`
    CREATE TABLE IF NOT EXISTS waitlist (
      id              SERIAL PRIMARY KEY,
      email           TEXT NOT NULL UNIQUE,
      name            TEXT,
      source          TEXT DEFAULT 'landing',
      email_sent      BOOLEAN DEFAULT FALSE,
      created_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `.then(addExistingUsers).catch((e) => { tableReady = null; throw e; });
  return tableReady;
}

export default async function handler(req, res) {
  const cors = applyCors(req, res, { methods: 'GET, POST, OPTIONS' });
  if (cors) return cors;

  // GET /api/waitlist — view all signups. Requires the migrate key, passed
  // via Authorization: Bearer (preferred) or legacy ?key= query param.
  if (req.method === 'GET') {
    const expected = process.env.MIGRATE_KEY;
    if (!expected) {
      return res.status(500).json({ error: 'Waitlist admin not configured' });
    }
    const authHeader = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const provided = authHeader ? authHeader[1] : req.query.key;
    if (provided !== expected) {
      return res.status(403).json({ error: 'Invalid key' });
    }
    try {
      await ensureWaitlistTable();
      const rows = await sql`SELECT id, email, name, source, email_sent, created_at FROM waitlist ORDER BY created_at DESC`;
      return res.status(200).json({ total: rows.length, signups: rows });
    } catch (e) {
      console.error('waitlist GET error:', { message: e.message, code: e.code });
      return res.status(500).json({ error: 'Error interno' });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST only' });
  }

  // The app asks for this once per visitor, and visitors on one event Wi-Fi
  // or mobile carrier share an IP, so leave room for a crowd.
  const limited = rateLimit(req, res, {
    key: `waitlist:${clientIp(req)}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (limited) return;

  const { email, source, language } = req.body || {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (normalizedEmail.length > 254 || !EMAIL_RE.test(normalizedEmail)) {
    return res.status(400).json({ error: 'invalid_email' });
  }
  const normalizedSource = String(source || '').trim().toLowerCase();

  try {
    await ensureWaitlistTable();
    const added = await sql`
      INSERT INTO waitlist (email, source)
      SELECT ${normalizedEmail}::text, ${SOURCE_RE.test(normalizedSource) ? normalizedSource : 'landing'}::text
      WHERE NOT EXISTS (SELECT 1 FROM points_users WHERE LOWER(email) = ${normalizedEmail}::text)
      ON CONFLICT (email) DO NOTHING
      RETURNING id
    `;
    if (added.length && await sendWaitlistEmail(normalizedEmail, language)) {
      await sql`UPDATE waitlist SET email_sent = TRUE WHERE id = ${added[0].id}`;
    }
    // People who already had an account aren't added again. Same answer for
    // new and known emails, so it can't be used to look up who is on the list.
    return res.status(200).json({ ok: true });
  } catch (e) {
    // Log internals server-side; don't leak them to the client.
    console.error('waitlist POST error:', { message: e.message, code: e.code });
    return res.status(500).json({ error: 'server_error' });
  }
}

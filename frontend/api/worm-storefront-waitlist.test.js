import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { sendWormStorefrontWelcomeEmail } from './_lib/worm-storefront-email.js';
import { createWormStorefrontWaitlist } from './worm-storefront-waitlist.js';

const env = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'codex/worm-storefront-preview',
  WORM_STOREFRONT_DATABASE_URL: 'postgresql://test:test@ep-storefront.neon.tech/preview',
};

async function call(handler, options = {}) {
  const headers = {};
  const res = {
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    json(body) { this.body = body; },
  };
  await handler({ method: options.method ?? 'GET', body: options.body, headers: {
    'content-type': 'application/json', host: 'preview.example', ...options.headers,
  } }, res);
  return { status: res.statusCode, body: res.body, headers };
}

const production = { ...env, VERCEL_ENV: 'production', WORM_STOREFRONT_PRODUCTION_ENABLED: 'true' };
const schema = await readFile(new URL('../ops/worm-storefront-waitlist.sql', import.meta.url), 'utf8');

async function openWaitlistDatabase(t, initialSql = '') {
  const db = new PGlite();
  t.after(() => db.close());
  if (initialSql) await db.exec(initialSql);
  await db.exec(schema);
  const sqlFor = () => ({ query: async (statement, params) => (await db.query(statement, params)).rows });
  return { db, sqlFor };
}

async function checkWaitlist(t, environment) {
  const { db, sqlFor } = await openWaitlistDatabase(t);
  const sendWelcomeEmail = t.mock.fn(async () => true);
  const handler = createWormStorefrontWaitlist({ env: environment, sqlFor,
    sendWelcomeEmail,
  });
  assert.deepEqual((await call(handler)).body, { joined: false });
  const first = await call(handler, { method: 'POST', body: {
    email: '  Test@Example.invalid ', source: ' Refer-A-Friend ', language: 'en',
  } });
  const second = await call(handler, { method: 'POST', body: {
    email: 'test@example.invalid', source: 'different-campaign', language: 'es',
  } });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true });
  assert.deepEqual(second.body, first.body);
  assert.equal(first.headers['cache-control'], 'private, no-store');
  assert.match(first.headers['set-cookie'], /HttpOnly; SameSite=Lax; Secure$/);
  const cookie = first.headers['set-cookie'].split(';')[0];
  assert.deepEqual((await call(handler, { headers: { cookie } })).body, { joined: true });
  assert.deepEqual((await call(handler, { headers: { cookie: `${cookie}=invalid` } })).body, { joined: false });
  assert.equal((await call(handler, { method: 'POST', body: { email: 'invalid' } })).status, 400);
  assert.equal((await call(handler, { method: 'POST', body: { email: 'test@example.invalid' }, headers: { origin: 'https://other.example' } })).status, 403);
  assert.equal((await call(handler, { method: 'DELETE' })).status, 405);
  assert.equal(sendWelcomeEmail.mock.callCount(), 0);
  const rows = await db.query('SELECT email, source, language, email_sent FROM public.worm_storefront_waitlist');
  assert.deepEqual(rows.rows, [{ email: 'test@example.invalid', source: 'refer-a-friend', language: 'en', email_sent: false }]);
}

test('Preview waitlist deduplicates emails and keeps guest sessions private', t => checkWaitlist(t, env));
test('Production waitlist saves signups with email off by default', t => checkWaitlist(t, {
  ...production, RESEND_API_KEY: 'shared-test-key',
}));

test('a pinned database target rejects a different database before connecting', async () => {
  let databaseOpened = false;
  const handler = createWormStorefrontWaitlist({
    env: { ...production, WORM_STOREFRONT_NEON_TARGET: 'ep-storefront.neon.tech/storefront' },
    sqlFor: () => { databaseOpened = true; },
  });
  const response = await call(handler);
  assert.equal(response.status, 503);
  assert.equal(databaseOpened, false);
});

test('a pinned database target accepts the matching pooled Neon endpoint', t => checkWaitlist(t, {
  ...production,
  WORM_STOREFRONT_DATABASE_URL: 'postgresql://test:test@ep-storefront-pooler.neon.tech/preview',
  WORM_STOREFRONT_NEON_TARGET: 'ep-storefront.neon.tech/preview',
}));

test('the additive schema preserves existing signups when repeated', async t => {
  const { db } = await openWaitlistDatabase(t, `
    CREATE TABLE public.worm_storefront_waitlist (email text PRIMARY KEY, created_at timestamptz NOT NULL);
    INSERT INTO public.worm_storefront_waitlist VALUES ('existing@example.invalid', '2026-01-02T03:00:00Z');
  `);
  await db.exec(schema);
  const { rows } = await db.query('SELECT email, source, language, email_sent, created_at FROM public.worm_storefront_waitlist');
  assert.deepEqual(rows, [{ email: 'existing@example.invalid', source: 'direct', language: 'es',
    email_sent: false, created_at: new Date('2026-01-02T03:00:00Z'),
  }]);
});

test('only the authorized preview address receives one welcome across concurrent submissions', async t => {
  const { db, sqlFor } = await openWaitlistDatabase(t);
  const mailSettings = {
    WORM_STOREFRONT_PREVIEW_EMAIL_ENABLED: 'true',
    WORM_STOREFRONT_PREVIEW_EMAIL_TO: ' Test@Example.invalid ',
    WORM_STOREFRONT_RESEND_API_KEY: 'test-key',
  };
  const deliveries = [];
  const sendWelcomeEmail = async (email, language) => {
    deliveries.push({ email, language });
    return true;
  };
  const preview = createWormStorefrontWaitlist({ env: { ...env, ...mailSettings,
    WORM_STOREFRONT_PRODUCTION_EMAIL_ENABLED: 'true',
  }, sqlFor, sendWelcomeEmail });
  const live = createWormStorefrontWaitlist({ env: { ...production, ...mailSettings,
    WORM_STOREFRONT_PREVIEW_EMAIL_TO: 'production@example.invalid',
  }, sqlFor, sendWelcomeEmail });
  const join = email => ({ method: 'POST', body: { email, lang: 'en' } });
  const responses = await Promise.all([
    call(preview, join('test@example.invalid')),
    call(preview, join('Test@example.invalid')),
    call(preview, join('other@example.invalid')),
    call(live, join('production@example.invalid')),
  ]);
  assert.ok(responses.every(response => response.status === 200));
  assert.deepEqual(deliveries, [{ email: 'test@example.invalid', language: 'en' }]);
  const { rows } = await db.query('SELECT email FROM public.worm_storefront_waitlist WHERE email_sent');
  assert.deepEqual(rows, [{ email: 'test@example.invalid' }]);
});

test('the project Resend key is available only with explicit Preview opt-in', async t => {
  const { db, sqlFor } = await openWaitlistDatabase(t);
  const options = {
    ...env, WORM_STOREFRONT_PREVIEW_EMAIL_ENABLED: 'true', RESEND_API_KEY: 'shared-test-key',
  };
  const deliveries = [];
  const sendWelcomeEmail = async (email, language, { key }) => {
    deliveries.push({ email, language, key });
    return true;
  };
  const signup = async (email, overrides = {}) => {
    const handler = createWormStorefrontWaitlist({ env: {
      ...options, WORM_STOREFRONT_PREVIEW_EMAIL_TO: email, ...overrides,
    }, sqlFor, sendWelcomeEmail });
    return call(handler, { method: 'POST', body: { email, language: 'es' } });
  };
  assert.equal((await signup('disabled@example.invalid')).status, 200);
  assert.equal((await signup('enabled@example.invalid', {
    WORM_STOREFRONT_PREVIEW_USE_PROJECT_RESEND: 'true',
  })).status, 200);
  assert.equal((await signup('production@example.invalid', {
    ...production, WORM_STOREFRONT_PREVIEW_USE_PROJECT_RESEND: 'true',
  })).status, 200);
  assert.deepEqual(deliveries, [{ email: 'enabled@example.invalid', language: 'es', key: 'shared-test-key' }]);
  const { rows } = await db.query('SELECT email FROM public.worm_storefront_waitlist WHERE email_sent');
  assert.deepEqual(rows, [{ email: 'enabled@example.invalid' }]);
});

test('opted-in Production uses the project Resend key once per new signup', async t => {
  const { db, sqlFor } = await openWaitlistDatabase(t);
  await db.query(`INSERT INTO public.worm_storefront_waitlist (email) VALUES ('existing@example.invalid')`);
  const deliveries = [];
  const handler = createWormStorefrontWaitlist({ env: { ...production,
    VERCEL_GIT_COMMIT_REF: 'worm-waitlist',
    WORM_STOREFRONT_PRODUCTION_EMAIL_ENABLED: 'true',
    RESEND_API_KEY: 'shared-test-key',
  }, sqlFor, sendWelcomeEmail: async (email, language, { key }) => {
    deliveries.push({ email, language, key });
    return true;
  } });
  const join = email => call(handler, { method: 'POST', body: { email, language: 'es' } });
  const responses = await Promise.all([
    join('new@example.invalid'), join('New@example.invalid'), join('existing@example.invalid'),
  ]);
  assert.ok(responses.every(response => response.status === 200));
  assert.deepEqual(deliveries, [{ email: 'new@example.invalid', language: 'es', key: 'shared-test-key' }]);
  const { rows } = await db.query('SELECT email FROM public.worm_storefront_waitlist WHERE email_sent');
  assert.deepEqual(rows, [{ email: 'new@example.invalid' }]);
});

test('welcome failure still creates a guest session and is not retried on duplicate signup', async t => {
  const { db, sqlFor } = await openWaitlistDatabase(t);
  let attempts = 0;
  t.mock.method(console, 'error', () => {});
  const handler = createWormStorefrontWaitlist({ env: { ...env,
    WORM_STOREFRONT_PREVIEW_EMAIL_ENABLED: 'true',
    WORM_STOREFRONT_PREVIEW_EMAIL_TO: 'test@example.invalid',
    WORM_STOREFRONT_RESEND_API_KEY: 'test-key',
  }, sqlFor, sendWelcomeEmail: async () => { attempts++; throw new Error('test timeout'); } });
  const signup = { method: 'POST', body: { email: 'test@example.invalid', source: '<script>', language: 'fr' } };
  for (const response of [await call(handler, signup), await call(handler, signup)]) {
    assert.equal(response.status, 200);
    assert.ok(response.headers['set-cookie']);
  }
  assert.equal(attempts, 1);
  const { rows } = await db.query('SELECT source, language, email_sent FROM public.worm_storefront_waitlist');
  assert.deepEqual(rows, [{ source: 'direct', language: 'es', email_sent: false }]);
});

test('welcome sends bilingual copy and checks for a Resend acceptance ID', async () => {
  const requests = [];
  const send = async (url, options) => {
    requests.push({ url, options });
    return Response.json(requests.length === 1 ? { id: 'testing' } : {});
  };
  const email = 'test@example.invalid';
  assert.equal(await sendWormStorefrontWelcomeEmail(email, 'en', { key: 'test-key', send }), true);
  assert.equal(await sendWormStorefrontWelcomeEmail(email, 'es', { key: 'test-key', send }), false);
  const [english, spanish] = requests.map(({ options }) => JSON.parse(options.body));
  assert.deepEqual(english.to, [email]);
  assert.match(english.html, /You’re on the waitlist/);
  assert.match(spanish.html, /¡Ya estás en la waitlist!/);
  for (const message of [english, spanish]) {
    assert.match(message.html, /href="https:\/\/pronos\.io\/"/);
    assert.doesNotMatch(message.html, /<img|pronos\.io\/points/);
  }
  const [original, repeated] = requests.map(({ options }) => options.headers['Idempotency-Key']);
  assert.match(original, /^worm-storefront-welcome\/[0-9a-f]{64}$/);
  assert.equal(original, repeated);
});

test('waitlist rejects an inherited database or production without the release branch and opt-in', async () => {
  const sqlFor = () => assert.fail('must not open a database when release guards fail');
  const shared = createWormStorefrontWaitlist({ env: {
    ...env, DATABASE_URL: 'postgresql://other:other@ep-storefront-pooler.neon.tech/preview',
  }, sqlFor });
  assert.equal((await call(shared)).status, 503);
  for (const overrides of [
    { WORM_STOREFRONT_PRODUCTION_ENABLED: 'false' },
    { VERCEL_GIT_COMMIT_REF: 'worm-waitlist', WORM_STOREFRONT_PRODUCTION_ENABLED: undefined },
    { VERCEL_GIT_COMMIT_REF: 'pointbreak' },
  ]) {
    const disabled = createWormStorefrontWaitlist({ env: { ...production, ...overrides }, sqlFor });
    assert.equal((await call(disabled)).status, 404);
  }
});

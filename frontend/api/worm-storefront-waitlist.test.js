import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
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

async function checkWaitlist(t, environment) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../ops/worm-storefront-waitlist.sql', import.meta.url), 'utf8'));
  const sqlFor = () => ({ query: async (statement, params) => (await db.query(statement, params)).rows });
  const handler = createWormStorefrontWaitlist({ env: environment, sqlFor });
  assert.deepEqual((await call(handler)).body, { joined: false });
  const first = await call(handler, { method: 'POST', body: { email: '  Test@Example.invalid ' } });
  const second = await call(handler, { method: 'POST', body: { email: 'test@example.invalid' } });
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
  const rows = await db.query('SELECT email FROM public.worm_storefront_waitlist');
  assert.deepEqual(rows.rows, [{ email: 'test@example.invalid' }]);
}

test('Preview waitlist deduplicates emails and keeps guest sessions private', t => checkWaitlist(t, env));
test('Production waitlist applies the same email and session rules', t => checkWaitlist(t, production));

test('waitlist rejects an inherited database or production without the release branch and opt-in', async () => {
  const sqlFor = () => assert.fail('must not open a database when release guards fail');
  const shared = createWormStorefrontWaitlist({ env: {
    ...env, DATABASE_URL: 'postgresql://other:other@ep-storefront-pooler.neon.tech/preview',
  }, sqlFor });
  assert.equal((await call(shared)).status, 503);
  for (const overrides of [
    { WORM_STOREFRONT_PRODUCTION_ENABLED: 'false' },
    { VERCEL_GIT_COMMIT_REF: 'pointbreak' },
  ]) {
    const disabled = createWormStorefrontWaitlist({ env: { ...production, ...overrides }, sqlFor });
    assert.equal((await call(disabled)).status, 404);
  }
});

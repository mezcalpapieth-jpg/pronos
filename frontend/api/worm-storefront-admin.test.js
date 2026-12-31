import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { getWormFeaturedFeed } from './_lib/worm-featured-feed.js';
import { wormFeaturedKey } from './_lib/worm-featured.js';
import { getWormEvent, getWormMarket } from './_lib/worm-public.js';
import { createWormStorefrontFeaturedPins } from './_lib/worm-storefront-admin-data.js';
import { createWormStorefrontAdmin } from './worm-storefront-admin.js';

const env = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'codex/worm-storefront-preview',
  WORM_STOREFRONT_DATABASE_URL: 'postgresql://test:test@ep-storefront.neon.tech/preview',
  DATABASE_URL: 'postgresql://test:test@ep-legacy.neon.tech/points',
  WORM_STOREFRONT_ADMIN_PASSWORD: 'fixture-password',
};
const STAFF_EMAIL = 'staff@example.invalid';
const STAFF_SUBORG = 'b7d76c59-b9fe-44cf-8f33-e804cd47eb79';
const MARKET_ID = '4'.repeat(43);
const CLOSED_MARKET_ID = '5'.repeat(43);
const EVENT_ID = '6'.repeat(43);
const MARKET_TITLE = 'Will the city council approve the project?';
const EVENT_TITLE = 'City council projects';
const HOST = 'preview.example';
const now = () => Date.parse('2026-01-02T03:00:00Z');

const schema = await Promise.all(['cache', 'waitlist', 'admin'].map(name =>
  readFile(new URL(`../ops/worm-storefront-${name}.sql`, import.meta.url), 'utf8')));

async function setup(t, { verifyProof = async () => {}, ip, clock = now } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of schema) await db.exec(migration);
  await db.query(`INSERT INTO public.worm_storefront_admin_staff (email, turnkey_sub_org_id) VALUES ($1, $2)`,
    [STAFF_EMAIL, STAFF_SUBORG]);

  const providerCalls = [];
  const sqlFor = target => {
    assert.equal(target, env.WORM_STOREFRONT_DATABASE_URL);
    return { query: async (statement, params) => (await db.query(statement, params)).rows };
  };
  const auth = {
    async start(email, suborgId) {
      providerCalls.push({ type: 'start', email, suborgId });
      return { otpId: 'fixture-otp-id' };
    },
    async verify(otpId, code) {
      providerCalls.push({ type: 'verify', otpId, code });
      await verifyProof(code);
    },
  };
  const event = { condition_id: EVENT_ID, title: EVENT_TITLE, category: 'politics' };
  function market(id) {
    return {
      condition_id: id, title: MARKET_TITLE, category: 'politics', state: id === MARKET_ID ? 'open' : 'closed',
      resolution_date: Math.floor(now() / 1000) + 3600,
      config: { kind: 'orderbook', taker_fee_rate: '0.05' },
      outcomes: [{ is_yes: true, text: 'Sí' }, { is_yes: false, text: 'No' }],
      event,
    };
  }
  const fetchImpl = async (target, options) => {
    const url = new URL(target);
    providerCalls.push({ type: 'fetch', origin: url.origin, path: url.pathname, method: options?.method ?? 'GET' });
    if (url.pathname === '/search/') {
      assert.equal(url.searchParams.get('q'), 'council');
      assert.equal(url.searchParams.get('category'), 'politics');
      assert.equal(url.searchParams.get('tag'), url.searchParams.get('limit') === '50' ? 'congress' : null);
      const kind = url.searchParams.get('result_type');
      const summary = kind === 'event' ? { ...event, markets: [market(MARKET_ID)] } : market(MARKET_ID);
      return Response.json({ data: [{ result_type: kind, summary }], meta: { next_cursor: 'next-page' } });
    }
    if (url.pathname === `/events/${EVENT_ID}/`) return Response.json({ data: { ...event, markets: [market(MARKET_ID)] } });
    const id = url.pathname.split('/')[2];
    assert.ok([MARKET_ID, CLOSED_MARKET_ID].includes(id));
    return Response.json({ data: market(id) });
  };
  const handler = createWormStorefrontAdmin({ env, auth, sqlFor, fetchImpl, now: clock });
  const lockedRequest = options => request(handler, { ip, ...options });
  const unlock = await lockedRequest({ body: { action: 'unlock', password: env.WORM_STOREFRONT_ADMIN_PASSWORD } });
  assert.equal(unlock.status, 200);
  const accessCookie = unlock.headers['set-cookie'];
  const accessPair = accessCookie.split(';')[0];
  return {
    db, providerCalls, lockedRequest, accessCookie, fetchImpl, sqlFor,
    request: (options = {}) => lockedRequest({ ...options, cookie: [accessPair, options.cookie].filter(Boolean).join('; ') }),
  };
}

async function request(handler, { body, cookie, headers = {}, ip = '192.0.2.1', query = {} } = {}) {
  const responseHeaders = {};
  const res = {
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { responseHeaders[name.toLowerCase()] = value; },
    json(payload) { this.body = payload; },
  };
  await handler({ method: body ? 'POST' : 'GET', query, body, headers: {
    'content-type': 'application/json', host: HOST, origin: `https://${HOST}`, 'x-real-ip': ip, cookie, ...headers,
  } }, res);
  return { status: res.statusCode, body: res.body, headers: responseHeaders };
}

const startRequest = email => ({ body: { action: 'start', email } });
const verifyRequest = (challenge, code = '012345') => ({
  body: { action: 'verify', challenge, code },
});

async function signIn(request) {
  const started = await request(startRequest(' STAFF@Example.invalid '));
  assert.equal(started.status, 200);
  assert.equal(started.body.ok, true);
  assert.match(started.body.challenge, /^[\w-]{43}$/);
  const verified = await request(verifyRequest(started.body.challenge));
  assert.equal(verified.status, 200);
  assert.deepEqual(verified.body, { ok: true });
  assert.match(verified.headers['set-cookie'], /; Path=\/api\/worm-storefront-admin; Max-Age=28800; HttpOnly; SameSite=Lax; Secure$/);
  return { challenge: started.body.challenge, cookie: verified.headers['set-cookie'].split(';')[0] };
}

test('password gate protects OTP and admin API, and rejects wrong, tampered, and expired credentials', async t => {
  let time = now();
  const { lockedRequest, accessCookie, providerCalls } = await setup(t, { ip: '192.0.2.7', clock: () => time });
  const locked = await lockedRequest();
  assert.deepEqual(locked.body, { authenticated: false, passwordRequired: true });
  for (const options of [startRequest(STAFF_EMAIL), verifyRequest('a'.repeat(43)), { query: { view: 'waitlist' } },
    { query: { view: 'markets', kind: 'event' } }, { body: { action: 'pin', marketId: MARKET_ID } },
    { body: { action: 'feature', kind: 'event', id: EVENT_ID, featured: true } }]) {
    const response = await lockedRequest(options);
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: 'admin_password_required' });
  }
  const wrong = await lockedRequest({ body: { action: 'unlock', password: 'wrong-password' } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, { error: 'invalid_admin_password' });
  assert.equal(wrong.headers['set-cookie'], undefined);
  assert.match(accessCookie, /^pronos_storefront_staff_access=\d+\.[\w-]{43}; Path=\/api\/worm-storefront-admin; Max-Age=28800; HttpOnly; SameSite=Lax; Secure$/);
  const cookie = accessCookie.split(';')[0];
  const invalid = await lockedRequest({ cookie: cookie.replace(/.$/, last => last === 'A' ? 'B' : 'A') });
  assert.equal(invalid.body.passwordRequired, true);
  assert.equal((await lockedRequest({ cookie })).body.passwordRequired, false);
  time += 8 * 60 * 60 * 1000;
  assert.equal((await lockedRequest({ cookie })).body.passwordRequired, true);
  assert.deepEqual(providerCalls, []);
});

test('guests and disabled staff cannot reach admin data, mutate pins, or invoke providers', async t => {
  const { db, providerCalls, request } = await setup(t, { ip: '192.0.2.2' });
  await db.query('UPDATE public.worm_storefront_admin_staff SET enabled = false');
  assert.deepEqual((await request()).body, { authenticated: false, passwordRequired: false });
  for (const view of ['waitlist', 'pins', 'markets']) {
    const response = await request({ query: { view }, cookie: `pronos_storefront_waitlist=${'a'.repeat(43)}` });
    assert.equal(response.status, 401);
    assert.equal(response.headers['cache-control'], 'private, no-store');
    assert.deepEqual(response.body, { error: 'admin_required' });
  }
  for (const action of ['pin', 'unpin']) {
    assert.equal((await request({ body: { action, marketId: MARKET_ID } })).status, 401);
  }
  assert.equal((await request({ body: { action: 'feature', kind: 'event', id: EVENT_ID, featured: true } })).status, 401);
  for (const email of [STAFF_EMAIL, 'unknown@example.invalid']) {
    const denied = await request(startRequest(email));
    assert.equal(denied.status, 403);
    assert.deepEqual(denied.body, { error: 'admin_not_allowed' });
  }
  assert.equal((await request(verifyRequest('a'.repeat(43)))).status, 401);
  assert.equal((await request({ ...startRequest(STAFF_EMAIL), headers: { origin: 'https://other.example' } })).status, 403);
  assert.deepEqual(providerCalls, []);
  assert.deepEqual((await db.query('SELECT market_id FROM public.worm_storefront_pins')).rows, []);
});

test('Turnkey proof creates one hashed staff session, rejects replay, and logs out', async t => {
  const { db, providerCalls, request } = await setup(t, { ip: '192.0.2.3' });
  const { challenge, cookie } = await signIn(request);
  assert.deepEqual(providerCalls, [
    { type: 'start', email: STAFF_EMAIL, suborgId: STAFF_SUBORG },
    { type: 'verify', otpId: 'fixture-otp-id', code: '012345' },
  ]);
  const [session] = (await db.query('SELECT email, token_hash FROM public.worm_storefront_admin_session')).rows;
  assert.equal(session.email, STAFF_EMAIL);
  assert.equal(session.token_hash, createHash('sha256').update(cookie.split('=')[1]).digest('hex'));
  assert.deepEqual((await request({ cookie })).body, { authenticated: true, passwordRequired: false });
  const replay = await request(verifyRequest(challenge));
  assert.equal(replay.status, 401);
  assert.equal(replay.headers['set-cookie'], undefined);
  assert.equal(providerCalls.length, 2);
  const logout = await request({ cookie, body: { action: 'logout' } });
  assert.equal(logout.status, 200);
  assert.equal(logout.headers['set-cookie'].length, 2);
  for (const expired of logout.headers['set-cookie']) assert.match(expired, /; Max-Age=0;/);
  assert.deepEqual((await request({ cookie })).body, { authenticated: false, passwordRequired: false });
  assert.equal((await request({ cookie, query: { view: 'waitlist' } })).status, 401);
});

test('admin can paginate waitlist and revoking staff disables its existing session', async t => {
  const { db, providerCalls, request } = await setup(t, { ip: '192.0.2.4' });
  const { cookie } = await signIn(request);
  await db.exec(`
    INSERT INTO public.worm_storefront_waitlist (email, source, language, email_sent, created_at)
    SELECT 'signup-' || position || '@example.invalid', 'test-campaign', 'en', true,
      '2026-01-01T00:00:00Z'::timestamptz + position * interval '1 minute'
    FROM generate_series(1, 53) AS position
  `);
  const first = await request({ cookie, query: { view: 'waitlist' } });
  const second = await request({ cookie, query: { view: 'waitlist', offset: '50' } });
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 53);
  assert.equal(first.body.entries.length, 50);
  const { createdAt, ...latest } = first.body.entries[0];
  assert.deepEqual(latest, { email: 'signup-53@example.invalid', source: 'test-campaign',
    language: 'en', emailSent: true,
  });
  assert.equal(new Date(createdAt).toISOString(), '2026-01-01T00:53:00.000Z');
  assert.deepEqual(second.body.entries.map(entry => entry.email),
    ['signup-3@example.invalid', 'signup-2@example.invalid', 'signup-1@example.invalid']);
  assert.equal((await request({ cookie, query: { view: 'waitlist', offset: '-1' } })).status, 400);
  await db.query('UPDATE public.worm_storefront_admin_staff SET enabled = false');
  assert.deepEqual((await request({ cookie })).body, { authenticated: false, passwordRequired: false });
  assert.equal((await request({ cookie, query: { view: 'waitlist' } })).status, 401);
  assert.equal((await request({ cookie, body: { action: 'pin', marketId: MARKET_ID } })).status, 401);
  assert.deepEqual(providerCalls.map(call => call.type), ['start', 'verify']);
});

test('invalid proof exhausts its five tries without issuing a session', async t => {
  const { db, providerCalls, request } = await setup(t, {
    ip: '192.0.2.6',
    verifyProof: async () => { throw Object.assign(new Error('Invalid test code'), { name: 'TurnkeyRequestError', code: 3 }); },
  });
  const started = await request(startRequest(STAFF_EMAIL));
  assert.equal(started.status, 200);
  const retry = await request(startRequest(STAFF_EMAIL));
  assert.equal(retry.status, 403);
  for (let attempt = 0; attempt < 6; attempt++) {
    const invalid = await request(verifyRequest(started.body.challenge, '999999'));
    assert.equal(invalid.status, 401);
    assert.equal(invalid.headers['set-cookie'], undefined);
  }
  assert.deepEqual(providerCalls.map(call => call.type), ['start', ...Array(5).fill('verify')]);
  assert.deepEqual((await db.query('SELECT email FROM public.worm_storefront_admin_session')).rows, []);
});

test('admin can pin open Worm markets and unpin without another provider read', async t => {
  const { db, providerCalls, request } = await setup(t, { ip: '192.0.2.5' });
  const { cookie } = await signIn(request);
  assert.deepEqual((await request({ cookie, query: { view: 'pins' } })).body, { pins: [] });
  const mutate = (action, marketId) => request({ cookie, body: { action, marketId } });
  assert.equal((await mutate('pin', 'invalid')).status, 400);
  assert.equal((await mutate('pin', CLOSED_MARKET_ID)).status, 400);
  assert.equal((await mutate('pin', MARKET_ID)).status, 200);
  assert.equal((await mutate('pin', MARKET_ID)).status, 200);
  const { pins } = (await request({ cookie, query: { view: 'pins' } })).body;
  assert.deepEqual(pins.map(({ marketId, title }) => ({ marketId, title })), [{ marketId: MARKET_ID, title: MARKET_TITLE }]);
  assert.equal((await mutate('unpin', MARKET_ID)).status, 200);
  assert.deepEqual((await request({ cookie, query: { view: 'pins' } })).body, { pins: [] });
  assert.deepEqual(providerCalls.filter(call => call.type === 'fetch'), [CLOSED_MARKET_ID, MARKET_ID, MARKET_ID].map(id => ({
    type: 'fetch', origin: 'https://api.worm.wtf', path: `/markets/${id}/`, method: 'GET',
  })));
  const [budget] = (await db.query('SELECT cardinality(pages) AS used FROM public.worm_storefront_budget')).rows;
  assert.equal(budget.used, 3);
});

test('storefront staff can browse and feature events and contracts using the dedicated cache and pin table', async t => {
  const { db, providerCalls, request, sqlFor, fetchImpl } = await setup(t, { ip: '192.0.2.8' });
  const { cookie } = await signIn(request);
  const list = query => request({ cookie, query: { view: 'markets', ...query } });
  const feature = (kind, id, featured) => request({ cookie, body: { action: 'feature', kind, id, featured } });
  const providerReads = () => providerCalls.filter(call => call.type === 'fetch');
  const filters = { q: 'council', category: 'politics' };

  const first = await list({ kind: 'event', ...filters });
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'private, no-store');
  assert.deepEqual(first.body.markets.map(row => [row.kind, row.id, row.featured]), [['event', EVENT_ID, false]]);
  assert.equal(first.body.nextCursor, 'next-page');
  assert.deepEqual((await list({ kind: 'event', ...filters })).body, first.body);
  assert.equal(providerReads().length, 1);

  const topic = { kind: 'event', ...filters, tag: 'congress', limit: '50' };
  assert.deepEqual((await list(topic)).body, first.body);
  assert.deepEqual((await list(topic)).body, first.body);
  assert.equal(providerReads().length, 2);

  const marketList = await list({ kind: 'market', cursor: 'next-page', ...filters });
  assert.deepEqual(marketList.body.markets.map(row => [row.kind, row.id]), [['market', MARKET_ID]]);
  assert.equal((await list({ kind: 'native' })).status, 400);
  assert.equal((await feature('event', `native-${EVENT_ID}`, true)).status, 400);
  assert.equal((await feature('market', CLOSED_MARKET_ID, true)).status, 409);

  // An existing plain-text market pin remains accessible and can gain metadata without changing its identity.
  await db.query('INSERT INTO public.worm_storefront_pins (market_id, title) VALUES ($1, $2)', [MARKET_ID, MARKET_TITLE]);
  assert.equal((await list({ featured: '1' })).body.markets[0].question, MARKET_TITLE);
  assert.deepEqual((await feature('event', EVENT_ID, true)).body, { ok: true, kind: 'event', id: EVENT_ID, featured: true });
  assert.equal((await feature('market', MARKET_ID, true)).status, 200);
  assert.deepEqual((await db.query('SELECT market_id FROM public.worm_storefront_pins ORDER BY market_id')).rows,
    [{ market_id: MARKET_ID }, { market_id: wormFeaturedKey('event', EVENT_ID) }]);
  const featured = await list({ featured: '1', ...filters });
  assert.deepEqual(featured.body.markets.map(row => [row.id, row.question, row.category]),
    [[EVENT_ID, EVENT_TITLE, 'politics'], [MARKET_ID, MARKET_TITLE, 'politics']]);
  assert.equal((await list({ kind: 'event', ...filters })).body.markets[0].featured, true);
  const olderPins = await request({ cookie, query: { view: 'pins' } });
  assert.deepEqual(olderPins.body.pins.map(({ marketId, title }) => [marketId, title]), [[MARKET_ID, MARKET_TITLE]]);

  const [budget] = (await db.query('SELECT cardinality(pages) AS used FROM public.worm_storefront_budget')).rows;
  assert.equal(budget.used, providerReads().length);
  const feed = await getWormFeaturedFeed({ env: {}, now, fetchImpl, market: getWormMarket, event: getWormEvent,
    featuredPins: createWormStorefrontFeaturedPins(env, sqlFor) });
  assert.deepEqual(feed.pins.map(({ kind, id, linkToEvent }) => [kind, id, linkToEvent]),
    [['event', EVENT_ID, true], ['market', MARKET_ID, undefined]]);
  assert.deepEqual(feed.markets.map(({ id }) => id), [MARKET_ID]);

  const reads = providerReads().length;
  assert.equal((await feature('event', EVENT_ID, false)).status, 200);
  assert.deepEqual((await list({ featured: '1' })).body.markets.map(row => row.id), [MARKET_ID]);
  assert.equal(providerReads().length, reads);

  await db.query('UPDATE public.worm_storefront_admin_staff SET enabled = false');
  assert.equal((await list({ kind: 'event' })).status, 401);
  assert.equal((await feature('market', MARKET_ID, false)).status, 401);
  assert.equal(providerReads().length, reads);
});

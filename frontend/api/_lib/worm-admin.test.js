import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { listAdminMarkets } from '../points/admin/markets.js';
import { toggleAdminFeatured } from '../points/admin/toggle-featured.js';
import { loadWormFeaturedPins } from './worm-featured.js';

const NOW = Date.UTC(2026, 11, 4, 18);
const EVENT_ID = '8'.repeat(43);
const MARKET_ID = '9'.repeat(43);
const OLD_EVENT_ID = '7'.repeat(43);
const event = { condition_id: EVENT_ID, title: 'Sevilla vs Málaga', category: 'sports' };
const env = { WORM_PREVIEW_ENABLED: 'true', DATABASE_URL: 'unused' };

function wormMarket(resolutionDate) {
  return { condition_id: MARKET_ID, title: 'Will Sevilla win?', state: 'open', category: 'sports',
    resolution_date: resolutionDate, outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }] };
}

async function request(handler, overrides, deps) {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ headers: {}, ...overrides }, res, deps);
  return res;
}

test('authenticated Worm admin finds exact events and conditions, pins idempotently and unpins independently', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE points_app_settings (
      key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
    );`);
    const sql = async (strings, ...values) => (await db.query(strings.reduce((statement, part, index) =>
      statement + (index ? `$${index}` : '') + part, ''), values)).rows;
    const requested = [];
    const upcoming = wormMarket(NOW / 1000 + 3000);
    const expired = wormMarket(NOW / 1000 - 3000);
    const fetchImpl = async target => {
      const url = new URL(target);
      requested.push(url);
      if (url.pathname === '/search/') {
        assert.equal(url.searchParams.get('state'), 'open');
        assert.equal(url.searchParams.get('mode'), 'keyword');
        assert.equal(url.searchParams.get('q'), 'Sevilla');
        const type = url.searchParams.get('result_type');
        const summary = type === 'event'
          ? { ...event, markets: [{ condition_id: MARKET_ID, title: upcoming.title, state: 'open' }] }
          : { ...upcoming, event };
        return Response.json({ data: [{ result_type: type, summary }], meta: { next_cursor: 'opaque-token' } });
      }
      if (url.pathname === `/events/${EVENT_ID}/`) return Response.json({ data: { ...event, markets: [upcoming] } });
      if (url.pathname === `/events/${OLD_EVENT_ID}/`) return Response.json({ data: { ...event, condition_id: OLD_EVENT_ID, markets: [expired] } });
      if (url.pathname === `/markets/${MARKET_ID}/`) return Response.json({ data: { ...upcoming, event } });
      assert.fail(`Unexpected Worm request ${url.pathname}`);
    };
    const deps = { env, sqlFor: () => sql, adminFor: () => ({ username: 'admin' }), fetchImpl, now: () => NOW };
    const get = query => request(listAdminMarkets, { method: 'GET', query: { provider: 'worm', ...query } }, deps);
    const post = (kind, id, featured) => request(toggleAdminFeatured,
      { method: 'POST', body: { provider: 'worm', kind, id, featured } }, deps);

    const catalog = await get({ q: 'Sevilla', category: 'sports' });
    assert.equal(catalog.code, 200);
    assert.equal(catalog.body.nextCursor, 'opaque-token');
    assert.equal(catalog.headers['Cache-Control'], 'no-store');
    assert.equal(catalog.body.markets[0].id, EVENT_ID);
    assert.equal(catalog.body.markets[0].featured, false);
    assert.equal(requested.at(-1).searchParams.get('category'), 'sports');
    assert.equal(requested.at(-1).searchParams.get('limit'), '30');

    const soccer = { q: 'Sevilla', category: 'sports', sport: 'soccer', league: 'esp.1', limit: '100' };
    const scoped = await get(soccer);
    assert.equal(scoped.body.markets[0].league, 'esp.1');
    assert.equal(requested.at(-1).searchParams.get('sport'), 'soccer');
    assert.equal(requested.at(-1).searchParams.get('league'), 'esp.1');
    assert.equal(requested.at(-1).searchParams.get('limit'), '100');

    const conditions = await get({ ...soccer, limit: '50', kind: 'market', cursor: 'opaque-token' });
    assert.equal(conditions.body.markets[0].id, MARKET_ID);
    assert.equal(conditions.body.markets[0].league, 'esp.1');
    assert.equal(requested.at(-1).searchParams.get('cursor'), 'opaque-token');
    assert.equal(requested.at(-1).searchParams.get('limit'), '50');
    const readsBeforeInvalid = requested.length;
    assert.equal((await get({ ...soccer, limit: '101' })).code, 400);
    assert.equal((await get({ category: 'sports', league: 'esp.1' })).code, 400);
    assert.equal((await get({ category: 'finance', kind: 'market', tag: 'indices' })).code, 400);
    assert.equal(requested.length, readsBeforeInvalid);
    const exact = await get({ q: `#${EVENT_ID}` });
    assert.equal(exact.body.markets[0].question, event.title);
    assert.equal(requested.at(-1).pathname, `/events/${EVENT_ID}/`);

    assert.equal((await post('event', EVENT_ID, true)).code, 200);
    const [saved] = await loadWormFeaturedPins(deps);
    assert.equal(saved.id, EVENT_ID);
    assert.equal(saved.kind, 'event');
    assert.deepEqual(Object.keys(saved), ['kind', 'id', 'updatedAt']);
    assert.equal((await post('event', EVENT_ID, true)).code, 200);
    assert.deepEqual(await loadWormFeaturedPins(deps), [saved]);
    assert.equal((await post('market', MARKET_ID, true)).code, 200);
    assert.equal((await post('event', OLD_EVENT_ID, true)).code, 409);
    assert.equal((await get({ q: 'Sevilla' })).body.markets[0].featured, true);

    const reads = requested.length;
    assert.equal((await get({ featured: '1' })).body.markets.length, 2);
    assert.equal((await post('event', EVENT_ID, false)).code, 200);
    const remaining = await get({ featured: '1' });
    assert.deepEqual(remaining.body.markets.map(row => [row.kind, row.id]), [['market', MARKET_ID]]);
    assert.equal(requested.length, reads);
  } finally {
    await db.close();
  }
});

test('Worm pins require admin authorization and never accept native or generated identities', async () => {
  const never = () => assert.fail('Unexpected database or Worm access');
  const hooks = { env, sqlFor: never, fetchImpl: never };
  const denied = { ...hooks, adminFor: (_req, res) => { res.status(403).json({ error: 'not_admin' }); } };
  const get = { method: 'GET', query: { provider: 'worm' } };
  const post = { method: 'POST', body: { provider: 'worm', kind: 'event', id: EVENT_ID, featured: true } };
  assert.equal((await request(listAdminMarkets, get, denied)).code, 403);
  assert.equal((await request(toggleAdminFeatured, post, denied)).code, 403);

  const admin = { ...hooks, adminFor: () => ({ username: 'admin' }) };
  const native = { method: 'POST', body: { marketId: EVENT_ID, featured: true } };
  assert.equal((await request(toggleAdminFeatured, native, admin)).code, 400);
  for (const body of [
    { ...post.body, id: `worm-event-${EVENT_ID}` },
    { ...post.body, marketId: 8 },
    { ...post.body, tournamentFeatured: true },
  ]) assert.equal((await request(toggleAdminFeatured, { ...post, body }, admin)).code, 400);
  const disabled = { ...admin, env: {} };
  assert.equal((await request(listAdminMarkets, get, disabled)).body.error, 'worm_preview_disabled');
  assert.equal((await request(toggleAdminFeatured, post, disabled)).body.error, 'worm_preview_disabled');
});

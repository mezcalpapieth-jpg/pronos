import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormPreviewHandler } from './worm-preview.js';
import { WORM_SOLANA_DEMO } from '../shared/worm-solana-demo.js';

const NOW = Date.UTC(2026, 10, 25);
const PATH = '/api/worm-preview';
const ID = '5N5PfUTFJJGT1YXJ6p5meUrcXFkRQaBdP1MoT7k36wx6';
const ENABLED = { WORM_PREVIEW_ENABLED: 'true' };
const STOREFRONT = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'codex/worm-storefront-preview' };

async function request(handler, query, method = 'GET') {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ url: PATH + '?' + query, method, headers: {} }, res);
  return res;
}

for (const mode of ['preview', 'production']) test(`the storefront ${mode} requires Neon and blocks funding`, async () => {
  const handler = createWormPreviewHandler({
    env: { ...STOREFRONT, ...ENABLED, VERCEL_ENV: mode, WORM_STOREFRONT_PRODUCTION_ENABLED: 'true',
      WORM_MELD_ENABLED: 'true', MXN_CHECKOUT_ENABLED: 'true',
      WORM_REDIS_REST_URL: 'https://unused.upstash.io/', WORM_REDIS_REST_TOKEN: 'unused' },
    fetchImpl: () => assert.fail('Out-of-scope upstream request'),
    markets: () => assert.fail('Do not bypass the missing store'),
    funding: () => assert.fail('Do not call funding, even when enabled in inherited settings'),
  });
  const catalog = await request(handler, 'view=markets');
  assert.equal(catalog.code, 503);
  assert.equal(catalog.body.error, 'worm_store_unavailable');
  assert.equal(catalog.headers['X-Pronos-Worm-Storefront'], mode);
  assert.equal(catalog.headers['Cache-Control'], 'no-store');

  for (const query of ['view=funding&direction=deposit&mxnAmount=100', 'view=stream', `view=snapshot&marketId=${ID}&live=1`]) {
    assert.equal((await request(handler, query)).code, 404);
  }
  assert.equal((await request(handler, 'view=markets', 'POST')).code, 405);
});

test('the frozen tournament serves its Spanish catalog and rejects unlisted children before fetching Worm', async () => {
  const eventId = WORM_SOLANA_DEMO.eventId;
  const allowedId = WORM_SOLANA_DEMO.marketId;
  const allowed = { id: allowedId, eventId, category: 'politics', title: 'Mexico Legislative Election Winner', state: 'open',
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }] };
  const foreign = { ...allowed, id: ID };
  const liveCalls = [];
  const handler = createWormPreviewHandler({
    env: { ...ENABLED, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament', WORM_TOURNAMENT_CATALOG_FROZEN: 'true' },
    sharedStore: null,
    catalogSnapshot: { version: 'test-v1', markets: [allowed] },
    markets: () => assert.fail('Frozen lists must not discover upstream markets'),
    event: async () => ({ eventId, markets: [foreign, allowed] }),
    market: async ({ marketId }) => { liveCalls.push(marketId); return { ...allowed, lastTradePrice: '0.44' }; },
    now: () => NOW,
  });
  const list = await request(handler, 'view=markets&lang=es&q=elecciones%20legislativas');
  assert.equal(list.code, 200);
  assert.deepEqual(list.body.data.markets.map(row => row.id), [allowedId]);
  assert.equal(list.body.data.markets[0].translations.es.title, '¿Qué partido ganará las elecciones legislativas de México?');
  const parent = await request(handler, `view=event&eventId=${eventId}`);
  assert.deepEqual(parent.body.data.markets.map(row => row.id), [allowedId]);
  for (const query of [`view=market&marketId=${ID}`, `view=book&marketId=${ID}&outcome=yes`,
    `view=market_volumes&marketIds=${allowedId},${ID}`, `view=event&eventId=${ID}`]) {
    assert.equal((await request(handler, query)).code, 404);
  }
  assert.deepEqual(liveCalls, []);
  const detail = await request(handler, `view=market&marketId=${allowedId}&lang=es`);
  assert.equal(detail.body.data.lastTradePrice, '0.44');
  assert.deepEqual(liveCalls, [allowedId]);
});

test('the freeze flag leaves live discovery active outside the tournament Preview', async () => {
  for (const [environment, branch] of [['preview', 'worm'], ['production', 'worm-tournament']]) {
    const handler = createWormPreviewHandler({
      env: { ...ENABLED, VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: branch, WORM_TOURNAMENT_CATALOG_FROZEN: 'true' },
      sharedStore: null,
      markets: async () => ({ markets: [{ id: ID }] }),
    });
    assert.deepEqual((await request(handler, 'view=markets')).body.data.markets, [{ id: ID }]);
  }
});

test('resolved Worm feed uses a dedicated read-only view with cursor and closed-state filters', async () => {
  const data = { source: 'worm', readOnly: true, markets: [], nextCursor: 'next', hasMore: true, pageSize: 64 };
  const calls = [];
  const deps = { markets: () => assert.fail('Unexpected open catalog lookup'),
    resolvedMarkets: async args => { calls.push(args); return data; } };
  const handler = createWormPreviewHandler({ env: ENABLED, ...deps });
  const query = 'view=resolved_markets&limit=64&category=sports&sport=soccer&league=mex.1&cursor=archive%2B%2F';
  const result = await request(handler, query);
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.data, data);
  assert.equal(result.body.policy.tradingEnabled, false);
  assert.deepEqual(calls.map(({ limit, category, sport, league, cursor }) => ({ limit, category, sport, league, cursor })),
    [{ limit: 64, category: 'sports', sport: 'soccer', league: 'mex.1', cursor: 'archive+/' }]);
  assert.equal((await request(handler, query, 'POST')).code, 405);
  assert.equal((await request(handler, 'view=resolved_markets&resolutionAfter=1799999700')).code, 400);
  assert.equal((await request(handler, 'view=resolved_markets&category=wtf&group=event')).code, 400);
  const disabled = createWormPreviewHandler({ env: {}, ...deps });
  assert.equal((await request(disabled, query)).body.error, 'worm_preview_disabled');
  assert.equal(calls.length, 1);
});

test('featured view hydrates exact event and market pins and filters closed contracts', async () => {
  const eventMarket = '8'.repeat(43);
  const expiredMarket = '9'.repeat(43);
  const standalone = '7'.repeat(43);
  const pins = [{ kind: 'event', id: ID }, { kind: 'market', id: standalone }];
  const handler = createWormPreviewHandler({
    env: ENABLED, now: () => NOW,
    featuredPins: async () => pins,
    event: async ({ eventId }) => {
      assert.equal(eventId, ID);
      return { markets: [
        { id: eventMarket, eventId, state: 'open', resolutionAt: new Date(NOW + 1000).toISOString() },
        { id: expiredMarket, eventId, state: 'open', endAt: new Date(NOW - 1000).toISOString() },
      ] };
    },
    market: async ({ marketId, includeEventSchedule }) => {
      assert.equal(marketId, standalone);
      assert.equal(includeEventSchedule, false);
      return { id: standalone, state: 'open' };
    },
  });
  const response = await request(handler, 'view=featured');
  assert.equal(response.code, 200);
  assert.equal(response.body.policy.tradingEnabled, false);
  assert.deepEqual(response.body.data.pins, pins);
  assert.deepEqual(response.body.data.markets.map(row => row.id), [eventMarket, standalone]);
  assert.equal((await request(handler, 'view=featured&eventId=' + ID)).code, 400);
});

test('the tournament preview labels the exact SOL child and retains every event option', async () => {
  const { eventId, marketId } = WORM_SOLANA_DEMO;
  const children = [{ id: ID, eventId, state: 'resolved' }, { id: marketId, eventId, state: 'open' }];
  const tournamentEnv = { ...ENABLED, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament',
    WORM_REDIS_NAMESPACE: 'pronos-worm-tournament', WORM_TOURNAMENT_FEATURED_EVENT_ID: eventId };
  const makeHandler = env => createWormPreviewHandler({ env, now: () => NOW,
    event: async () => ({ eventId, markets: children }),
    market: async ({ marketId: id }) => children.find(row => row.id === id),
  });
  const handler = makeHandler(tournamentEnv);
  const event = (await request(handler, 'view=event&eventId=' + eventId)).body.data;
  assert.deepEqual(event.markets, children);
  assert.deepEqual(event.solanaDemo, { marketId });
  assert.deepEqual((await request(handler, 'view=market&marketId=' + marketId)).body.data.solanaDemo, { marketId });
  assert.equal((await request(handler, 'view=market&marketId=' + ID)).body.data.solanaDemo, undefined);
  for (const override of [{ VERCEL_GIT_COMMIT_REF: 'worm' }, { VERCEL_ENV: 'production' }]) {
    const other = makeHandler({ ...tournamentEnv, ...override });
    assert.equal((await request(other, 'view=event&eventId=' + eventId)).body.data.solanaDemo, undefined);
    assert.equal((await request(other, 'view=market&marketId=' + marketId)).body.data.solanaDemo, undefined);
  }
});

test('ranked event cards select the closest open children from the complete verified parent', async () => {
  const values = ['0.11', null, '0.55', '0.49', '0.51', '0.50', '0.50', '0.25', '0.88', '0.95', '0.14'];
  const children = values.map((lastTradePrice, index) => ({
    id: '123456789AB'[index] + ID.slice(1), lastTradePrice, state: index === 5 ? 'resolved' : 'open',
    ...(index === 6 ? { resolutionAt: new Date(NOW).toISOString() } : {}),
  }));
  let endsAt;
  const handler = createWormPreviewHandler({
    env: ENABLED, now: () => NOW,
    event: async ({ eventId }) => {
      assert.equal(eventId, ID);
      return { eventId, endAt: endsAt, markets: children };
    },
  });
  const result = await request(handler, 'view=ranked_event&eventId=' + ID);
  assert.equal(result.code, 200);
  assert.equal(result.body.data.eventId, ID);
  assert.deepEqual(result.body.data.markets.map(row => row.id), [3, 4, 2, 7, 10, 8, 0, 9].map(index => children[index].id));
  const detail = await request(handler, 'view=event&eventId=' + ID);
  assert.deepEqual(detail.body.data.markets, children);
  endsAt = new Date(NOW).toISOString();
  assert.deepEqual((await request(handler, 'view=ranked_event&eventId=' + ID)).body.data.markets, []);
});

test('Worm has an independent read-only gate and validates before reading providers', async () => {
  const never = () => assert.fail('Unexpected provider lookup');
  const deps = { markets: never, event: never, weatherEvents: never, weatherEvent: never, sportsEvents: never,
    history: never, book: never, trade: never, funding: never };
  const disabled = createWormPreviewHandler({ ...deps, env: { MXN_CHECKOUT_ENABLED: 'true' } });
  assert.equal((await request(disabled, 'view=markets')).body.error, 'worm_preview_disabled');
  const handler = createWormPreviewHandler({ ...deps, env: ENABLED });
  assert.equal((await request(handler, 'view=markets', 'POST')).code, 405);
  for (const invalid of [
    'view=markets&view=markets', 'view=markets&limit=1000', 'view=markets&limit=0',
    'view=markets&limit=01', 'view=markets&cursor=', 'view=markets&cursor=line%0Abreak',
    'view=markets&category=made-up', 'view=markets&q=a', 'view=markets&sort=newest',
    'view=markets&lang=fr', 'view=markets&lang=es&lang=en',
    'view=markets&category=crypto&sport=soccer', 'view=markets&category=sports&league=nfl',
    'view=markets&cursor=a&cursor=b',
    'view=markets&tag=bitcoin', 'view=markets&category=finance&tag=bitcoin',
    'view=markets&category=crypto&tag=bitcoin,bnb', 'view=markets&category=crypto&tag=bitcoin&tag=bnb',
    'view=markets&category=crypto&resolutionAfter=0',
    'view=markets&category=crypto&tag=bitcoin&resolutionAfter=1e9',
    'view=weather_events&limit=101', 'view=weather_events&cursor=', 'view=weather_events&cursor=a&cursor=b',
    'view=weather_events&category=sports', 'view=weather_events&sort=trending', 'view=weather_events&lang=pt',
    'view=weather_events&resolutionAfter=1e9',
    'view=weather_event', 'view=weather_event&eventId=../markets',
    `view=weather_event&eventId=${ID}&eventId=${ID}`, `view=weather_event&eventId=${ID}&limit=2`,
    'view=event', 'view=event&eventId=../markets',
    `view=event&eventId=${ID}&eventId=${ID}`, `view=event&eventId=${ID}&marketId=${ID}`,
    'view=sports_events', 'view=sports_events&sport=../soccer', 'view=sports_events&sport=',
    'view=sports_events&sport=soccer&league=../eng.1', 'view=sports_events&sport=soccer&limit=101',
    'view=sports_events&sport=soccer&sort=name', 'view=sports_events&sport=soccer&category=sports',
    'view=sports_events&sport=soccer&resolutionAfter=253402300800',
    'view=book&marketId=bad&outcome=yes',
    `view=history&marketId=${ID}&lang=es`,
    `view=history&marketId=${ID}&range=31d`,
    `view=history&marketId=${ID}&range=7d&range=30d`,
    `view=book&marketId=${ID}&outcome=yes&depth=101`,
    `view=book&marketId=${ID}&outcome=no&depth=01`,
    'view=funding&direction=deposit&mxnAmount=300&walletAddress=bogus',
    'view=funding&direction=deposit&mxnAmount=300&usdcAmount=5',
    'view=funding&direction=cashout&mxnAmount=300&usdcAmount=1e2',
    'view=funding&direction=sell&mxnAmount=300', 'view=funding&direction=cashout&mxnAmount=500',
    `view=trade&marketId=${ID}&outcome=no&side=buy&mxnAmount=100&leverage=2`,
  ]) {
    assert.equal((await request(handler, invalid)).code, 400);
  }
});

test('short history caches for 60 seconds and the stream API serves its own playlist', async () => {
  const calls = [];
  const onAir = { marketId: ID, scene: 'stream', alertsEnabled: false };
  const handler = createWormPreviewHandler({
    env: { ...ENABLED, MXN_CHECKOUT_ENABLED: 'false' },
    history: async ({ range }) => ({ range }),
    snapshot: async ({ marketId }) => { calls.push(marketId); return { marketId }; },
    stream: async ({ only }) => only ? { onAir } : { onAir, markets: [], errors: [] },
  });
  for (const range of ['1h', '6h']) {
    const result = await request(handler, `view=history&marketId=${ID}&range=${range}`);
    assert.equal(result.body.data.range, range);
    assert.equal(result.headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=60');
  }
  const selection = await request(handler, 'view=stream&only=onair');
  assert.deepEqual(selection.body.data, { onAir });
  assert.equal(selection.headers['Cache-Control'], 'no-store');
  assert.equal((await request(handler, 'view=stream')).headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=60');
  assert.equal((await request(handler, `view=stream&marketId=${ID}`)).code, 400);
  assert.equal((await request(handler, 'view=stream&only=resolved')).code, 400);
  assert.equal((await request(handler, `view=snapshot&marketId=${'A'.repeat(43)}&live=1`)).code, 400);
  assert.equal((await request(handler, `view=snapshot&marketId=${ID}`, 'POST')).code, 405);
  assert.deepEqual(calls, []);
  assert.equal((await request(handler, `view=snapshot&marketId=${ID}`)).headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=30');
  assert.equal((await request(handler, `view=snapshot&marketId=${ID}&live=1`)).headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=15');
  assert.deepEqual(calls, [ID, ID]);
});

test('weather event browsing keeps the upstream cursor and returns bounded open samples per event', async () => {
  const calls = [];
  const makeMarket = (suffix, state = 'open', category = 'weather') => ({
    condition_id: ID.slice(0, -1) + suffix, title: '25°C or higher', description: 'MMMX station observations',
    state, category, outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  });
  const weather = {
    condition_id: ID, title: 'Highest temperature in Mexico City on December 4?',
    category: 'weather', logo: 'https://example.test/airport.png',
    markets: [makeMarket('1', 'resolved'), makeMarket('2', 'open', 'sports'), makeMarket('3'), makeMarket('4'), makeMarket('5')],
  };
  const cursor = 'opaque.Token+/=?&';
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async (target, options) => {
    const url = new URL(target);
    calls.push(url);
    assert.equal(url.origin, 'https://api.worm.wtf');
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.credentials, 'omit');
    // Live 100-event responses can exceed the generic public JSON limit.
    const payload = url.pathname === '/search/'
      ? JSON.stringify({ data: [weather, { ...weather, category: 'sports' }].map(summary => ({ result_type: 'event', summary })),
        meta: { next_cursor: cursor }, error: null }) + ' '.repeat(1_048_576)
      : JSON.stringify({ data: weather, error: null });
    return new Response(payload);
  } });
  const page = await request(handler, `view=weather_events&${new URLSearchParams({ limit: '2', cursor, lang: 'es', resolutionAfter: '1799999700' })}`);
  assert.equal(page.code, 200);
  assert.equal(calls[0].pathname, '/search/');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    state: 'open', category: 'weather', limit: '2', sort: 'ending_soon', cursor, mode: 'keyword',
    result_type: 'event', resolution_time_gt: '1799999700',
  });
  assert.equal(page.body.data.nextCursor, cursor);
  assert.equal(page.body.data.hasMore, true);
  assert.equal(page.body.data.pageSize, 2);
  assert.equal(page.body.data.readOnly, true);
  assert.equal(page.body.policy.tradingEnabled, false);
  assert.match(page.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
  assert.deepEqual(page.body.data.markets.map(row => row.id), [makeMarket('3').condition_id, makeMarket('4').condition_id]);
  for (const row of page.body.data.markets) {
    assert.equal(row.eventId, ID);
    assert.equal(row.eventTitle, weather.title);
    assert.equal(row.eventLogo, weather.logo);
    assert.equal(row.description, 'MMMX station observations');
    assert.equal(row.translations.es.title, '25°C o más');
  }
  const detail = await request(handler, `view=weather_event&eventId=${ID}`);
  assert.equal(detail.code, 200);
  assert.equal(calls[1].pathname, `/events/${ID}/`);
  assert.equal(calls[1].search, '');
  assert.equal(detail.body.data.eventId, ID);
  assert.deepEqual(detail.body.data.markets.map(row => row.id), ['3', '4', '5'].map(suffix => makeMarket(suffix).condition_id));
  assert.match(detail.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
});

test('weather event detail rejects a mismatched provider identity', async () => {
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async () => Response.json({
    data: { condition_id: ID.slice(0, -1) + '1', category: 'weather', markets: [] },
    error: null,
  }) });
  const detail = await request(handler, `view=weather_event&eventId=${ID}`);
  assert.equal(detail.code, 502);
  assert.equal(detail.body.error, 'upstream_unavailable');
  assert.equal(detail.headers['Cache-Control'], 'no-store');
});

test('one Worm parent detail preserves every child ID and state in provider order', async () => {
  const endpoints = [];
  const children = ['4.81% or above', '4.83% or above', '4.85% or above'].map((title, index) => ({
    condition_id: ID.slice(0, -1) + (index + 1), title, category: 'finance', state: index ? 'open' : 'resolved',
    event: { condition_id: ID },
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  }));
  const treasury = { condition_id: ID, title: '7Y US Treasury yield on Dec 3, 2026?', category: 'finance',
    description: 'On Dec 3, 2026', markets: children };
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async (target, options) => {
    endpoints.push(new URL(target).pathname);
    assert.equal(options.credentials, 'omit');
    return Response.json({ data: treasury, error: null });
  } });
  const detail = await request(handler, `view=event&eventId=${ID}&lang=es`);
  assert.equal(detail.code, 200);
  assert.deepEqual(endpoints, [`/events/${ID}/`]);
  assert.equal(detail.body.data.eventId, ID);
  assert.equal(detail.body.data.title, treasury.title);
  assert.match(detail.body.data.localizedTitle, /Tesoro/);
  assert.equal(detail.body.data.category, 'finance');
  assert.equal(detail.body.data.description, 'On Dec 3, 2026');
  assert.equal(detail.body.data.startAt, null);
  assert.equal(detail.body.data.readOnly, true);
  assert.equal(detail.body.policy.tradingEnabled, false);
  assert.match(detail.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
  assert.deepEqual(detail.body.data.markets.map(row => [row.id, row.state, row.eventId, row.eventTitle, row.translations.es.title]),
    children.map(child => [child.condition_id, child.state, ID, treasury.title, child.title.replace('or above', 'o más')]));

  children[1].event.condition_id = children[0].condition_id;
  assert.equal((await request(handler, `view=event&eventId=${ID}`)).body.error, 'upstream_unavailable');
});

test('sports event listing requests dated provider contracts with exact league scope', async () => {
  const calls = [];
  const samples = ['Tottenham Hotspur FC', 'Draw', 'Fulham FC'].map((title, index) => ({
    condition_id: ID.slice(0, -1) + (index + 1), title, category: 'sports', state: 'open',
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  }));
  const match = { condition_id: ID, title: 'Tottenham Hotspur FC vs. Fulham FC', category: 'sports',
    description: 'In the upcoming Premier League game between Tottenham Hotspur FC and Fulham FC, originally scheduled for Thursday, December 3, 2026 at 3:00 PM ET (as of creation of the first market related to the event):',
    markets: samples };
  const resolution = 1_800_000_000;
  const handler = createWormPreviewHandler({ env: ENABLED, now: () => Date.UTC(2026, 11, 4), fetchImpl: async target => {
    calls.push(new URL(target));
    const data = samples.map((row, i) => ({ result_type: 'market', summary: { ...row,
      resolution_date: i === 2 ? 1_790_000_000 : resolution, event: match } }));
    return Response.json({ data, meta: { next_cursor: 'more+data' }, error: null });
  } });
  const listing = await request(handler, 'view=sports_events&sport=soccer&league=eng.1&limit=20&cursor=first%2Bpage&lang=es&sort=total_volume&resolutionAfter=1799999700');
  assert.equal(listing.code, 200);
  assert.equal(calls[0].pathname, '/search/');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    state: 'open', category: 'sports', limit: '20', sort: 'total_volume', cursor: 'first+page', sport: 'soccer', league: 'eng.1',
    mode: 'keyword', result_type: 'market', resolution_time_gt: '1799999700',
  });
  assert.equal(listing.body.data.nextCursor, 'more+data');
  assert.equal(listing.body.data.hasMore, true);
  assert.deepEqual(listing.body.data.markets.map(row => [row.eventId, row.title, row.sport, row.league, row.startAt, row.resolutionAt]),
    samples.slice(0, 2).map(row => [ID, row.title, 'soccer', 'eng.1', '2026-12-03T20:00:00.000Z', new Date(resolution * 1000).toISOString()]));
  assert.match(listing.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
});

test('catalog accepts bounded optional filters, preserves opaque cursor, and retains public caching', async () => {
  const calls = [];
  const handler = createWormPreviewHandler({ env: ENABLED, markets: async input => {
    calls.push(input);
    return { markets: [], nextCursor: null, hasMore: false, filters: { category: input.category, q: input.q } };
  } });
  const filtered = await request(handler, `view=markets&${new URLSearchParams({
    limit: '100', cursor: 'opaque.Token+/=?&', category: 'weather', q: '  Mexico  City ',
  })}`);
  assert.equal(filtered.code, 200);
  const { fetchImpl, now, ...parameters } = calls[0];
  assert.equal(typeof fetchImpl, 'function');
  assert.equal(typeof now, 'function');
  assert.deepEqual(parameters, { limit: 100, cursor: 'opaque.Token+/=?&', category: 'weather', q: 'Mexico City', sort: null, sport: null, league: null });
  assert.match(filtered.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
  assert.equal(filtered.body.policy.tradingEnabled, false);
  await request(handler, 'view=markets');
  const { fetchImpl: ignored, now: defaultClock, ...defaults } = calls[1];
  assert.equal(defaultClock, now);
  assert.deepEqual(defaults, { limit: 20, cursor: null, category: null, q: null, sort: null, sport: null, league: null });
  await request(handler, 'view=markets&sort=trending');
  assert.equal(calls[2].sort, 'trending');
  await request(handler, 'view=markets&category=sports&sport=football&league=nfl');
  assert.deepEqual([calls[3].sport, calls[3].league], ['football', 'nfl']);
  const tagged = await request(handler, 'view=markets&category=politics&tag=mexico-election&resolutionAfter=1799999700&cursor=next%2Bpage');
  assert.equal(tagged.code, 200);
  assert.deepEqual([calls[4].category, calls[4].tag, calls[4].resolutionAfter, calls[4].cursor],
    ['politics', 'mexico-election', 1_799_999_700, 'next+page']);
});

test('Neta can page by provider event with two child previews and a stable cursor', async () => {
  const calls = [];
  const markets = ['1', '2', '3'].map(suffix => ({
    condition_id: ID.slice(0, -1) + suffix, title: 'Aliens confirmed?', category: 'wtf', state: 'open',
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  }));
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async (target) => {
    calls.push(new URL(target));
    return new Response(JSON.stringify({ data: [{ result_type: 'event',
      summary: { condition_id: ID, title: 'Alien disclosure', category: 'wtf', markets } }],
    meta: { next_cursor: 'event+cursor' } }));
  } });
  const page = await request(handler, 'view=markets&category=wtf&group=event&limit=1&cursor=event%2Bcursor');
  assert.equal(page.code, 200);
  assert.equal(calls[0].searchParams.get('result_type'), 'event');
  assert.equal(calls[0].searchParams.get('cursor'), 'event+cursor');
  assert.equal(page.body.data.nextCursor, 'event+cursor');
  assert.deepEqual(page.body.data.markets.map(row => [row.id, row.eventId]),
    markets.slice(0, 2).map(row => [row.condition_id, ID]));
  assert.equal((await request(handler, 'view=markets&category=sports&group=event')).code, 400);
  assert.equal((await request(handler, 'view=markets&category=wtf&tag=oscars&group=event')).code, 400);
  assert.equal(calls.length, 1);
});

test('Spanish catalog and detail use localized overlays while preserving Worm source and deadline', async () => {
  const source = {
    id: ID, title: '25°C or higher', eventTitle: 'Highest temperature in Mexico City on December 3?',
    description: 'Resolution uses MMMX observations.', rules: ['Per the station.'],
    resolutionAt: '2026-12-03T12:00:00.000Z',
    outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  };
  const handler = createWormPreviewHandler({
    env: ENABLED, markets: async () => ({ markets: [source], nextCursor: 'opaque' }),
    market: async () => source, fetchImpl: () => assert.fail('No translation credential'),
  });
  const en = await request(handler, 'view=markets&lang=en');
  assert.deepEqual(en.body.data.markets[0], source);
  const es = await request(handler, 'view=markets&lang=es');
  assert.equal(es.body.data.nextCursor, 'opaque');
  assert.equal(es.body.data.markets[0].translations.es.title, '25°C o más');
  const { translations, ...detail } = (await request(handler, `view=market&marketId=${ID}&lang=es`)).body.data;
  assert.deepEqual(detail, source);
  assert.deepEqual(translations.es.outcomes, [{ is_yes: true, text: 'Sí' }, { is_yes: false, text: 'No' }]);
  assert.equal(translations.es.source, 'glossary');
});

test('trade quotes use the directional MXN rate and fail closed on stale FX', async () => {
  const submitted = [];
  const handler = createWormPreviewHandler({
    env: ENABLED, now: () => NOW,
    fx: async () => ({ bid: '20', ask: '25', timeMs: NOW - 1_000 }),
    trade: async ({ marketId, side, outcome, usdcAmount }) => {
      submitted.push({ marketId, side, outcome, usdcAmount });
      return { side, executable: true, feeCapStatus: 'verified' };
    },
  });
  for (const side of ['buy', 'sell']) {
    for (const mxnAmount of [100, 300, 1000]) {
      const { code, body, headers } = await request(handler, `view=trade&marketId=${ID}&outcome=no&side=${side}&mxnAmount=${mxnAmount}`);
      assert.equal(code, 200);
      assert.equal(headers['Cache-Control'], 'no-store');
      const rate = side === 'buy' ? 25 : 20;
      assert.deepEqual(submitted.at(-1), { marketId: ID, outcome: 'no', side, usdcAmount: (mxnAmount / rate).toFixed(6) });
      assert.equal(body.data.mxnAmount, mxnAmount);
      assert.equal(body.data.feeCapBps, 500);
      assert.equal(body.data.feeCapStatus, 'unverified');
      assert.equal(body.data.matchingBuilderRevenueMxn, '0');
      assert.equal(body.data.executable, false);
      assert.equal(body.policy.leverage, 1);
      assert.equal(body.policy.subsidizesVenueFees, false);
    }
  }
  const staleHandler = createWormPreviewHandler({
    env: ENABLED, now: () => NOW,
    fx: async () => ({ bid: '20', ask: '25', timeMs: NOW - 120_000 }),
    trade: () => assert.fail('Unexpected Worm lookup'),
  });
  assert.equal((await request(staleHandler, `view=trade&marketId=${ID}&outcome=yes&side=buy&mxnAmount=100`)).body.error, 'stale_fx');
});

test('anonymous funding comparisons receive the direction and ticket with zero subsidy', async () => {
  const handler = createWormPreviewHandler({
    env: ENABLED,
    funding: async ({ direction, mxnAmount, ...context }) => {
      assert.equal(context.allowMeldQuote, false);
      assert.equal(context.usdcAmount, undefined);
      return { direction, mxnAmount };
    },
  });
  for (const direction of ['deposit', 'cashout']) {
    for (const mxnAmount of [100, 300, 1000]) {
      const { code, body } = await request(handler, `view=funding&direction=${direction}&mxnAmount=${mxnAmount}`);
      assert.equal(code, 200);
      assert.deepEqual(body.data, { direction, mxnAmount });
      assert.equal(body.policy.fundingEnabled, false);
      assert.equal(body.policy.subsidizesFunding, false);
    }
  }
});


test('funding only enables credentialed Meld reads for a signed-in preview session', async () => {
  const body = 'view=funding&direction=cashout&mxnAmount=300&usdcAmount=15.000001';
  for (const [enabled, signedIn, expected] of [['false', true, false], ['true', false, false], ['true', true, true]]) {
    const handler = createWormPreviewHandler({
      env: { ...ENABLED, WORM_MELD_ENABLED: enabled },
      session: () => signedIn ? { sub: 'test-suborg' } : null,
      funding: async ({ allowMeldQuote, usdcAmount }) => ({ allowMeldQuote, usdcAmount }),
    });
    const result = await request(handler, body);
    assert.equal(result.code, 200);
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.equal(result.headers['Vercel-CDN-Cache-Control'], undefined);
    assert.deepEqual(result.body.data, { allowMeldQuote: expected, usdcAmount: '15.000001' });
  }
});

test('successful public catalog/detail/history reads are cacheable and failures are not', async () => {
  const sample = async () => ({ source: 'worm' });
  const handler = createWormPreviewHandler({ env: ENABLED, markets: sample, market: sample, history: sample, book: sample });
  for (const view of ['markets', 'market', 'history']) {
    const query = view === 'markets' ? 'view=markets' : `view=${view}&marketId=${ID}`;
    const result = await request(handler, query);
    assert.equal(result.code, 200);
    assert.match(result.headers['Vercel-CDN-Cache-Control'], /s-maxage=\d+/);
  }
  const book = await request(handler, `view=book&marketId=${ID}&outcome=yes`);
  assert.equal(book.headers['Cache-Control'], 'no-store');
  const bad = await request(handler, 'view=history&marketId=bad');
  assert.equal(bad.code, 400);
  assert.equal(bad.headers['Vercel-CDN-Cache-Control'], undefined);
});


test('native detail accepts bounded history windows and uncached outcome depth', async () => {
  const handler = createWormPreviewHandler({
    env: ENABLED,
    history: async ({ marketId, range = '24h' }) => ({ marketId, range }),
    book: async ({ marketId, outcome, depth = 100 }) => ({ marketId, outcome, depthLimit: depth }),
  });
  for (const range of ['24h', '7d', '30d']) {
    const result = await request(handler, `view=history&marketId=${ID}&range=${range}`);
    assert.deepEqual(result.body.data, { marketId: ID, range });
    assert.match(result.headers['Vercel-CDN-Cache-Control'], /s-maxage=600/);
  }
  const result = await request(handler, `view=book&marketId=${ID}&outcome=no&depth=5`);
  assert.deepEqual(result.body.data, { marketId: ID, outcome: 'no', depthLimit: 5 });
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.headers['Vercel-CDN-Cache-Control'], undefined);
});

test('card books read one side from Worm, cache both outcomes and tolerate a missing book', async () => {
  const other = '2' + ID.slice(1);
  let current = NOW;
  const calls = [];
  const handler = createWormPreviewHandler({ env: ENABLED, now: () => current, book: async params => {
    calls.push(params);
    if (params.marketId === other && params.outcome === 'yes') throw new Error('Unlisted');
    return { bestBid: params.outcome === 'yes' ? '0.44849' : '0.55',
      bestAsk: params.outcome === 'yes' ? null : '0.56', observedAt: new Date(current).toISOString() };
  } });
  const query = 'view=card_books&marketIds=' + [ID, other].join(',');
  const [first, concurrent] = await Promise.all([request(handler, query), request(handler, query)]);
  assert.equal(first.code, 200);
  assert.deepEqual(first.body, concurrent.body);
  assert.deepEqual(calls.map(({ marketId, outcome, depth }) => ({ marketId, outcome, depth })), [
    { marketId: ID, outcome: 'yes', depth: 1 },
    { marketId: other, outcome: 'yes', depth: 1 }, { marketId: other, outcome: 'no', depth: 1 },
  ]);
  assert.equal(first.body.policy.tradingEnabled, false);
  const yes = { bestBid: '0.44849', bestAsk: null, observedAt: new Date(NOW).toISOString() };
  const no = { bestBid: null, bestAsk: '0.55151', observedAt: yes.observedAt };
  const missing = { bestBid: null, bestAsk: null, observedAt: null };
  assert.deepEqual(first.body.data.books, [
    { marketId: ID, ...yes, outcomes: { yes, no } },
    { marketId: other, ...missing, outcomes: { yes: missing, no: { bestBid: '0.55', bestAsk: '0.56', observedAt: yes.observedAt } } },
  ]);
  assert.equal(first.headers['Cache-Control'], 'no-store');

  current += 10_000;
  const cached = await request(handler, query);
  assert.equal(calls.length, 5);
  assert.equal(cached.body.data.books[0].observedAt, new Date(NOW).toISOString());

  current += 20_000;
  const refreshed = await request(handler, 'view=card_books&marketIds=' + ID);
  assert.equal(calls.length, 6);
  assert.equal(refreshed.body.data.books[0].observedAt, new Date(current).toISOString());
  assert.equal(refreshed.headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=10');

  for (const ids of ['', 'bad', [ID, ID].join(','), Array.from({ length: 7 }, (_, index) => (index + 1) + ID.slice(1)).join(',')]) {
    assert.equal((await request(handler, 'view=card_books&marketIds=' + ids)).code, 400);
  }
  assert.equal(calls.length, 6);
});

test('sports event detail reads all open contracts by provider event ID and localizes the complete result', async () => {
  const market = (suffix, state, category = 'sports') => ({
    condition_id: ID.slice(0, -1) + suffix, title: 'Draw', description: 'Soccer fixture rules',
    state, category, outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  });
  const event = {
    condition_id: ID, title: 'Al Hilal vs. Al Diraiyah', category: 'sports',
    markets: [market('1', 'resolved'), market('2', 'open'), market('3', 'open'), market('4', 'open'), market('5', 'open', 'weather')],
  };
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async (target, options) => {
    assert.equal(target, `https://api.worm.wtf/events/${ID}/`);
    assert.equal(options.credentials, 'omit');
    return Response.json({ data: event, error: null });
  }, localizeMarkets: async rows => rows.map(row => ({ ...row, translations: { es: { title: 'Empate' } } })) });
  const result = await request(handler, `view=sports_event&eventId=${ID}&lang=es`);
  assert.equal(result.code, 200);
  assert.equal(result.body.data.eventId, ID);
  assert.equal(result.body.policy.tradingEnabled, false);
  assert.equal(result.body.policy.fundingEnabled, false);
  assert.deepEqual(result.body.data.markets.map(row => row.id), event.markets.slice(1, 4).map(row => row.condition_id));
  assert.ok(result.body.data.markets.every(row => row.eventId === ID && row.eventTitle === event.title && row.translations.es.title === 'Empate'));
  assert.equal((await request(handler, 'view=sports_event&eventId=../markets')).code, 400);
  event.markets[1].event = { condition_id: ID.slice(0, -1) + '1' };
  assert.equal((await request(handler, `view=sports_event&eventId=${ID}`)).code, 502);
});

test('sports catalog forwards the documented read-only taxonomy and preserves exact filter slugs', async () => {
  const calls = [];
  const handler = createWormPreviewHandler({ env: ENABLED, fetchImpl: async (target, options) => {
    calls.push(target);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.method ?? 'GET', 'GET');
    return Response.json({ error: null, data: [{ slug: 'soccer', name: ' Soccer ', leagues: [
      { slug: 'bra.1', name: ' Brazil Serie A ' },
      { slug: 'bra.1', name: 'Duplicate title' },
      { slug: 'esp.copa_del_rey', name: 'Copa del Rey' },
      { slug: '../sports', name: 'Bad slug' },
    ] }] });
  } });
  assert.equal((await request(handler, 'view=sports_catalog&sport=soccer')).code, 400);
  assert.equal((await request(handler, 'view=sports_catalog', 'POST')).code, 405);
  const result = await request(handler, 'view=sports_catalog');
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.data, { source: 'worm', readOnly: true, sports: [
    { slug: 'soccer', name: 'Soccer', leagues: [
      { slug: 'bra.1', name: 'Brazil Serie A' },
      { slug: 'esp.copa_del_rey', name: 'Copa del Rey' },
    ] },
  ] });
  assert.equal(result.headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=300');
  assert.deepEqual(calls, ['https://api.worm.wtf/sports/']);
});

test('soccer card data is optional read-only metadata scoped to a single verified event', async () => {
  const calls = [];
  const handler = createWormPreviewHandler({ env: ENABLED, soccerCard: async ({ eventId }) => {
    calls.push(eventId);
    return { eventId, priceSource: 'last_trade', outcomes: [], readOnly: true };
  } });
  for (const query of ['view=soccer_card', 'view=soccer_card&eventId=../markets', `view=soccer_card&eventId=${ID}&sport=soccer`]) {
    assert.equal((await request(handler, query)).code, 400);
  }
  const result = await request(handler, `view=soccer_card&eventId=${ID}`);
  assert.equal(result.code, 200);
  assert.equal(result.body.data.eventId, ID);
  assert.equal(result.headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=30, stale-while-revalidate=30');
  assert.deepEqual(calls, [ID]);
});

test('frozen soccer cards retain approved match results when Worm returns incomplete or unavailable detail', async () => {
  const eventId = 'G4qq8uDwY1XRYGa3mAivk6fqY3mWvmZePtbNvABv9KDL';
  const query = `view=soccer_card&eventId=${eventId}`;
  const buildHandler = soccerCard => createWormPreviewHandler({
    env: { ...ENABLED, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'worm-tournament', WORM_TOURNAMENT_CATALOG_FROZEN: 'true' },
    sharedStore: null, now: () => Date.UTC(2026, 11, 7, 22), soccerCard,
  });
  const available = buildHandler(async () => ({ eventId, outcomes: [] }));
  const unavailable = buildHandler(async () => { throw new Error('Worm is unavailable'); });
  const first = await request(available, query);
  assert.equal(first.code, 200);
  assert.deepEqual(first.body.data.outcomes.map(({ role, title }) => [role, title]), [
    ['home', 'CF Cruz Azul'], ['draw', 'Draw'], ['away', 'CD Guadalajara'],
  ]);
  assert.deepEqual((await request(unavailable, query)).body, first.body);
  const liveOutcomes = first.body.data.outcomes.map(row => ({ ...row, yesPrice: 0.32 }));
  const live = buildHandler(async () => ({ eventId, outcomes: liveOutcomes }));
  assert.deepEqual((await request(live, query)).body.data.outcomes, liveOutcomes);
});

test('Worm preview forwards selected geography and rejects arbitrary or ambiguous scopes', async () => {
  const calls = [];
  const handler = createWormPreviewHandler({ env: ENABLED, markets: async input => {
    calls.push(input);
    return { markets: [], nextCursor: null };
  } });
  assert.equal((await request(handler, 'view=markets&category=politics&geo=latam&cursor=region-page')).code, 200);
  assert.equal(calls[0].geo, 'latam');
  assert.equal(calls[0].category, 'politics');
  assert.equal(calls[0].cursor, 'region-page');
  assert.equal((await request(handler, 'view=markets&geo=../../latam')).code, 400);
  assert.equal((await request(handler, 'view=markets&category=politics&geo=mexico&tag=mexico-election')).code, 400);
  assert.equal(calls.length, 1);
});

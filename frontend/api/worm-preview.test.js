import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormPreviewHandler } from './worm-preview.js';

const NOW = Date.UTC(2026, 10, 25);
const PATH = '/api/worm-preview';
const ID = '5N5PfUTFJJGT1YXJ6p5meUrcXFkRQaBdP1MoT7k36wx6';
const ENABLED = { WORM_PREVIEW_ENABLED: 'true' };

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

test('Worm has an independent read-only gate and validates before reading providers', async () => {
  const never = () => assert.fail('Unexpected provider lookup');
  const deps = { markets: never, history: never, book: never, trade: never, funding: never };
  const disabled = createWormPreviewHandler({ ...deps, env: { MXN_CHECKOUT_ENABLED: 'true' } });
  assert.equal((await request(disabled, 'view=markets')).body.error, 'worm_preview_disabled');
  const handler = createWormPreviewHandler({ ...deps, env: ENABLED });
  assert.equal((await request(handler, 'view=markets', 'POST')).code, 405);
  for (const invalid of [
    'view=markets&view=markets', 'view=markets&limit=1000', 'view=markets&limit=0',
    'view=markets&limit=01', 'view=markets&cursor=', 'view=markets&cursor=line%0Abreak',
    'view=markets&category=made-up', 'view=markets&q=a', 'view=markets&sort=created',
    'view=markets&lang=fr', 'view=markets&lang=es&lang=en',
    'view=markets&category=crypto&sport=soccer', 'view=markets&category=sports&league=nfl',
    'view=markets&cursor=a&cursor=b',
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
  const { fetchImpl, ...parameters } = calls[0];
  assert.equal(typeof fetchImpl, 'function');
  assert.deepEqual(parameters, { limit: 100, cursor: 'opaque.Token+/=?&', category: 'weather', q: 'Mexico City', sort: null, sport: null, league: null });
  assert.match(filtered.headers['Vercel-CDN-Cache-Control'], /s-maxage=30/);
  assert.equal(filtered.body.policy.tradingEnabled, false);
  await request(handler, 'view=markets');
  const { fetchImpl: ignored, ...defaults } = calls[1];
  assert.deepEqual(defaults, { limit: 20, cursor: null, category: null, q: null, sort: null, sport: null, league: null });
  await request(handler, 'view=markets&sort=trending');
  assert.equal(calls[2].sort, 'trending');
  await request(handler, 'view=markets&category=sports&sport=football&league=nfl');
  assert.deepEqual([calls[3].sport, calls[3].league], ['football', 'nfl']);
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
    assert.match(result.headers['Vercel-CDN-Cache-Control'], /s-maxage=120/);
  }
  const result = await request(handler, `view=book&marketId=${ID}&outcome=no&depth=5`);
  assert.deepEqual(result.body.data, { marketId: ID, outcome: 'no', depthLimit: 5 });
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.headers['Vercel-CDN-Cache-Control'], undefined);
});

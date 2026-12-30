import assert from 'node:assert/strict';
import test from 'node:test';
import handler from './worm-storefront-news.js';

function request(method = 'GET') {
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return handler({ method, headers: {} }, response).then(() => response);
}

test('storefront serves cached publisher headlines without contacting the legacy database', async t => {
  const env = {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'main',
    DATABASE_URL: 'postgresql://test:test@old-points.example.neon.tech/points',
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = value;
  }

  const title = 'El Congreso de México debate una reforma electoral';
  const rss = `<rss><channel><item><title>${title}</title>
    <link>https://publisher.example.test/reforma</link>
    <description>Los legisladores debaten la propuesta.</description>
    <enclosure url="https://publisher.example.test/reforma.jpg" />
    </item></channel></rss>`;
  const fetchCalls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const parsed = new URL(url);
    fetchCalls.push(parsed);
    return new Response(parsed.hostname === 'news.google.com' && parsed.pathname === '/rss/search' ? rss : '');
  });

  assert.equal((await request()).statusCode, 404);
  process.env.VERCEL_GIT_COMMIT_REF = 'codex/worm-storefront-preview';
  const rejected = await request('POST');
  assert.equal(rejected.statusCode, 405);
  assert.equal(rejected.headers.Allow, 'GET');
  assert.equal(fetchCalls.length, 0);

  const result = await request();
  assert.equal(result.statusCode, 200);
  assert.match(result.headers['Vercel-CDN-Cache-Control'], /s-maxage=300/);
  assert.equal(Object.hasOwn(result.body, 'debug'), false);
  assert.ok(result.body.items.some(item => item.title === title && item.publishedAtSource === 'first-seen'));
  assert.equal(fetchCalls.some(url => url.hostname.endsWith('.neon.tech')), false);
  const fetchCount = fetchCalls.length;
  assert.equal((await request()).statusCode, 200);
  assert.equal(fetchCalls.length, fetchCount);
});

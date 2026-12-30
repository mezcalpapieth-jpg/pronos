import { WORM_CARD_BOOK_BATCH_SIZE } from '../shared/worm-card-books.js';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3333');
const localhost = origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname);
const preview = origin.protocol === 'https:' && origin.hostname.endsWith('.vercel.app') && !origin.port;
if ((!localhost && !preview) || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) {
  throw new Error('Provide the isolated Preview origin or a local test origin.');
}

const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const headers = preview && bypass ? { 'x-vercel-protection-bypass': bypass } : {};
const results = [];
async function warm(query) {
  const url = new URL(`/api/worm-preview?${new URLSearchParams(query)}`, origin);
  const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
  results.push({ view: query.view, category: query.category, status: response.status });
  if (response.headers.get('x-pronos-worm-storefront') !== 'preview') throw new Error('Storefront Preview marker is missing.');
  if (response.status === 429) throw new Error('Worm is rate limited. A later warm run can retry.');
  if (!response.ok) return null;
  const { data, policy } = await response.json();
  if (policy.mode !== 'read_only' || policy.tradingEnabled || policy.fundingEnabled) {
    throw new Error('The deployment is outside the read-only profile.');
  }
  return data;
}

try {
  const home = await warm({ view: 'markets', limit: 64, sort: 'trending', lang: 'es' });
  if (!home) throw new Error('The homepage catalog could not be warmed.');
  const ids = [...new Set(home.markets.slice(0, 12).map(market => market.id))];
  for (let offset = 0; offset < ids.length; offset += WORM_CARD_BOOK_BATCH_SIZE) {
    await warm({ view: 'card_books', marketIds: ids.slice(offset, offset + WORM_CARD_BOOK_BATCH_SIZE).sort().join(',') });
  }
  for (const category of ['sports', 'politics', 'finance', 'crypto']) {
    await warm({ view: 'markets', limit: 64, category, sort: 'trending', lang: 'es' });
  }
  await warm({ view: 'featured', lang: 'es' });
  if (results.some(result => result.status !== 200)) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify(results, null, 2));
}

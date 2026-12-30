import { getMexicanNews } from './_lib/news-mexico.js';
import { clientIp, rateLimit } from './_lib/rate-limit.js';
import { getWormStorefrontMode } from './_lib/worm-storefront-mode.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!getWormStorefrontMode()) return res.status(404).json({ error: 'not_found' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  if (rateLimit(req, res, {
    key: `storefront-news:${clientIp(req)}`, limit: 60, windowMs: 60_000,
  })) return;

  const { debug, ...feed } = await getMexicanNews({ persistFirstSeen: false });
  if (!feed.fetchedAt || !feed.items.length) return res.status(503).json({ error: 'news_unavailable' });

  res.setHeader('Cache-Control', 'public, max-age=60');
  res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=300');
  return res.status(200).json(feed);
}

import { neon } from '@neondatabase/serverless';
import { getWormStorefrontDatabaseUrl } from './worm-storefront-mode.js';

export function wormStorefrontQuery(env, sqlFor = neon) {
  const connectionString = getWormStorefrontDatabaseUrl(env);
  if (!connectionString) return null;
  const sql = sqlFor(connectionString);
  return (statement, params = []) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(5_000) },
  });
}

export function createWormStorefrontFeaturedPins(env) {
  const query = wormStorefrontQuery(env);
  return async () => {
    if (!query) return [];
    const rows = await query(`
      SELECT market_id AS id, created_at AS "updatedAt" FROM public.worm_storefront_pins
      ORDER BY created_at DESC, market_id LIMIT 10
    `);
    return rows.map(row => ({ kind: 'market', ...row }));
  };
}

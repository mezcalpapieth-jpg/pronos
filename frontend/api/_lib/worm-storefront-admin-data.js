import { neon } from '@neondatabase/serverless';
import { wormFeaturedKey } from './worm-featured.js';
import { getWormStorefrontDatabaseUrl } from './worm-storefront-mode.js';

const EVENT_PREFIX = 'worm-featured:event:';
const PIN_DETAILS_PREFIX = 'worm-pin-v1:';

export function wormStorefrontQuery(env, sqlFor = neon) {
  const connectionString = getWormStorefrontDatabaseUrl(env);
  if (!connectionString) return null;
  const sql = sqlFor(connectionString);
  return (statement, params = []) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(5_000) },
  });
}

function readPinDetails(title) {
  // Existing pins store a plain title. New pins use the same text column to keep category and date metadata.
  if (title.startsWith(PIN_DETAILS_PREFIX)) {
    try {
      const { question, category, league, eventId, startAt, resolutionAt } = JSON.parse(title.slice(PIN_DETAILS_PREFIX.length));
      if (typeof question === 'string') return { question, category, league, eventId, startAt, resolutionAt };
    } catch { /* Treat any unrecognized value as a plain legacy title. */ }
  }
  return { question: title };
}

export async function listWormStorefrontPins(query, { includeDetails = false, marketsOnly = false, limit = null } = {}) {
  const rows = await query(`
    SELECT market_id AS key, title, created_at AS "updatedAt" FROM public.worm_storefront_pins
    WHERE NOT $1::boolean OR market_id NOT LIKE $2
    ORDER BY created_at DESC, market_id LIMIT $3
  `, [marketsOnly, `${EVENT_PREFIX}%`, limit]);
  return rows.flatMap(({ key, title, updatedAt }) => {
    const kind = key.startsWith(EVENT_PREFIX) ? 'event' : 'market';
    const id = kind === 'event' ? key.slice(EVENT_PREFIX.length) : key;
    const expectedKey = wormFeaturedKey(kind, id);
    if (!expectedKey || (kind === 'event' && key !== expectedKey)) return [];
    return [{ kind, id, updatedAt, ...(includeDetails ? { details: readPinDetails(title) } : {}) }];
  });
}

export async function setWormStorefrontPin(query, { kind, id, featured, details }) {
  const key = kind === 'event' ? wormFeaturedKey(kind, id) : id;
  if (featured) {
    const { question, category, league, eventId, startAt, resolutionAt } = details;
    const title = `${PIN_DETAILS_PREFIX}${JSON.stringify({ question, category, league, eventId, startAt, resolutionAt })}`;
    await query(`
      INSERT INTO public.worm_storefront_pins AS pin (market_id, title) VALUES ($1, $2)
      ON CONFLICT (market_id) DO UPDATE SET title = EXCLUDED.title WHERE pin.title IS DISTINCT FROM EXCLUDED.title
    `, [key, title]);
  } else {
    await query('DELETE FROM public.worm_storefront_pins WHERE market_id = $1', [key]);
  }
  return { kind, id, featured };
}

export function createWormStorefrontFeaturedPins(env, sqlFor) {
  const query = wormStorefrontQuery(env, sqlFor);
  return async () => {
    if (!query) return [];
    const pins = await listWormStorefrontPins(query, { limit: 10 });
    return pins.map(pin => pin.kind === 'event' ? { ...pin, linkToEvent: true } : pin);
  };
}

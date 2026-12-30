const STOREFRONT_BRANCHES = new Set(['codex/worm-storefront-preview', 'worm-waitlist']);

export function getWormStorefrontMode(env = process.env) {
  if (env.VERCEL === '1') {
    if (!STOREFRONT_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF)) return null;
    if (env.VERCEL_ENV === 'preview') return 'preview';
    if (env.VERCEL_ENV === 'production' && env.WORM_STOREFRONT_PRODUCTION_ENABLED === 'true') {
      return 'production';
    }
  }
  return !env.VERCEL_ENV && env.WORM_STOREFRONT_PREVIEW === 'true' ? 'preview' : null;
}

function databaseTarget(value) {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) return null;
    return { host: url.hostname.replace(/-pooler\./, '.'), database: decodeURIComponent(url.pathname) };
  } catch {
    return null;
  }
}

export function getWormStorefrontDatabaseUrl(env = process.env) {
  const connectionString = env.WORM_STOREFRONT_DATABASE_URL?.trim();
  const target = databaseTarget(connectionString);
  const legacy = databaseTarget(env.DATABASE_URL?.trim());
  if (!target?.host.endsWith('.neon.tech')) return null;
  if (target.host === legacy?.host && target.database === legacy.database) return null;
  const expectedTarget = env.WORM_STOREFRONT_NEON_TARGET?.trim();
  if (expectedTarget && `${target.host}${target.database}` !== expectedTarget) return null;
  return connectionString;
}

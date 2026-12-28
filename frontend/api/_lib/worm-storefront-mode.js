export const STOREFRONT_PREVIEW_BRANCH = 'codex/worm-storefront-preview';

export function isWormStorefrontPreview(env = process.env) {
  if (env.VERCEL === '1') {
    return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === STOREFRONT_PREVIEW_BRANCH;
  }
  return !env.VERCEL_ENV && env.WORM_STOREFRONT_PREVIEW === 'true';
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
  return connectionString;
}

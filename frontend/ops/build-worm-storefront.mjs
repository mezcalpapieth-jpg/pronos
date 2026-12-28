import { spawnSync } from 'node:child_process';
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getWormStorefrontDatabaseUrl, getWormStorefrontMode } from '../api/_lib/worm-storefront-mode.js';

const frontend = new URL('../', import.meta.url);
const env = {
  ...process.env, MXN_CHECKOUT_ENABLED: 'false', VITE_MXN_CHECKOUT_ENABLED: 'false', WORM_MELD_ENABLED: 'false',
};
const mode = getWormStorefrontMode(env);
if (env.VERCEL && !mode) {
  throw new Error('The Worm storefront is only available on its configured Vercel branch.');
}
if (mode === 'production' && !getWormStorefrontDatabaseUrl(env)) {
  throw new Error('The production Worm storefront requires a dedicated Neon database.');
}

function runNpm(args, extraEnvironment = {}) {
  const result = spawnSync('npm', args, {
    cwd: fileURLToPath(frontend), env: { ...env, ...extraEnvironment }, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (env.VERCEL === '1') {
  runNpm(['--prefix', 'app', 'install', '--no-audit', '--no-fund', '--ignore-scripts'], { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' });
}
runNpm(['--prefix', 'app', 'run', 'build:worm-storefront']);
const publicDirectory = new URL('storefront-public/', frontend);
await mkdir(publicDirectory, { recursive: true });
await cp(new URL('worm-storefront/', frontend), new URL('worm-storefront/', publicDirectory), { recursive: true });

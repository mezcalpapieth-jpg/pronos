const browserStorage = {
  path: '/node_modules/@turnkey/sdk-browser/dist/storage.mjs',
  identifiers: [
    ['@turnkey/session/v2', '@pronos-solana/turnkey/session/v2'],
    ['@turnkey/client', '@pronos-solana/turnkey/client'],
  ],
};
const signingStorage = {
  path: '/node_modules/@turnkey/indexed-db-stamper/dist/index.mjs',
  identifiers: [['TurnkeyStamperDB', 'PronosSolanaTurnkeyStamperDB']],
};
const storageModules = [browserStorage, signingStorage];

export function solanaTurnkeyStorage() {
  const transformed = new Set();
  let building = false;

  return {
    name: 'solana-turnkey-storage',
    enforce: 'pre',
    config() {
      // Dev must load the same ESM modules through this plugin.
      return { optimizeDeps: { exclude: ['@turnkey/sdk-browser', '@turnkey/indexed-db-stamper'] } };
    },
    configResolved(config) {
      building = config.command === 'build';
    },
    transform(code, id) {
      const storageModule = storageModules.find(({ path }) => id.split('?')[0].endsWith(path));
      if (!storageModule) return null;

      // The SDK exposes no namespace option for these origin-wide stores. Keep
      // its stamper and activity polling intact by changing the storage names.
      for (const [originalName, scopedName] of storageModule.identifiers) {
        const literal = JSON.stringify(originalName);
        if (code.split(literal).length !== 2) {
          throw new Error(`Turnkey storage changed in ${id}. Expected one ${literal}.`);
        }
        code = code.replace(literal, JSON.stringify(scopedName));
      }
      transformed.add(storageModule);
      return { code, map: null };
    },
    buildEnd(error) {
      if (error || !building) return;
      for (const storageModule of storageModules) {
        if (!transformed.has(storageModule)) {
          throw new Error(`Missing Solana Turnkey storage transform for ${storageModule.path}`);
        }
      }
    },
  };
}

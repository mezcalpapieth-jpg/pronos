import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { solanaTurnkeyStorage } from './solana-turnkey-storage.js';

const browserStorage = new URL('./storage.mjs', import.meta.resolve('@turnkey/sdk-browser'));
const signingStorage = import.meta.resolve('@turnkey/indexed-db-stamper');

test('Solana build namespaces both official Turnkey stores and fails closed on upstream changes', async () => {
  const plugin = solanaTurnkeyStorage();
  plugin.configResolved({ command: 'build' });
  assert.throws(() => plugin.buildEnd(), /Missing Solana Turnkey storage/);
  const browserSource = await readFile(browserStorage, 'utf8');
  const signingSource = await readFile(new URL(signingStorage), 'utf8');

  const browser = plugin.transform(browserSource, fileURLToPath(browserStorage)).code;
  assert.doesNotMatch(browser, /"@turnkey\/(session\/v2|client)"/);
  assert.match(browser, /"@pronos-solana\/turnkey\/session\/v2"/);
  assert.match(browser, /"@pronos-solana\/turnkey\/client"/);

  const signing = plugin.transform(signingSource, fileURLToPath(signingStorage)).code;
  assert.doesNotMatch(signing, /"TurnkeyStamperDB"/);
  assert.match(signing, /"PronosSolanaTurnkeyStamperDB"/);
  assert.equal(plugin.transform(browserSource, '/repo/src/storage.mjs'), null);
  assert.throws(() => plugin.transform('', fileURLToPath(browserStorage)), /Turnkey storage changed/);
  assert.doesNotThrow(() => plugin.buildEnd());
});

test('Solana login and logout leave the Points session and active client intact on the same origin', async () => {
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  } };
  try {
    const points = await import(browserStorage);
    const source = await readFile(browserStorage, 'utf8');
    const { code } = solanaTurnkeyStorage().transform(source, fileURLToPath(browserStorage));
    const windowModule = new URL('./__polyfills__/window.mjs', browserStorage);
    const tournamentSource = code.replace("'./__polyfills__/window.mjs'", JSON.stringify(windowModule.href));
    const tournament = await import(`data:text/javascript,${encodeURIComponent(tournamentSource)}`);

    await points.storeSession('points-token', 'points-client');
    assert.equal(await tournament.getStorageValue(tournament.StorageKeys.Session), undefined);
    await tournament.storeSession('tournament-token', 'tournament-client');
    assert.equal(await tournament.getStorageValue(tournament.StorageKeys.Session), 'tournament-token');
    assert.equal(await points.getStorageValue(points.StorageKeys.Session), 'points-token');
    await points.removeStorageValue(points.StorageKeys.Session);
    assert.equal(await tournament.getStorageValue(tournament.StorageKeys.Session), 'tournament-token');
    await points.storeSession('new-points-token', 'points-client');
    await tournament.removeStorageValue(tournament.StorageKeys.Session);
    await tournament.removeStorageValue(tournament.StorageKeys.Client);
    assert.equal(await points.getStorageValue(points.StorageKeys.Session), 'new-points-token');
    assert.equal(await points.getStorageValue(points.StorageKeys.Client), 'points-client');
    assert.equal(await tournament.getStorageValue(tournament.StorageKeys.Session), undefined);
    assert.equal(await tournament.getStorageValue(tournament.StorageKeys.Client), undefined);
  } finally {
    delete globalThis.window;
  }
});

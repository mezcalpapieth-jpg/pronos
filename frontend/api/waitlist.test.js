import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('asking for a login code never creates an account or a wallet', async () => {
  const source = await read('./points/auth/init-otp.js');
  assert.match(source, /findSuborg\(normalizedEmail\)/);
  assert.match(source, /if \(!account\) return res\.status\(404\)\.json\(\{ error: 'account_not_found' \}\)/);
  assert.doesNotMatch(source, /getOrCreateSuborg|createSubOrganization/);
});

test('joining the waitlist adds and emails only people who are new', async () => {
  const source = await read('./waitlist.js');
  assert.match(source, /ON CONFLICT \(email\) DO NOTHING/);
  assert.match(source, /WHERE NOT EXISTS \(SELECT 1 FROM points_users WHERE LOWER\(email\)/);
  assert.match(source, /added\.length && await sendWaitlistEmail/);
});

test('existing users join the waitlist once, only on the live site and without an email', async () => {
  const source = await read('./waitlist.js');
  const step = source.slice(source.indexOf('async function addExistingUsers'), source.indexOf('let tableReady'));
  assert.match(step, /VERCEL_ENV !== 'production'\) return/);
  assert.match(step, /NOT EXISTS \(SELECT 1 FROM waitlist WHERE source = 'usuario'\)/);
  assert.match(step, /ON CONFLICT \(email\) DO NOTHING/);
  assert.doesNotMatch(step, /sendWaitlistEmail/);
});

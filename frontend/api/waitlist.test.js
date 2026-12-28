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

test('joining the waitlist stores the email and sends nothing', async () => {
  const source = await read('./waitlist.js');
  assert.match(source, /ON CONFLICT \(email\) DO NOTHING/);
  assert.doesNotMatch(source, /resend/i);
});

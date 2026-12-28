import test from 'node:test';
import assert from 'node:assert/strict';
import { needsWaitlist, waitlistSource } from './waitlist.js';

test('the waitlist covers the product but not legal or investor pages', () => {
  for (const path of ['/', '/market', '/portfolio', '/earn', '/r/ana']) assert.equal(needsWaitlist(path), true, path);
  for (const path of ['/privacy', '/terms', '/deck', '/investors']) assert.equal(needsWaitlist(path), false, path);
});

test('waitlist signups keep the campaign that brought them', () => {
  assert.equal(waitlistSource('/points/', '?utm_source=kol_ana', 'instagram'), 'kol_ana');
  assert.equal(waitlistSource('/points/r/Ana_1', '', null), 'ref-Ana_1');
  assert.equal(waitlistSource('/', '?p=ig', 'instagram'), 'instagram');
  assert.equal(waitlistSource('/', '', null), '');
});

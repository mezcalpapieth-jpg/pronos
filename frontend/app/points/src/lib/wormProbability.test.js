import test from 'node:test';
import assert from 'node:assert/strict';
import { wormCents } from './wormProbability.js';

test('formats each observed price to a tenth of a cent and shows absent prices as unavailable', () => {
  assert.equal(wormCents(0.3754), '37.5¢');
  assert.equal(wormCents(0.6686), '66.9¢');
  assert.equal(wormCents(0.5), '50¢');
  assert.equal(wormCents(0.0004), '<0.1¢');
  assert.equal(wormCents(null), '—');
});

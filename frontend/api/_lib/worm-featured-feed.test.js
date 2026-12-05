import assert from 'node:assert/strict';
import test from 'node:test';
import { getWormFeaturedFeed } from './worm-featured-feed.js';
import { WORM_SOLANA_DEMO, isWormSolanaDemoEnabled } from '../../shared/worm-solana-demo.js';

const { eventId, marketId } = WORM_SOLANA_DEMO;
const otherId = '8'.repeat(43);
const nextId = '9'.repeat(43);
const settledId = '7'.repeat(43);
const now = () => Date.UTC(2026, 11, 5);
const future = '2027-01-01T05:00:00.000Z';
const env = {
  WORM_PREVIEW_ENABLED: 'true',
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'worm-tournament',
  WORM_TOURNAMENT_FEATURED_EVENT_ID: eventId,
};
const configuredPin = { kind: 'event', id: eventId, updatedAt: null, linkToEvent: true };

function row(id, lastTradePrice, details) {
  return { id, eventId, state: 'open', lastTradePrice, ...details };
}

test('the Solana feature requires an exact enabled tournament Preview', () => {
  assert.equal(isWormSolanaDemoEnabled(env), true);
  for (const disabled of [undefined, {}, { ...env, WORM_PREVIEW_ENABLED: 'false' },
    { ...env, VERCEL_ENV: 'production' }, { ...env, VERCEL_GIT_COMMIT_REF: 'worm' },
    { ...env, VERCEL_GIT_COMMIT_REF: 'codex/worm-tournament-check' },
    { ...env, VERCEL_GIT_COMMIT_REF: undefined }, { ...env, WORM_TOURNAMENT_FEATURED_EVENT_ID: otherId },
  ]) assert.equal(isWormSolanaDemoEnabled(disabled), false);
});

test('the tournament loads the exact parent with no database and dates its two nearest open contracts', async () => {
  const keys = [];
  const lookedUp = [];
  const children = [row(otherId, '0.14'), row(marketId, '0.682'), row(nextId, '0.308'),
    row(settledId, '0.5', { state: 'resolved' })];
  const feed = await getWormFeaturedFeed({
    env, now,
    event: async input => {
      assert.equal(input.eventId, eventId);
      return { eventId, markets: children };
    },
    market: async ({ marketId: id, includeEventSchedule }) => {
      assert.equal(includeEventSchedule, false);
      lookedUp.push(id);
      return { ...children.find(child => child.id === id), resolutionAt: future };
    },
    readShared: async (key, load, policy) => {
      keys.push({ key, policy });
      return { data: await load() };
    },
  });
  assert.deepEqual(feed.pins, [configuredPin]);
  assert.deepEqual(keys, [{ key: `featured:v2:tournament-event:${eventId}`,
    policy: { freshMs: 180_000, retentionMs: 900_000 } }]);
  assert.deepEqual(lookedUp, [marketId, nextId]);
  assert.deepEqual(feed.markets.map(({ id, resolutionAt }) => [id, resolutionAt]),
    [[marketId, future], [nextId, future], [otherId, undefined]]);
});

test('the configured event loads once ahead of database pins and is available if that database is unavailable', async () => {
  let eventReads = 0;
  const deps = {
    env, now,
    event: async () => {
      eventReads++;
      return { eventId, markets: [row(marketId, '0.5', { resolutionAt: future })] };
    },
    market: async ({ marketId: id }) => row(id, '0.65', { eventId: null }),
  };
  const otherPin = { kind: 'market', id: otherId };
  const feed = await getWormFeaturedFeed({ ...deps, featuredPins: async () => [otherPin, { kind: 'event', id: eventId }] });
  assert.deepEqual(feed.pins, [configuredPin, otherPin]);
  assert.deepEqual(feed.markets.map(row => row.id), [marketId, otherId]);
  assert.equal(eventReads, 1);

  const featuredPins = async () => { throw new Error('database unavailable'); };
  const noDatabase = await getWormFeaturedFeed({ ...deps, featuredPins });
  assert.deepEqual(noDatabase.pins, [configuredPin]);
  assert.deepEqual(noDatabase.markets.map(row => row.id), [marketId]);
  await assert.rejects(getWormFeaturedFeed({ ...deps, env: { ...env, VERCEL_GIT_COMMIT_REF: 'main' }, featuredPins }),
    { message: 'database unavailable' });
});

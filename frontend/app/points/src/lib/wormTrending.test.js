import assert from 'node:assert/strict';
import test from 'node:test';
import { openWormTrendingMarkets, orderWormTrendingCards } from './wormTrending.js';

test('Tendencia puts exact group and market pins first, then alternates categories with at most five cards each', () => {
  const sports = Array.from({ length: 7 }, (_, index) => ({ id: `sports-${index}`, category: 'deportes', source: 'worm' }));
  const finance = { id: 'finance', category: 'finanzas' };
  const standalone = { id: 'standalone', category: 'weather', source: 'worm' };
  const contract = { id: 'contract', eventId: 'game-id', category: 'deportes', source: 'worm' };
  const game = { id: 'game', category: 'deportes', source: 'worm', contracts: [contract] };
  const pins = [{ kind: 'event', id: contract.eventId }, { kind: 'market', id: standalone.id }];
  const result = orderWormTrendingCards([...sports, finance, game, standalone], [...sports, finance, contract, standalone], pins);
  assert.deepEqual(result.map(card => card.id), ['game', 'standalone', 'sports-0', 'finance', 'sports-1', 'sports-2', 'sports-3']);
});

test('Tendencia expires cached children and pins at either deadline while retaining upcoming groups', () => {
  const now = Date.parse('2026-12-05T18:00:00Z');
  const future = '2026-12-05T19:00:00Z';
  const cutoff = '2026-12-05T18:00:00Z';
  const open = { id: 'open', state: 'open', endAt: future };
  const closed = { id: 'closed', state: 'open', endAt: cutoff, resolutionAt: future };
  const upcoming = { id: 'upcoming', state: 'open', upcomingEvent: true };
  const pin = { id: 'pin', state: 'open', resolutionAt: future };
  const markets = [open, closed, upcoming, { id: 'unknown', state: 'open' }];
  const featured = [
    { ...open, title: 'Cached duplicate' },
    { ...closed, endAt: future },
    { id: 'expired-pin', state: 'open', endAt: future, resolutionAt: cutoff },
    { id: 'settled-pin', state: 'resolved', endAt: future },
    pin,
  ];
  assert.deepEqual(openWormTrendingMarkets(markets, featured, now), [open, upcoming, pin]);
  assert.deepEqual(openWormTrendingMarkets(markets, featured, Date.parse(future)), [upcoming]);
});

test('Tendencia fills missing catalog schedules from open pins without restoring closed markets', () => {
  const now = Date.parse('2026-12-05T18:00:00Z');
  const future = '2026-12-05T19:00:00Z';
  const missing = { id: 'missing-schedule', state: 'open', title: 'Catalog title', endAt: 'invalid' };
  const upcoming = { id: 'upcoming', state: 'open', upcomingEvent: true };
  const closed = { id: 'closed', state: 'closed' };
  const expired = { id: 'expired', state: 'open', endAt: future, resolutionAt: '2026-12-05T17:00:00Z' };
  const unverified = { id: 'unverified', state: 'open' };
  const markets = [missing, upcoming, closed, expired, unverified];
  const featured = [
    { id: missing.id, state: 'open', title: 'Cached title', endAt: future },
    { id: upcoming.id, state: 'open', endAt: future },
    { id: closed.id, state: 'open', endAt: future },
    { id: expired.id, state: 'open', endAt: future },
    { id: unverified.id, state: 'resolved', endAt: future },
  ];
  assert.deepEqual(openWormTrendingMarkets(markets, featured, now), [
    { ...missing, endAt: future, resolutionAt: null },
    upcoming,
  ]);
  assert.deepEqual(openWormTrendingMarkets(markets, featured, Date.parse(future)), [upcoming]);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { openWormTrendingMarkets, orderWormTrendingCards } from './wormTrending.js';

test('Tendencia expires ordinary and featured Worm cards while retaining provider-confirmed open events', () => {
  const cutoff = '2026-12-05T12:00:00Z';
  const future = '2026-12-05T13:00:00Z';
  const ordinary = [
    { id: 'expired', state: 'open', resolutionAt: cutoff },
    { id: 'short-window', state: 'open', endAt: cutoff, resolutionAt: future, upcomingEvent: true },
    { id: 'event-without-exact-resolution', state: 'open', upcomingEvent: true },
    { id: 'missing-schedule', state: 'open' },
    { id: 'resolved', state: 'resolved', resolutionAt: future },
    { id: 'shared', state: 'open', resolutionAt: future },
  ];
  const featured = [
    { id: 'old-pin', state: 'open', endAt: cutoff },
    { id: 'shared', state: 'open', endAt: future },
    { id: 'new-pin', state: 'open', endAt: future },
  ];
  const now = Date.parse(cutoff);
  assert.deepEqual(openWormTrendingMarkets(ordinary, featured, now - 1).map(market => market.id), [
    'expired', 'short-window', 'event-without-exact-resolution', 'shared', 'old-pin', 'new-pin',
  ]);
  assert.deepEqual(openWormTrendingMarkets(ordinary, featured, now), [ordinary[2], ordinary[5], featured[2]]);
});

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

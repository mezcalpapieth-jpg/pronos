import assert from 'node:assert/strict';
import test from 'node:test';
import { orderWormTrendingCards } from './wormTrending.js';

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

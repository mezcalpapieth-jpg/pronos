import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectWormResolution } from './worm-resolution-review.mjs';

const childId = '8muWnbdkcohe5xFpnbCjBLy4ELqcFzzJpQUmpna9vbRa';
const parentId = '6yzT6m1bZNtPDLAAv5VLGkiv5fjVDFMmUskyT94Vm2fb';
const conditionId = `0x${'ab'.repeat(32)}`;
const otherConditionId = `0x${'cd'.repeat(32)}`;
const tradingCutoff = '2026-12-04T12:05:00Z';
const observedAt = '2026-12-05T12:00:00Z';
const urls = [
  `https://api.worm.wtf/markets/${childId}/`,
  `https://gamma-api.polymarket.com/markets?condition_ids=${conditionId}&closed=true`,
  `https://data-api.polymarket.com/v2/resolutions?condition=${conditionId}`,
];

function fixtures() {
  const mapping = { wormChildId: childId, wormParentId: parentId, polymarketConditionId: conditionId,
    wormOutcomes: ['Raquillet', 'Geerts'], polymarketOutcomes: ['Michael Geerts', 'Leo Raquillet'],
    sideOutcomeIndex: { yes: 1, no: 0 }, tradingCutoff };
  const worm = { condition_id: childId, event: { condition_id: parentId }, state: 'resolved', category: 'sports',
    outcomes: [{ is_yes: false, text: 'Geerts' }, { is_yes: true, text: 'Raquillet' }],
    venues: [{ venue: 'polymarket', market_key: conditionId, settlement: { state: 'settled', outcome: null } }] };
  const gamma = [{ conditionId, closed: true, outcomes: JSON.stringify(mapping.polymarketOutcomes) }];
  const resolution = { condition_id: conditionId, status: 'resolved', market_type: 'BINARY',
    extended_review: false, was_disputed: false, was_arbitrated: false, payouts: [1_000_000, 0],
    resolved_at: '2026-12-04T13:52:15+00:00', transaction_hash: `0x${'ef'.repeat(32)}` };
  const resolutions = { data: [resolution] };
  const responses = new Map([[urls[0], { data: worm }], [urls[1], gamma], [urls[2], resolutions]]);
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push(String(url));
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(responses.has(String(url)), `unexpected request to ${url}`);
    return Response.json(responses.get(String(url)));
  };
  return { mapping, worm, gamma, resolution, resolutions, requests, options: { mapping, fetchImpl, now: () => Date.parse(observedAt) } };
}

test('reviews exact public GETs with separate labels and a reversed side mapping', async () => {
  const { options, requests } = fixtures();
  const result = await inspectWormResolution(options);
  assert.deepEqual(requests.sort(), [...urls].sort());
  assert.equal(result.status, 'pending_review');
  assert.equal(result.readOnly, true);
  assert.equal(result.evidence.winner, 'no');
  assert.equal(result.evidence.payoutYes, 0);
  assert.equal(result.evidence.payoutNo, 1_000_000);
  assert.match(result.evidenceDigest, /^[a-f0-9]{64}$/);
  const rerun = await inspectWormResolution({ ...options, now: () => Date.parse(observedAt) + 60_000 });
  assert.equal(rerun.evidenceDigest, result.evidenceDigest);
  assert.notEqual(rerun.observedAt, result.observedAt);
});

test('rejects invalid mappings and open trading windows before fetching', async () => {
  const { mapping, options, requests } = fixtures();
  await assert.rejects(inspectWormResolution({ ...options, mapping: { ...mapping, wormParentId: undefined } }), /invalid Worm child or parent/);
  await assert.rejects(inspectWormResolution({ ...options, mapping: { ...mapping, polymarketConditionId: `${conditionId}&closed=false` } }), /invalid Polymarket condition/);
  await assert.rejects(inspectWormResolution({ ...options, now: () => Date.parse(tradingCutoff) - 1000 }), /cutoff has not passed/);
  assert.deepEqual(requests, []);
});

const reviewHolds = [
  ['wrong parent', ({ worm }) => { worm.event.condition_id = childId; }, /Worm child, parent or Polymarket mapping changed/],
  ['changed condition mapping', ({ worm }) => { worm.venues[0].market_key = otherConditionId; }, /Worm child, parent or Polymarket mapping changed/],
  ['changed side label', ({ worm }) => { worm.outcomes[0].text = 'Other'; }, /Worm side labels changed/],
  ['interrupted market', ({ worm }) => { worm.state = 'interrupted'; }, /Worm market status requires review/],
  ['open Gamma market', ({ gamma }) => { gamma[0].closed = false; }, /exact closed Polymarket market unavailable/],
  ['reordered Gamma labels', ({ gamma }) => { gamma[0].outcomes = '["Leo Raquillet","Michael Geerts"]'; }, /outcome order changed/],
  ['duplicate payout evidence', ({ resolutions, resolution }) => { resolutions.data.push({ ...resolution }); }, /exact terminal binary payout unavailable/],
  ['dispute', ({ resolution }) => { resolution.was_disputed = true; }, /reports dispute/],
  ['extended review', ({ resolution }) => { resolution.extended_review = true; }, /extended review/],
  ['future resolution', ({ resolution }) => { resolution.resolved_at = '2026-12-06T12:00:00Z'; }, /inconsistent terminal evidence/],
  ['pre-cutoff resolution', ({ resolution }) => { resolution.resolved_at = '2026-12-04T12:00:00Z'; }, /inconsistent terminal evidence/],
  ['missing transaction hash', ({ resolution }) => { delete resolution.transaction_hash; }, /inconsistent terminal evidence/],
  ['split payout', ({ resolution }) => { resolution.payouts = [500_000, 500_000]; }, /unsupported payout or refund/],
  ['conflicting Worm outcome', ({ worm }) => { worm.venues[0].settlement.outcome = 'yes'; }, /Worm settlement differs/],
];
for (const [label, change, reason] of reviewHolds) {
  test(`holds ${label} for review`, async () => {
    const fixture = fixtures();
    change(fixture);
    await assert.rejects(inspectWormResolution(fixture.options), reason);
  });
}

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { publicJson } from '../api/_lib/mxn-checkout-data.js';
import { getWormMarket } from '../api/_lib/worm-public.js';

const WORM_ID = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
const HASH = /^0x[0-9a-f]{64}$/;
const FULL_PAYOUT = 1_000_000;

class ReviewHold extends Error {}

function requireEvidence(ok, reason) {
  if (!ok) throw new ReviewHold(reason);
}

function timestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)
    ? Date.parse(value) : NaN;
}

function outcomeLabels(value) {
  return Array.isArray(value) && value.length === 2
    && value.every(label => typeof label === 'string' && label.trim() && label.length <= 1000)
    && value[0] !== value[1];
}

function validateMapping(mapping, observed) {
  const { wormChildId, wormParentId, polymarketConditionId, wormOutcomes,
    polymarketOutcomes, sideOutcomeIndex, tradingCutoff } = mapping ?? {};
  requireEvidence(typeof wormChildId === 'string' && WORM_ID.test(wormChildId)
    && (wormParentId === null || typeof wormParentId === 'string'
      && WORM_ID.test(wormParentId) && wormParentId !== wormChildId), 'invalid Worm child or parent ID');
  requireEvidence(typeof polymarketConditionId === 'string' && HASH.test(polymarketConditionId), 'invalid Polymarket condition ID');
  requireEvidence(outcomeLabels(wormOutcomes) && outcomeLabels(polymarketOutcomes), 'expected two distinct outcome labels per provider');
  const { yes, no } = sideOutcomeIndex ?? {};
  requireEvidence([0, 1].includes(yes) && [0, 1].includes(no) && yes !== no, 'invalid reviewed side mapping');
  const cutoff = timestamp(tradingCutoff);
  requireEvidence(Number.isFinite(cutoff) && cutoff > 0, 'invalid trading cutoff');
  requireEvidence(observed >= cutoff, 'trading cutoff has not passed');
  return { wormChildId, wormParentId, polymarketConditionId, wormOutcomes,
    polymarketOutcomes, sideOutcomeIndex: { yes, no }, tradingCutoff: new Date(cutoff).toISOString() };
}

function providerEvidence(mapping, { worm, gammaRows, resolutions }, observed) {
  const conditionId = mapping.polymarketConditionId;
  const venues = worm.venues.filter(venue => venue.venue === 'polymarket');
  const [venue] = venues;
  requireEvidence(worm.id === mapping.wormChildId && worm.eventId === mapping.wormParentId
    && venues.length === 1 && venue.marketKey === conditionId, 'Worm child, parent or Polymarket mapping changed');
  const wormLabels = [true, false].map(side => worm.outcomes.find(outcome => outcome.is_yes === side)?.text);
  requireEvidence(wormLabels.every((label, index) => label === mapping.wormOutcomes[index]), 'Worm side labels changed');
  requireEvidence(!['cancelled', 'canceled', 'interrupted', 'void'].includes(worm.state), 'Worm market status requires review');

  const gamma = Array.isArray(gammaRows) && gammaRows.length === 1 ? gammaRows[0] : null;
  requireEvidence(gamma?.conditionId === conditionId && gamma.closed === true, 'exact closed Polymarket market unavailable');
  let gammaLabels;
  try { gammaLabels = JSON.parse(gamma.outcomes); } catch { throw new ReviewHold('missing Polymarket outcome order'); }
  requireEvidence(outcomeLabels(gammaLabels) && gammaLabels.every((label, index) => label === mapping.polymarketOutcomes[index]),
    'Polymarket outcome order changed');

  const rows = Array.isArray(resolutions?.data) && resolutions.error == null ? resolutions.data : [];
  const [resolution] = rows;
  requireEvidence(rows.length === 1 && resolution?.condition_id === conditionId
    && resolution.status === 'resolved' && resolution.market_type === 'BINARY', 'exact terminal binary payout unavailable');
  requireEvidence(resolution.extended_review === false && resolution.was_disputed === false
    && (resolution.was_arbitrated == null || resolution.was_arbitrated === false)
    && (resolution.uma == null || resolution.uma.state === 'settled' && resolution.uma.dispute_count === 0),
    'provider reports dispute, arbitration or extended review');
  const resolvedAt = timestamp(resolution.resolved_at);
  requireEvidence(resolvedAt >= Date.parse(mapping.tradingCutoff) && resolvedAt <= observed
    && typeof resolution.transaction_hash === 'string' && HASH.test(resolution.transaction_hash),
    'missing or inconsistent terminal evidence provenance');
  const payouts = resolution.payouts;
  requireEvidence(Array.isArray(payouts) && payouts.length === 2
    && payouts.every(payout => payout === 0 || payout === FULL_PAYOUT) && payouts[0] !== payouts[1],
    'unsupported payout or refund');
  const payoutYes = payouts[mapping.sideOutcomeIndex.yes];
  const payoutNo = payouts[mapping.sideOutcomeIndex.no];
  const winner = payoutYes === FULL_PAYOUT ? 'yes' : 'no';
  const settlement = venue.settlement;
  requireEvidence(settlement?.outcome == null || settlement.outcome === winner, 'Worm settlement differs from Polymarket');

  return {
    mapping,
    worm: { state: worm.state, venue: venue.venue, conditionId: venue.marketKey,
      settlement: settlement ? { state: settlement.state ?? null, outcome: settlement.outcome ?? null, price: settlement.price ?? null } : null },
    polymarket: { conditionId, closed: true, outcomes: gammaLabels, rules: gamma.description ?? null,
      resolvedAt: new Date(resolvedAt).toISOString(), transactionHash: resolution.transaction_hash,
      extendedReview: false, disputed: false, arbitrated: resolution.was_arbitrated ?? null, payouts },
    winner, payoutYes, payoutNo,
  };
}

export async function inspectWormResolution({ mapping, fetchImpl = globalThis.fetch, now = Date.now }) {
  const reviewed = validateMapping(mapping, now());
  const condition = reviewed.polymarketConditionId;
  const gammaQuery = new URLSearchParams({ condition_ids: condition, closed: 'true' });
  const resolutionQuery = new URLSearchParams({ condition });
  let providers;
  try {
    const [worm, gammaRows, resolutions] = await Promise.all([
      getWormMarket({ marketId: reviewed.wormChildId, fetchImpl, includeEventSchedule: false }),
      publicJson(fetchImpl, `https://gamma-api.polymarket.com/markets?${gammaQuery}`),
      publicJson(fetchImpl, `https://data-api.polymarket.com/v2/resolutions?${resolutionQuery}`),
    ]);
    providers = { worm, gammaRows, resolutions };
  } catch {
    throw new ReviewHold('provider evidence unavailable');
  }
  const observed = now();
  const evidence = providerEvidence(reviewed, providers, observed);
  return {
    kind: 'pronos.worm.resolution-review.v1', status: 'pending_review', readOnly: true,
    observedAt: new Date(observed).toISOString(),
    evidenceDigest: createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
    evidence,
  };
}

const USAGE = `Usage: node frontend/ops/worm-resolution-review.mjs <reviewed-market.json>

Supply the exact Worm child and parent IDs (null for a standalone market), the
Polymarket condition ID, and independently reviewed labels for both providers.
Payouts are reported in millionths of a full share payout for manual review.

Input fields:
  wormChildId, wormParentId, polymarketConditionId
  wormOutcomes          [YES-side label, NO-side label]
  polymarketOutcomes    [outcome index 0 label, outcome index 1 label]
  sideOutcomeIndex      { "yes": 0, "no": 1 } or { "yes": 1, "no": 0 }
  tradingCutoff         ISO 8601 timestamp with timezone`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...extra] = process.argv.slice(2);
  if (file === '--help' && !extra.length) {
    console.log(USAGE);
  } else {
    try {
      requireEvidence(file && !extra.length, 'expected one reviewed market JSON path (see --help)');
      const mapping = JSON.parse(await readFile(file, 'utf8'));
      console.log(JSON.stringify(await inspectWormResolution({ mapping }), null, 2));
    } catch (error) {
      console.error(JSON.stringify({ status: 'review_hold', reason: error instanceof ReviewHold
        ? error.message : 'could not read or parse reviewed market JSON' }));
      process.exitCode = 1;
    }
  }
}

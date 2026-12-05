import { getWormMarket } from '../../../frontend/api/_lib/worm-public.js';
import {
  UNIT, payoutForSides, marketRecordDigest, sha256Hex, validateMarketRecord,
} from '../../../frontend/api/_lib/worm-solana-quote.js';

function requireEvidence(ok, message) {
  if (!ok) throw new Error('Review hold: ' + message);
}

export function prepareLiveResolution({ market, worm, gamma, resolutions, observedAt }) {
  const record = validateMarketRecord(market.record);
  const conditionId = record.polymarketConditionId;
  requireEvidence(record.mode === 'live' && record.review.synthetic !== true, 'expected a reviewed live market');
  const observed = Date.parse(observedAt);
  requireEvidence(observed >= Date.parse(record.tradingCutoff), 'trading is still open');
  const venue = worm?.venues?.filter(row => row.venue === 'polymarket');
  requireEvidence(worm?.id === record.wormChildId && worm.eventId === record.wormParentId
    && venue?.length === 1 && venue[0].marketKey === conditionId, 'Worm child or venue mapping changed');
  const labels = worm.outcomes ?? [];
  const yes = labels.filter(row => row.is_yes === true);
  const no = labels.filter(row => row.is_yes === false);
  requireEvidence(labels.length === 2 && yes.length === 1 && no.length === 1
    && yes[0].text === record.polymarketOutcomes[record.sideOutcomeIndex.yes]
    && no[0].text === record.polymarketOutcomes[record.sideOutcomeIndex.no], 'Worm side mapping changed');

  requireEvidence(gamma?.conditionId === conditionId && gamma.closed === true, 'Polymarket market is open or missing');
  let outcomes;
  try { outcomes = JSON.parse(gamma.outcomes); } catch { throw new Error('Review hold: missing Polymarket outcome order'); }
  requireEvidence(Array.isArray(outcomes) && outcomes.length === 2
    && outcomes.every((label, index) => label === record.polymarketOutcomes[index]), 'Polymarket outcome order changed');
  const entries = Array.isArray(resolutions?.data) ? resolutions.data : [];
  const [resolution] = entries;
  requireEvidence(entries.length === 1 && resolution?.condition_id === conditionId
    && resolution.status === 'resolved' && resolution.market_type === 'BINARY', 'exact terminal binary payout unavailable');
  requireEvidence(resolution.extended_review === false && resolution.was_disputed === false
    && resolution.was_arbitrated !== true && (!resolution.uma || resolution.uma.state === 'settled'
      && resolution.uma.dispute_count === 0), 'provider reports dispute or extended review');
  const resolvedAt = Date.parse(resolution.resolved_at ?? '');
  requireEvidence(Number.isFinite(resolvedAt) && resolvedAt > 0 && resolvedAt <= observed
    && /^0x[0-9a-f]{64}$/.test(resolution.transaction_hash), 'missing terminal evidence provenance');
  let payouts;
  try {
    payouts = payoutForSides({ record, payouts: resolution.payouts });
  } catch {
    throw new Error('Review hold: unsupported payout or refund');
  }

  const evidence = { kind: 'pronos.worm-solana.live-resolution.v1', conditionId, observedAt, market: market.address,
    recordDigest: marketRecordDigest(record), worm: { id: worm.id, eventId: worm.eventId, venue: venue[0],
      outcomes: labels, state: worm.state }, gamma: { conditionId: gamma.conditionId, closed: gamma.closed, outcomes,
      rules: gamma.description ?? null }, resolution, payoutYes: payouts.payoutYes.toString(), payoutNo: payouts.payoutNo.toString() };
  return { status: 'pending_review', market: market.address, conditionId, winner: payouts.payoutYes === UNIT ? 'yes' : 'no',
    evidenceDigest: sha256Hex(evidence), evidence };
}

export async function inspectLiveResolution({ market, fetchImpl = globalThis.fetch, now = Date.now }) {
  const { polymarketConditionId, wormChildId } = validateMarketRecord(market.record);
  async function get(url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    requireEvidence(response.ok, 'provider returned HTTP ' + response.status);
    return response.json();
  }
  const [worm, gammaRows, resolutions] = await Promise.all([
    getWormMarket({ marketId: wormChildId, fetchImpl, includeEventSchedule: false }),
    get('https://gamma-api.polymarket.com/markets?condition_ids=' + polymarketConditionId),
    get('https://data-api.polymarket.com/v2/resolutions?condition=' + polymarketConditionId),
  ]);
  const gamma = Array.isArray(gammaRows) && gammaRows.length === 1 ? gammaRows[0] : null;
  return prepareLiveResolution({ market, worm, gamma, resolutions, observedAt: new Date(now()).toISOString() });
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, Transaction } from '@solana/web3.js';
import { MintLayout, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { UNIT, sha256Hex } from '../../../frontend/api/_lib/worm-solana-quote.js';
import { DEVNET_GENESIS, capturePilot, readPilotSeason, readPilotTransaction, scorePilot } from './pilot.js';
import { prepareLiveResolution } from './pilot-resolution.js';
import { accountDisc, eventDisc, instructions, pdas } from './program.js';

const key = () => Keypair.generate().publicKey;
const [program, mint, admin, quote, resolver, yes, no, parent, childA, childB, yesToken, blockhash] = Array.from({ length: 12 }, key);
const address = key => key.toBase58();
const opened = '2026-12-05T14:00:00.000Z';
const cutoff = '2026-12-05T16:00:00.000Z';
const coin = n => String(BigInt(n) * UNIT);
const time = (minutes) => Date.parse(opened) / 1000 + minutes * 60;
const evidence = sha256Hex('test evidence');
const record = (child, digit) => ({
  deployment: 'devnet-worm-pilot-fixture', mode: 'live', cycleId: 1051, marketId: 'approved-child-' + digit,
  wormChildId: address(child), wormParentId: address(parent), title: 'Reviewed fixture',
  rules: 'Canonical example rules', polymarketConditionId: '0x' + digit.repeat(64), polymarketOutcomes: ['Yes', 'No'],
  sideOutcomeIndex: { yes: 0, no: 1 }, kickoffAt: '2026-12-05T15:00:00.000Z',
  tradingCutoff: '2026-12-05T15:00:00.000Z', allowedSides: ['yes', 'no'], ticketShares: ['100'],
  maxWalletShares: '1000', maxSideShares: '10000', feePolicyVersion: 1, feeBps: 500,
  review: { status: 'approved', reviewer: 'Fixture operator', reviewedAt: opened },
});
const raw = { kind: 'pronos.worm-solana.pilot-season.v1', cluster: 'devnet', policy: 'pilot-pnl-all-in-v1',
  deployment: 'devnet-worm-pilot-fixture', cycleId: 1051, program: address(program), mint: address(mint),
  admin: address(admin), quoteAuthority: address(quote), resolutionAuthority: address(resolver),
  opens: { at: opened, slot: 1, blockhash: address(key()) }, cutoff: { at: cutoff, slot: 99, blockhash: address(key()) },
  minParents: 1, minAllInMicro: coin(25), maxMarkAgeSeconds: 120,
  markets: [record(childA, 'a'), record(childB, 'b')],
  roster: ['a', 'b'].map((entry, i) => ({ accountId: entry, wallet: address([yes, no][i]), openingMicro: coin(500),
    enrolledAt: opened, fundingEvidenceDigest: evidence })) };
const season = readPilotSeason(raw);
const [a, b] = season.markets.map(row => row.address);

function buy(slot, market, wallet, side) {
  return { kind: 'buy', slot, order: 0, blockTime: time(slot), signature: 'buy-' + slot, market,
    wallet: address(wallet), side, shares: coin(100), total: coin(side === 'yes' ? 63 : 42),
    quoteId: sha256Hex('quote-' + slot), evidenceDigest: evidence };
}
const worm = { id: address(childA), eventId: address(parent), state: 'settled',
  venues: [{ venue: 'polymarket', marketKey: raw.markets[0].polymarketConditionId }],
  outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }] };
const gamma = { conditionId: raw.markets[0].polymarketConditionId, closed: true, outcomes: '["Yes","No"]' };
const resolution = { condition_id: gamma.conditionId, status: 'resolved', market_type: 'BINARY',
  extended_review: false, was_disputed: false, resolved_at: '2026-12-05T15:00:00.000Z',
  transaction_hash: '0x' + evidence, payouts: [1_000_000, 0] };
const reviewInputs = { market: season.markets[0], worm, gamma, resolutions: { data: [resolution] },
  observedAt: '2026-12-05T15:02:00.000Z' };
const draft = prepareLiveResolution(reviewInputs);
const finalize = { kind: 'finalize', slot: 65, order: 0, blockTime: time(65), signature: 'finalized-65', market: a,
  winner: 'yes', evidenceDigest: draft.evidenceDigest };
const claim = { kind: 'claim', slot: 66, order: 0, blockTime: time(66), signature: 'claim-66', market: a,
  wallet: address(yes), payout: coin(100) };
const loser = { ...claim, order: 1, wallet: address(no), signature: 'claim-loser', payout: '0' };
const review = { ...draft, reviewer: 'Fixture operator', reviewedAt: '2026-12-05T15:03:00.000Z', status: 'approved' };
const mark = { market: b, observedAt: '2026-12-05T15:59:00.000Z', yesMicro: '600000',
  reviewer: 'Fixture operator', source: 'worm-reviewed-cutoff', evidenceDigest: evidence };

function archive(events) {
  const values = { kind: 'pronos.worm-solana.pilot-capture.v1', genesis: DEVNET_GENESIS,
    seasonDigest: sha256Hex(season), opens: season.opens, cutoff: season.cutoff,
    coverage: season.markets.map(market => ({ market: market.address, throughSlot: 99, scannedSignatures: 4 })), events };
  return { ...values, captureDigest: sha256Hex(values) };
}
test('frozen pilot standings handle claimed and unclaimed wins, sibling market grouping and fee-inclusive cost', () => {
  const events = [buy(2, a, yes, 'yes'), buy(3, a, no, 'no'), buy(4, b, yes, 'yes'), finalize];
  const before = scorePilot(raw, archive(events), [mark], [review]);
  const after = scorePilot(raw, archive([...events, claim, loser]), [mark], [review]);
  assert.deepEqual(after, scorePilot(raw, archive([...events, claim, loser]), [mark], [review]));
  assert.equal(after.rows[0].qualifyingParents, 1);
  assert.equal(after.rows[0].equity, coin(534));
  assert.equal(after.rows[0].equity, before.rows[0].equity);
  assert.equal(before.rows[0].receivable, coin(160));
  assert.equal(after.rows[0].receivable, coin(60));
  assert.equal(after.rows[1].equity, coin(458));
});

test('missing evidence, inconsistent claim, late enrollment and duplicate events halt standings', () => {
  const events = [buy(2, a, yes, 'yes'), buy(4, b, yes, 'yes'), finalize];
  assert.throws(() => scorePilot(raw, archive(events), [mark]), /matching reviewed evidence/);
  assert.throws(() => scorePilot(raw, archive(events), [], [review]), /Missing reviewed cutoff mark/);
  assert.throws(() => scorePilot(raw, archive(events), [{ ...mark, observedAt: '2026-12-05T16:00:01.000Z' }], [review]),
    /out-of-window cutoff mark/);
  assert.throws(() => scorePilot(raw, archive([...events, { ...claim, payout: '1' }]), [mark], [review]), /Claim/);
  assert.throws(() => scorePilot(raw, archive([...events, claim, { ...claim, order: 1 }]), [mark], [review]), /outside finalized order/);
  const late = structuredClone(raw);
  late.roster[0].enrolledAt = '2026-12-05T14:30:00.000Z';
  assert.throws(() => scorePilot(late, { ...archive(events), seasonDigest: sha256Hex(readPilotSeason(late)) }, [mark], [review]),
    /incomplete pilot capture/);
  const { captureDigest: _, ...original } = archive(events);
  const lateCapture = { ...original, seasonDigest: sha256Hex(readPilotSeason(late)) };
  assert.throws(() => scorePilot(late, { ...lateCapture, captureDigest: sha256Hex(lateCapture) }, [mark], [review]),
    /outside reviewed enrollment/);
  const duplicate = structuredClone(raw);
  duplicate.roster[1].wallet = duplicate.roster[0].wallet;
  assert.throws(() => readPilotSeason(duplicate), /Duplicate or reserved participant wallet/);
});

function rawTransaction(ix, payer = yes) {
  const message = new Transaction({ feePayer: payer, recentBlockhash: address(blockhash) }).add(ix).compileMessage();
  return { signature: 'fixture-signature', slot: 2, order: 0, blockTime: time(2),
    transaction: { signatures: ['fixture-signature'], message },
    meta: { err: null, logMessages: ['Program ' + address(program) + ' invoke [1]'] } };
}
function logEvent(fetched, name, buffers) {
  const bytes = Buffer.concat([eventDisc(name), ...buffers]);
  fetched.meta.logMessages.push('Program data: ' + bytes.toString('base64'));
}

test('capture validates the exact decoded buy with event evidence and both SPL deltas', () => {
  const market = season.markets[0];
  const marketAddress = pdas(program).market(season.cycleId, market.key);
  const args = { quoteId: sha256Hex('buy'), side: 0, shares: 100n * UNIT, notional: 60n * UNIT,
    fee: 3n * UNIT, total: 63n * UNIT, expiresAt: BigInt(time(2) + 60), evidenceDigest: evidence,
    recordDigest: market.digest };
  const ix = instructions(program).buy({ buyer: yes, quoteAuthority: quote, market: marketAddress, mint, buyerToken: yesToken, args });
  const fetched = rawTransaction(ix);
  logEvent(fetched, 'BuyFilled', [ix.data.subarray(8, 40), marketAddress.toBuffer(), yes.toBuffer(),
    ix.data.subarray(40, 73), ix.data.subarray(81, 113)]);
  const balance = (token, owner, units) => ({ accountIndex: fetched.transaction.message.accountKeys
    .findIndex(value => value.equals(token)), mint: address(mint), owner: address(owner),
  programId: address(TOKEN_PROGRAM_ID), uiTokenAmount: { amount: coin(units), decimals: 6 } });
  const { config, vault } = pdas(program);
  fetched.meta.preTokenBalances = [balance(yesToken, yes, 500), balance(vault, config, 1000)];
  fetched.meta.postTokenBalances = [balance(yesToken, yes, 437), balance(vault, config, 1063)];
  const event = readPilotTransaction(season, market, fetched);
  assert.equal(event.wallet, address(yes));
  assert.equal(event.kind, 'buy');
  assert.equal(event.total, coin(63));
  fetched.meta.postTokenBalances[0].uiTokenAmount.amount = coin(436);
  assert.throws(() => readPilotTransaction(season, market, fetched), /SPL delta mismatch/);
  fetched.meta.err = { InstructionError: [0, { Custom: 6010 }] };
  assert.equal(readPilotTransaction(season, market, fetched), null);
});

test('live resolution evidence never advances open, disputed, remapped or non-binary payouts', () => {
  assert.equal(draft.status, 'pending_review');
  assert.equal(draft.winner, 'yes');
  assert.throws(() => prepareLiveResolution({ ...reviewInputs, gamma: { ...gamma, closed: false } }), /open or missing/);
  assert.throws(() => prepareLiveResolution({ ...reviewInputs, gamma: { ...gamma, outcomes: '["No","Yes"]' } }), /order changed/);
  const review = (overrides) => prepareLiveResolution({ ...reviewInputs, resolutions: { data: [{ ...resolution, ...overrides }] } });
  assert.throws(() => review({ status: 'posed' }), /payout unavailable/);
  assert.throws(() => review({ was_disputed: true }), /dispute/);
  assert.throws(() => review({ payouts: [500_000, 500_000] }), /unsupported payout/);
});

test('capture verifies archival network and anchors, then produces stable digest after later history changes', async () => {
  const { config, vault } = pdas(program);
  const configData = Buffer.concat([accountDisc('Config'), admin.toBuffer(), quote.toBuffer(), resolver.toBuffer(),
    mint.toBuffer(), vault.toBuffer(), Buffer.alloc(11)]);
  const mintData = Buffer.alloc(MintLayout.span);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: admin, supply: 0n, decimals: 6, isInitialized: true,
    freezeAuthorityOption: 0, freezeAuthority: admin }, mintData);
  const marketAccounts = season.markets.map(market => {
    const cycle = Buffer.alloc(4);
    cycle.writeUInt32LE(season.cycleId);
    return { owner: program, data: Buffer.concat([accountDisc('Market'), cycle,
      Buffer.from(market.key, 'hex'), Buffer.from(market.digest, 'hex'), Buffer.alloc(102)]) };
  });
  let extra = [];
  const conn = {
    getGenesisHash: async () => DEVNET_GENESIS,
    getFirstAvailableBlock: async () => 1,
    getMultipleAccountsInfo: async () => [{ executable: true }, { owner: program, data: configData },
      { owner: TOKEN_PROGRAM_ID }, ...marketAccounts],
    getAccountInfo: async () => ({ owner: TOKEN_PROGRAM_ID, data: mintData }),
    getBlockSignatures: async slot => {
      const endpoint = slot === season.opens.slot ? season.opens : season.cutoff;
      return { blockhash: endpoint.blockhash, blockTime: Date.parse(endpoint.at) / 1000, signatures: [] };
    },
    getSignaturesForAddress: async () => extra,
  };
  const capture = await capturePilot(conn, raw);
  extra = [{ slot: 100, signature: address(key()), err: null }];
  assert.deepEqual(await capturePilot(conn, raw), capture);
  await assert.rejects(() => capturePilot({ ...conn, getFirstAvailableBlock: async () => 2 }, raw), /lacks season history/);
  await assert.rejects(() => capturePilot({ ...conn, getGenesisHash: async () => 'mainnet' }, raw), /Expected Solana Devnet/);
  const wrong = { ...raw, cutoff: { ...raw.cutoff, blockhash: address(key()) } };
  await assert.rejects(() => capturePilot(conn, wrong), /Cutoff anchor mismatch/);
});

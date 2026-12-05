# Pronos × Worm tournament on Solana Devnet

Milestone 1 of the Worm Solana roadmap: one reviewed binary child, two prefunded test
wallets, and a co-signed buy → finalize → claim loop in **test MXNP on Devnet**.
Buys are simulated positions. They send zero orders or fees to Worm and leave Worm's
book and the displayed reference odds unchanged.

| Path | What it is |
| --- | --- |
| `programs/pronos_tournament` | Anchor program: config, PDA vault, markets, positions, one-time quote receipts, `buy`, `finalize`, `claim`, `withdraw`, pause controls |
| `../frontend/api/_lib/worm-solana-quote.js` | Reviewed market record and digest, live/replay book loading, integer quote math, quote IDs and evidence digests |
| `client/src/program.js` | Instruction encoding, PDAs, account decoders, co-signed buy builder and buyer-side message check |
| `client/src/reconcile.js` | Rebuilds positions and payouts from finalized successful transactions and compares them with chain state |
| `client/bin/rehearsal.mjs` | Devnet rehearsal CLI that writes the proof record to `rehearsal/runs/` |
| `rehearsal/replay-1001.*` | Labeled **synthetic** replay book and the unreviewed market record template |

## Program rules

- Test MXNP and shares use 6 decimals. One share pays at most 1 test MXNP. Payout vectors use
  Polymarket's 1,000,000 scale. Only 1/0 results are accepted for the demo.
- `buy` needs the buyer **and** the quote authority to sign the same transaction. The quote ID
  becomes a never-closed `QuoteReceipt` PDA, so a quote fills once. The program checks cutoff,
  expiry, side, the pinned reviewed-record digest, `fee == ceil(notional × fee_bps / 10,000)`,
  `total == notional + fee`, `0 < notional < shares`, the wallet cap and the per-side market cap.
- Solvency is enforced after every buy and withdrawal: the vault must hold at least the sum of
  `max(YES, NO)` for each open market plus the rounded-up unpaid claims of finalized markets.
  Simulated fees stay in the vault.
- `finalize` is signed by the separate resolution authority, only at or after the trading cutoff,
  and stores the payout vector and evidence digest. `claim` pays the exact owed amount to the
  holder's own token account once. Losers claim zero. Claims still work while buys are paused.
- Fee policy v1: 500 bps of notional, rounded up, zero claim fee. 100 YES at 0.60 debits
  60 + 3 = 63 test MXNP and pays 100 if YES wins.

## Pinned versions

Anchor 0.31.1 (`anchor-lang`, `anchor-spl`), `@solana/web3.js` 1.98.4, `@solana/spl-token` 0.4.14,
Node 20 or later. Build with **Agave 4.4.2** (`cargo-build-sbf` 4.5.0, platform tools v1.57) and
`--arch v3`. Devnet runs Agave 4.5 and rejects sBPF v0–v2 programs ("Detected sbpf_version
required by the executable which are not enabled"), including Solana Playground builds as of
December 2026. The 2.x CLI's platform tools are also too old for this Cargo.lock. Anchor 0.32
was tried first; its CPI path cannot run in the native `solana-program-test` harness used here.

## Devnet deployment

| | |
| --- | --- |
| Program ID | `FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ` |
| Deploy signature | `2cYi9P2VtyS3EPGa2tuW2ZhtgneEbTEkFfmEEp2raDcBEGJrQGmmdtN3oVbfUM9zj5eKbuCqr9QZL4UC1wNmawXc` |
| Upgrade authority | `GYi5xGC8WmRXjqKvBzgrwkgLyNrBADJfSsSAPobXoTSq` |
| Built from | `b8b983ed` with only `declare_id` and `Anchor.toml` set to the program ID |

## Tests

```bash
cd solana && cargo test -p pronos_tournament      # math unit tests + native program flow tests
cd solana/client && npm ci && npm test             # quote math, encoding and layout vectors shared with Rust
```

The Rust flow test covers the two-wallet buy-to-claim loop, quote replay, missing co-signer,
wrong fee, wallet cap, expiry, stale record digest, pause, cutoff, early or unauthorized or
non-binary finalization, withdrawal into reserves, exact winning and losing claims, duplicate
claim, and an insolvent buy.

## Devnet rehearsal

On a machine with Devnet access and the pinned toolchain:

```bash
cd solana
# Agave 4.4.2: sh -c "$(curl -sSfL https://release.anza.xyz/v4.4.2/install)"
solana config set --url devnet --keypair <funded deployer keypair>
cargo build-sbf --arch v3 --manifest-path programs/pronos_tournament/Cargo.toml
solana program deploy target/deploy/pronos_tournament.so \
  --program-id target/deploy/pronos_tournament-keypair.json   # keep this key and the upgrade authority backed up

cd client && npm ci
node bin/rehearsal.mjs keys        # Check the expected signer files in the private rehearsal directory.
# A separate Devnet program ID may generate its own rehearsal signers.
node bin/rehearsal.mjs review --reviewer <name> --condition 0x<polymarket condition> \
  --outcomes "<outcome 0>|<outcome 1>" --yes-index <0|1> --payouts <a>,<b> --kickoff <ISO time>
node bin/rehearsal.mjs run --cutoff-minutes 5
```

`review` archives the source evidence and the reviewer's mapping. Setup derives
canonical SPL associated token accounts for both buyer wallets and uses one
six-decimal test MXNP mint. The program vault is a separate PDA, with the
config PDA as its token authority.

Each signed transaction is saved privately before submission. Reuse the
same rehearsal directory and rerun the same command after an interruption.
The CLI checks finalized signature history and rebroadcasts the same signed
bytes when needed. It verifies the on-chain state before replacing an expired
transaction. If a killed process left `rehearsal.lock`, confirm the recorded
PID has stopped before removing that lock. Keep all key files and the journal
private. Only the proof file is designed to be shared.

The CLI checks the Devnet genesis, executable program, config, mint, vault,
both associated token accounts, authorities, market PDA, and reviewed record
digest. On the existing public program, it requires the intended role keys
listed in [STATUS.md](STATUS.md). For a separately authorized deployment,
set `PRONOS_TOURNAMENT_PROGRAM_ID` explicitly. Setup funds only shortfalls,
using current Devnet rent for the required accounts and a fee reserve.
An initialized config from another rehearsal requires a separate deployment.

Individual commands include `setup`, `transfer-check`,
`buy --wallet a --side yes --shares 100`, `pause`, `unpause`, `finalize`,
`claim --wallet a`, and `reconcile`. When deliberately making a second
manual buy with the same arguments or another pause after unpausing it, use a
new `--operation-id`. Reuse the same ID when retrying that manual action.

## SOL $50 tournament rehearsal

The Preview features the full SOL event. The rehearsal is pinned to its $50 child
and verifies the live Worm and Polymarket IDs and YES/NO mapping. The live
market is still open, so the rehearsal uses a synthetic book and a separately
labeled simulated winner, with test MXNP only.

With the authorized role key files in `PRONOS_REHEARSAL_DIR/keys`, run
from `solana/client`.

```bash
node bin/rehearsal.mjs review --scenario sol-50 --reviewer "<reviewer>" --simulate-winner yes
node bin/rehearsal.mjs run --scenario sol-50 --cutoff-minutes 5 --proof-file <proof.json>
```

The cutoff is measured from the finalized Devnet clock when the market is
created. Leave enough time for both finalized buys and the two pre-cutoff
diagnostics. Settlement requires both buys and their exact quote receipts.
`run` verifies the signed SPL transfer round trip, early-finalize and
market-pause rejections, final payout, both claims, duplicate rejection with
zero token movement, and final vault and wallet balances. The SOL rehearsal
pauses only its own market. The proof includes finalized signatures and slots.
If the cutoff passes before a required pre-cutoff step, the run cannot prove
that step after the fact. Retain the journal for recovery review.

## SOL $50 hosted browser rehearsal

Use `setup` to prepare the on-chain market and both canonical buyer token
accounts. Start with a new rehearsal directory and the intended Devnet
signers. Review the synthetic winner before setup. Set the hosted Preview
to use the program, mint, market, authorities, and reviewed record already
pinned by this setup. Choose a cutoff long enough to finish the hosted
configuration and the two browser buys.

```bash
node bin/rehearsal.mjs review --scenario sol-50 --reviewer "<reviewer>" --simulate-winner yes
node bin/rehearsal.mjs setup --scenario sol-50 --cutoff-minutes 30
```

Run `node bin/preview-config.mjs` to print the public manifest from that
rehearsal. It reads no key files. In the **Pronos** Vercel project, scope
the following settings to the `worm-tournament` Preview branch only.

| Variable | Value |
| --- | --- |
| `WORM_SOLANA_DEMO_DEPLOYMENT` | Output of `node bin/preview-config.mjs` |
| `WORM_SOLANA_DEMO_RPC_URL` | HTTPS Solana Devnet RPC |
| `WORM_SOLANA_DEMO_QUOTE_SECRET_KEY` | Authorized Devnet quote co-signer only. Set as a sensitive value directly from its private JSON key file. |
| `WORM_SOLANA_DEMO_EXECUTION_ENABLED` | `true` after the other settings and Preview protection have been checked |

Keep the existing tournament-scoped Worm Redis connection. Demo operations
use a different deployment-hashed key prefix in that database. No custody,
Worm order routing or real-money checkout settings are required. The
Preview requires Vercel protection and the two allowlisted Devnet
addresses. Users pay bounded fees and account rent with test SOL from their
own wallet. Redeploy this branch as a Preview once the scoped values are in
place, then check the exact SHA and execution config.

In the hosted Preview, wallet A buys 100 YES and wallet B buys 100 NO.
Import the two finalized transaction signatures, then run settlement from
the same rehearsal directory. The importer reads the finalized transaction
and verifies the exact signed instruction, accounts, both buy signers,
receipt, fixture evidence, and test token movements. Reimporting the same
signature is safe. Settlement refuses missing or mismatched buys and waits
for the cutoff.

```bash
node bin/rehearsal.mjs import-buy --scenario sol-50 --wallet a --signature <buy-a-signature>
node bin/rehearsal.mjs import-buy --scenario sol-50 --wallet b --signature <buy-b-signature>
node bin/rehearsal.mjs finalize --scenario sol-50
```

Both wallets then claim in the browser, including the zero-payout side.
Import the claims and export the public proof. This proof includes the
browser buys and claims, operator settlement, and final reconciled balances.

```bash
node bin/rehearsal.mjs import-claim --scenario sol-50 --wallet a --signature <claim-a-signature>
node bin/rehearsal.mjs import-claim --scenario sol-50 --wallet b --signature <claim-b-signature>
node bin/rehearsal.mjs browser-proof --scenario sol-50 --proof-file <proof.json>
```

Reserve the separate automated `run` path for its own market rehearsal.
It buys and claims from both positions itself.

## Live-data pilot

The hosted demo intentionally uses a synthetic book. See [PILOT.md](PILOT.md)
for live market screening, settlement evidence, finalized capture and
cutoff standings. Embedded Turnkey, fee sponsorship and participant-season
operations still need their own implementation and verification.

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
node bin/rehearsal.mjs keys        # admin, quote, resolver and wallets a/b under rehearsal/.state (gitignored)
# Fund the printed admin address with ~3 Devnet SOL.
node bin/rehearsal.mjs review --reviewer <name> --condition 0x<polymarket condition> \
  --outcomes "<outcome 0>|<outcome 1>" --yes-index <0|1> --payouts <a>,<b> --kickoff <ISO time>
node bin/rehearsal.mjs run --cutoff-minutes 3
```

`review` reads the Worm child and the Polymarket resolution, prints them, archives the raw
responses and their digest, and records the reviewer's mapping. Check the printed outcome
order before trusting it. `run` creates the test mint, initializes the program and vault,
funds the wallets, proves a signed SPL transfer, buys 100 YES with wallet A and 100 NO with
wallet B from the replay book, pauses buys, waits for the rehearsal cutoff, finalizes, claims
for both wallets, tries a second claim for A (expected to fail on chain), reconciles, and writes
`rehearsal/runs/<deployment>-<time>.json`. The demo passes when that file says `"pass": true`.

The CLI refuses a non-Devnet RPC (genesis hash check), a program ID that is not deployed, and
state from another program ID. Every step can also run on its own: `setup`, `transfer-check`,
`buy --wallet a --side yes --shares 100`, `pause`, `unpause`, `finalize`, `claim --wallet a`,
`reconcile`.

## SOL $50 tournament rehearsal

The Preview features the full SOL event. The rehearsal is pinned to its $50 child
and verifies the live Worm and Polymarket IDs and YES/NO mapping. The live
market is still open, so the rehearsal uses a synthetic book and a separately
labeled simulated winner, with test MXNP only.

With the authorized Devnet rehearsal keys already in `PRONOS_REHEARSAL_DIR`,
run from `solana/client`.

```bash
node bin/rehearsal.mjs review --scenario sol-50 --reviewer "<reviewer>" --simulate-winner yes
node bin/rehearsal.mjs run --scenario sol-50 --cutoff-minutes 3
```

Use a directory without a previous rehearsal state. The CLI refuses to
reinitialize a program that already has a config. The SOL rehearsal pauses
only its own market.

## Not in this milestone

Live-data quotes from a reviewed slate, an authenticated web quote endpoint and the gated
Devnet tournament route, embedded Turnkey Solana signing and fee sponsorship, durable server
storage of quotes and attempts, evidence corrections, 50/50 and void results, and standings.

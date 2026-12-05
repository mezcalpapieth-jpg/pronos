# Worm Solana private pilot

The `worm-tournament` Preview in the Pronos Vercel project features the full December SOL event. Only the $50 child offers the replay. The catalog continues to show Worm's reference data alongside the test-only demo. The replay uses a synthetic order book, a separately reviewed simulated outcome, and test MXNP on Solana Devnet. No replay operation routes an order to Worm.

## First public Devnet rehearsal

The existing program is `FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ`. On December 5, 2026 its expected config and vault were absent at a finalized Devnet slot. The intended admin had 1.3 Devnet SOL. Run the operator CLI on the machine that already has the named Devnet admin, quote, resolver and test buyer signers. Keep the signer files, signed journal and private records on that machine. The singleton config survives future cycles, so verify the exact expected public role addresses before initialization.

Review the $50 scenario and label its simulated winner before running the resumable rehearsals in [README.md](README.md). The real December SOL market's condition was still open at the check. Archive the resulting Devnet signatures, token deltas, exact Git commit and settlement digest only after finality and reconciliation succeed. For a hosted rehearsal, run setup, then import the two browser buy signatures before operator finalization and the two browser claim signatures before exporting proof. The separate automated CLI run consumes those positions itself.

## Live pilot preflight

Re-run a short-dated candidate screen before the opening window. Match kickoff against the league schedule and verify the exact Worm child, the Polymarket condition, the ordered outcomes and the rule revision. Sweep both direct asks at the promised ticket sizes twice. Archive those snapshots and their receipt times. If either side loses depth, keep the affected market out of the allowlist. Label settlement holds separately from unavailable quotes.

A December 5 recheck found four distinct December 7 games with enough depth for 100 shares on both sides in two direct reads at 14:20–14:21 UTC. The kickoff times matched the league schedules on December 5. These candidates still need review of the exact provider settlement rules, fresh depth near launch and operator approval. Hold any affected market if a fixture is postponed or its identity changes. [Serie A fixtures](https://www.legaseriea.it/serie-a/calendario-risultati) · [LaLiga fixtures](https://www.laliga.com/clubes/sevilla-fc/proximos-partidos) · [Liga Portugal fixtures](https://www.ligaportugal.pt/equipa/135/fc-alverca/calendario)

| Candidate child | Worm kickoff UTC | YES / NO best asks | Worm market |
| --- | --- | --- | --- |
| Venezia FC vs. Sassuolo · Venezia win | Dec 7, 17:30 | 0.45 / 0.56 | [Child](https://api.worm.wtf/markets/8aozw8TekpEkYqgXujbygFp2fMskMJg4YfUEmt7ogiEt/) |
| Fiorentina vs. Cagliari · Fiorentina win | Dec 7, 19:45 | 0.58 / 0.43 | [Child](https://api.worm.wtf/markets/8KupmzfNj3qjjT5po7PTxnVd8ByhdnS6MDSS5pPJfrTC/) |
| Sevilla vs. Málaga · Sevilla win | Dec 7, 20:00 | 0.68 / 0.33 | [Child](https://api.worm.wtf/markets/6kV62sN6ymjcVrYjDoMGrandFF8v8QWnpmMB19nWfTHi/) |
| Alverca vs. Moreirense · Alverca win | Dec 7, 20:15 | 0.52 / 0.49 | [Child](https://api.worm.wtf/markets/2XjMz1PZjiWTY5Lk9mTCHcmw1nkb2XFGmQLD7xbBSXhC/) |

The live pilot still needs approved enrollment, test-funding allocations and bounds, signer and monitoring ownership, and an operator covering source changes and claim holds. Participants should remain off the allowlist until those items and the exact hosted public Devnet loop pass. The first demo uses controlled external Devnet wallets. Embedded Turnkey and scoped SOL sponsorship remain separate implementation and verification work.

## Read-only settlement and standings tools

Run these from `solana/client` with its locked dependencies installed.

```bash
node bin/pilot.mjs resolution market.json resolution-draft.json
node bin/pilot.mjs capture season.json finalized-capture.json
node bin/pilot.mjs score season.json finalized-capture.json frozen-standings.json evidence.json
```

- `market.json` contains the Devnet `program` address and the reviewed `record` accepted by the Solana quote engine. The resolution command checks the exact Worm venue and outcome pairing, Polymarket outcome order, terminal binary payout, and dispute state. It archives a draft with its exact evidence digest. The resolver still needs a human review before using that digest. Unresolved, disputed, changed or unsupported results stay on hold. [Polymarket resolution state](https://docs.polymarket.com/api-reference/markets/get-resolution-state)
- `season.json` uses kind `pronos.worm-solana.pilot-season.v1`, cluster `devnet` and policy `pilot-pnl-all-in-v1`. Pin `cycleId`, `deployment`, `program`, `mint`, `admin`, `quoteAuthority` and `resolutionAuthority`. Supply `opens` and `cutoff` with the finalized Solana `slot`, `blockhash` and matching UTC block timestamp `at` for each boundary. Supply the live reviewed child `markets`, the reviewed `roster` with `accountId`, `wallet`, `enrolledAt`, `openingMicro` and `fundingEvidenceDigest` per entrant, and the agreed `minParents`, `minAllInMicro` and `maxMarkAgeSeconds`. The capture command can use an archival HTTPS endpoint through `PRONOS_PILOT_RPC_URL`.
- `evidence.json` provides `resolutionReviews` and `marks`. Each approved review includes its archived draft and evidence, `status: "approved"`, `reviewer` and `reviewedAt` from before the signed finalization. Each reviewed unresolved mark includes `market`, `yesMicro`, `observedAt`, `source: "worm-reviewed-cutoff"`, `reviewer` and `evidenceDigest`. Archive the underlying marks before cutoff and keep their original timestamps. Missing marks or unverified captures stop the calculation.
- Capture verifies finalized Devnet program and market state, block anchors, position-changing instructions, their exact Anchor events, and the test SPL transfers. It uses finalized block transaction order within each slot. The current tool bounds each market scan at 2,000 signatures and requires sufficient archival history. The CLI writes immutable local capture and result files and supports deterministic reruns. Continuous checkpointing, operator dashboards and published standings remain work for a participant season. [Solana signature history](https://solana.com/developers/docs/rpc/http/getsignaturesforaddress) · [Finalized block lookup](https://solana.com/developers/docs/rpc/http/getblock)
- The explicit pilot scoring policy ranks eligible wallets by in-game P&L. Cash starts at the reviewed opening allocation and changes only for the verified buys and claims. Fees count in the buy cost. A win contributes the same equity before and after the claim. An unresolved position needs a fresh reviewed cutoff mark. Each parent counts at most once toward qualification. External token transfers have no standings effect. If a wallet spends more than the reviewed allocation and earned claims, scoring halts. Participant-season qualification, conviction, inactivity, refunds and prizes require approved policies before publication.

Never ship private keys, signed transaction journals or private rosters in the repository. Use only the protected tournament Preview for controls. Keep the execution gate off until the expected deployment, mint and roles can be verified at finalized commitment.

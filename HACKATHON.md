# Pronos × Worm on Solana Devnet

Submission for the Solana **Perps & Prediction Markets** hackathon (build window December 1–8, 2026).
The Solana Devnet work is on the `worm-tournament` branch.

## In one paragraph

Pronos is a Spanish-first prediction market for Latin America. Users sign in with an email,
get an embedded Turnkey wallet, and trade in pesos (test MXNP here, MXNB in production)
instead of USDC. During the hackathon we brought the live market catalog of
[Worm](https://worm.wtf), a Solana prediction market, into Pronos, and built a Solana program that lets
Pronos users take positions on those markets. For the tournament the Spanish catalog is a frozen,
reviewed snapshot. Quotes mirror Worm's live order books where a book is available. Buys,
settlement and claims execute on **Solana Devnet** against a Pronos test vault, which backs every
position. We provisioned **211 Devnet market accounts** for the catalog. The on-chain evidence below
covers a complete $50 SOL rehearsal through the operator CLI, with a simulated settlement.

## Where to look

| What | Link |
| --- | --- |
| Complete Devnet buy-to-claim proof (operator CLI) | [Cycle 1051 receipts](#full-loop-sol-50-market-cycle-1051-december-5) |
| Solana program (Anchor) | [`solana/programs/pronos_tournament`](solana/programs/pronos_tournament) |
| Quote and execution API | [`frontend/api/worm-solana-demo.js`](frontend/api/worm-solana-demo.js), [`frontend/api/_lib/worm-solana-quote.js`](frontend/api/_lib/worm-solana-quote.js) |
| In-app buy and claim flow | [`frontend/app/points/src/components/WormSolanaPilot.jsx`](frontend/app/points/src/components/WormSolanaPilot.jsx) |
| Hosted Preview | [`/solana`](https://pronos-git-worm-tournament-mezcalpapieth-jpgs-projects.vercel.app/solana) (private, see below) |

The Preview has two separate access layers. Vercel protection decides who can open the page at all.
Inside the app, only Devnet wallets on the deployment's allowlist (at most four) can request quotes,
buy or claim. Everyone else can browse but not trade. All funds are test tokens.

## On-chain evidence (Solana Devnet)

| What | Link |
| --- | --- |
| Program `pronos_tournament` | [`FRpkfFXX…GJAAJ`](https://explorer.solana.com/address/FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ?cluster=devnet) |
| Program deploy | [`2cYi9P2V…mawXc`](https://explorer.solana.com/tx/2cYi9P2VtyS3EPGa2tuW2ZhtgneEbTEkFfmEEp2raDcBEGJrQGmmdtN3oVbfUM9zj5eKbuCqr9QZL4UC1wNmawXc?cluster=devnet) |
| Config PDA | [`AEfUUYQk…qFXpf`](https://explorer.solana.com/address/AEfUUYQkRowFsDRSfni2dgNfeeLFWqgQk1t2FM1qFXpf?cluster=devnet) |
| Vault PDA (test MXNP) | [`HH2HBcqG…MiSY`](https://explorer.solana.com/address/HH2HBcqGvKvmP1mXPZhB2xRpXX7PwPFjNLs3GD2wMiSY?cluster=devnet) |
| Test MXNP mint | [`HaVFXxGT…bCNx`](https://explorer.solana.com/address/HaVFXxGTQcSrVS3KvQVm8eR6oJU4w5DC7xFvS15PbCNx?cluster=devnet) |

### Full loop: SOL $50 market, cycle 1051 (December 5)

**Operator CLI transactions, synthetic replay quotes, simulated YES settlement.** Two wallets bought
opposite sides using synthetic replay quotes co-signed by Pronos and then claimed after finalization.
The operator CLI, not the browser, submitted the buys and claims. Settlement used a **simulated** YES
result because the source market was still open. Receipts are in
[`solana/rehearsal/runs/devnet-sol50-cycle1051-2026-12-05.json`](solana/rehearsal/runs/devnet-sol50-cycle1051-2026-12-05.json).

| Step | Detail | Transaction |
| --- | --- | --- |
| Create market | Worm child `FMNY1DZr…` (will SOL dip to $50?) | [`GnmaHq2n…`](https://explorer.solana.com/tx/GnmaHq2ncYoX7eSV3rwg29wnT1Hzj83pGMbX7grUqVuNPgHBTnnLc86NTDz2XAzb5Hg8sCBxyEd2x9G7svMktKh?cluster=devnet) |
| Buy A | 100 YES for 77.70 test MXNP | [`4DKykmZY…`](https://explorer.solana.com/tx/4DKykmZYwpNvzmBtqbAsZCH7XLNPgpQzHTKUzJoJT77if2AhhFBEtSWQFxPqgUbjMduarazXsbWcqAsebYrfmznt?cluster=devnet) |
| Buy B | 100 NO for 28.35 test MXNP | [`4DGjamzk…`](https://explorer.solana.com/tx/4DGjamzkB5K7fmBGCjM7PkRrirDw53b5jaTxiPu8JTeu9bPV9wnGbRqdpefAFc5As9XKEHch8GWXxk82Kpf46LNc?cluster=devnet) |
| Finalize | Payout [1, 0], YES wins (simulated) | [`i2SwYT1J…`](https://explorer.solana.com/tx/i2SwYT1J8victZtN6Yv61MZQYTmP4B2ri9XeEqkzkjqLjHdGqXrS4nJgn2F8GRJST5cb1fcd1pY3vtL7naczT76?cluster=devnet) |
| Claim A | 100.00 test MXNP | [`3m8wV9qL…`](https://explorer.solana.com/tx/3m8wV9qL9Wo92M5vXNiJC4yp5kaTMaVH3ajD9GRQFL93YvaR55y88Brep1qvJjCswkZggdvMVyrdQxNmUBXsJVMD?cluster=devnet) |
| Claim B | 0.00 (losing side) | [`4GEHmayk…`](https://explorer.solana.com/tx/4GEHmayk3PjhnGovtbWNbQB46kCfuMeSfiedAFZkUvXxACvRAz1ufkYEsBAWpehTa3B8WpoqSA85ECMsWZQmjVq3?cluster=devnet) |

Reconciliation passed. Positions and payouts rebuilt from finalized transactions match the chain state.

### Catalog: 211 provisioned market accounts (cycle 3000, December 7)

Each selected binary Worm market mapped to Polymarket has its own Devnet account on the same
program and vault. These accounts prove provisioning only. They are separate from the cycle 1051
buy-to-claim proof above, and no catalog market has completed a buy-to-claim run yet.
The full list, with each record's digest, is committed in
[`frontend/api/_lib/worm-devnet-catalog.data.js`](frontend/api/_lib/worm-devnet-catalog.data.js).
Markets were skipped when they had no Polymarket settlement venue, no live book, an unclear YES/NO mapping,
or too little time before cutoff, or when Worm's API did not return them
([`devnet-catalog-excluded.json`](solana/rehearsal/runs/devnet-catalog-excluded.json)).
The **History** tab of each account shows its `create_market` transaction. A few examples:

| Market | Recorded Devnet cutoff (UTC) | Devnet market account |
| --- | --- | --- |
| Will Broadcom (AVGO) beat quarterly earnings? | Dec 9, 21:45 | [`LSSGpD2q…`](https://explorer.solana.com/address/LSSGpD2qhz9pRe7FYtJjxnUbUzRVibSMaxLs225JVC2?cluster=devnet) |
| Rangers vs. Red Wings | Dec 11, 23:45 | [`GrECgL6E…`](https://explorer.solana.com/address/GrECgL6Ey9WfSUrkjK2QB468Paq7wMymw6S1sW9RCurj?cluster=devnet) |
| Heracles Almelo vs. FC Volendam: Heracles Almelo | Dec 11, 18:45 | [`HbHup5e2…`](https://explorer.solana.com/address/HbHup5e2V3EGLsrdq3vFh1f2xDLJPMAS74qeVXD79uhr?cluster=devnet) |
| W35 Weston, FL: Cristina Rovira vs Dia Evtimova | Dec 14, 15:45 | [`Gm9LAydy…`](https://explorer.solana.com/address/Gm9LAydySUA646LAH94oZq3jRfBdjMwS1KsuFDL9Btqw?cluster=devnet) |

Market account = PDA of `"market" + cycle_id (u32 LE, 3000) + sha256("worm-child:" + wormChildId)`.
The table above was derived from the committed catalog with `solana/client/src/program.js`.

## Seamless by design: pesos in, Solana underneath

Our users should never have to know they are on Solana. The target flow is:

1. Sign in with an email. Turnkey creates a Solana wallet in the background, with no seed phrase.
2. Tap **Add pesos with Apple Pay** (or card or SPEI). An on-ramp partner takes the pesos and sends a
   peso stablecoin to that wallet.
3. Trade. The user sees prices and balances in pesos; every buy and claim is a Solana transaction.

The Devnet panel on each market includes a **sandbox on-ramp** that walks through steps 2 and 3:
amount in pesos, an Apple Pay confirmation, the conversion to a peso stablecoin, and the deposit into
the user's Pronos Solana wallet, with a "What happened on Solana" view that shows the wallet address.
The sandbox charges nothing and moves no tokens; the wallet's test MXNP is prefunded by the demo
operator. We are in talks with Mexican on/off-ramp providers to replace the sandbox with a live
partner sandbox and then production rails.

## The model: mirror pricing, Solana execution

```text
Worm order book (api.worm.wtf)          Pronos API                          Solana Devnet
  live asks, at most 5 s old   ──►  quote: price + 5% fee,   ──►  buy: buyer AND Pronos quote key sign
                                    signed by the quote key,       one tx; quote ID becomes a receipt
                                    pinned to the market record    PDA, so a quote fills at most once
                                                                         │
                            Verified settlement input ─► finalize ─► claim from vault
```

- **Pricing is mirrored.** A quote reads the live Worm book for the requested side and size.
  Pronos sends **no orders to Worm** and does not move Worm's book. The Pronos vault is the
  counterparty.
- **Execution is on-chain.** The Anchor program checks the co-signature, quote expiry, trading cutoff,
  fee math, wallet and side caps and the pinned market-record digest. After every buy it checks
  that the vault still covers the worst-case payout of every open market. Payouts are 1/0 per share.
- **Next step: our own on-chain order book.** Mirroring gives deep, real prices from day one.
  When Pronos launches on Solana, matched user-to-user orders replace the vault as counterparty.
  Showing Devnet fills on the price chart is planned for the same release.

## What was built during the hackathon

| Area | Where |
| --- | --- |
| Worm catalog inside Pronos: discovery, event grouping, live books, fee previews, weather/sports/regional hubs, curation | `frontend/api/worm-preview.js`, `frontend/api/_lib/worm-public.js`, `frontend/app/points/src/components/Worm*` |
| Solana program (Anchor 0.31.1): config, PDA vault, markets, positions, one-time quote receipts, `buy`, `finalize`, `claim`, `withdraw`, pause controls | [`solana/programs/pronos_tournament`](solana/programs/pronos_tournament) |
| Quote engine: live Worm book → integer price, 5% fee, signed quote pinned to the market record | [`frontend/api/_lib/worm-solana-quote.js`](frontend/api/_lib/worm-solana-quote.js) |
| Gated Devnet execution API and in-app buy/claim flow signed by the user's Turnkey Solana wallet | `frontend/api/worm-solana-demo.js`, `frontend/app/points/src/components/WormSolanaPilot.jsx` |
| Sandbox on-ramp (Apple Pay → peso stablecoin → Pronos Solana wallet), simulated | `frontend/app/points/src/components/OnRampSandbox.jsx` |
| Operator CLIs: rehearsal (setup, buy, finalize, claim, reconcile, proof) and catalog (build, create, fund, settle) | [`solana/client/bin`](solana/client/bin) |
| Tests: Rust flow tests (native `solana-program-test`), JS quote and encoding vectors shared with Rust | `solana/programs/pronos_tournament/tests`, `solana/client` |

Already built before the hackathon: the Pronos app (`/points` and `/mvp`), Turnkey email login and the
Arbitrum MXNB protocol. Open-source dependencies: Anchor, `@solana/web3.js`, `@solana/spl-token`.

## Why Solana

- **The liquidity is already there.** Worm runs its markets on Solana. Mirroring its books means
  Pronos users get real prices on hundreds of markets from day one. A Solana order book is the natural next step.
- **Small tickets have to be cheap.** Tickets are 10, 50 or 100 shares, worth a few pesos to a few hundred.
  Fees and confirmation times on Solana make that size viable.
- **One wallet, no seed phrase.** Turnkey creates the user's Solana wallet behind an email login.
  The user signs the buy and claim with it, never sees a seed phrase, and owns the position on-chain.

## Running it

Run each line from the repository root.

```bash
(cd solana && cargo test -p pronos_tournament)   # program flow tests
(cd frontend && npm install && node --test api/_lib/worm-devnet-catalog.test.js)   # catalog checks
(cd solana/client && npm ci && npm test)          # quote math, encoding vectors, Preview manifest recipe
```

Build and deployment notes (Agave 4.4.2, `cargo build-sbf --arch v3`, because Devnet only accepts sBPF v3),
rehearsal commands and the hosted Preview setup are in [`solana/README.md`](solana/README.md).

A fresh hosted Turnkey buy and claim in the [`/solana` Preview](https://pronos-git-worm-tournament-mezcalpapieth-jpgs-projects.vercel.app/solana)
remains unverified.

## Limits, stated plainly

- Devnet and test MXNP only. No real money moves and no orders reach Worm.
- The on-ramp is a sandbox simulation. No payment provider is connected yet.
- The Pronos vault is the counterparty, so the program caps exposure per wallet and per side,
  and rejects any buy the vault could not pay in the worst case.
- Catalog settlement remains experimental. It needs verified final Polymarket payouts, reliable
  event-start cutoffs and a claim path for markets that resolve 50/50.

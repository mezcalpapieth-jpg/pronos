//! Native program tests (solana-program-test). They run the program's Rust
//! entrypoint in-process against the real SPL Token program.
use anchor_lang::{InstructionData, ToAccountMetas};
use pronos_tournament::{self as pt, BuyArgs, CreateMarketArgs, Market, Position, QuoteReceipt};
use solana_program_test::{processor, BanksClientError, ProgramTest, ProgramTestContext};
use solana_sdk::{
    account_info::AccountInfo, clock::Clock, entrypoint::ProgramResult, instruction::Instruction,
    program_pack::Pack, pubkey::Pubkey, signature::Keypair, signer::Signer, system_instruction,
    transaction::Transaction,
};

const MXNP: u64 = 1_000_000;

fn entry(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let accounts = Box::leak(Box::new(accounts.to_vec()));
    pt::entry(program_id, accounts, data)
}

struct Env {
    ctx: ProgramTestContext,
    admin: Keypair,
    quote: Keypair,
    resolver: Keypair,
    mint: Keypair,
    config: Pubkey,
    vault: Pubkey,
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &pt::ID).0
}

async fn send(ctx: &mut ProgramTestContext, ixs: &[Instruction], signers: &[&Keypair]) -> Result<(), BanksClientError> {
    let blockhash = ctx.banks_client.get_latest_blockhash().await.unwrap();
    // Remember it so get_new_latest_blockhash() yields a different one: a byte-identical
    // retry would otherwise return the cached first result without executing.
    ctx.last_blockhash = blockhash;
    let mut all: Vec<&Keypair> = vec![&ctx.payer];
    all.extend_from_slice(signers);
    let tx = Transaction::new_signed_with_payer(ixs, Some(&ctx.payer.pubkey()), &all, blockhash);
    ctx.banks_client.process_transaction(tx).await
}

#[track_caller]
fn error_code(result: Result<(), BanksClientError>) -> u32 {
    use solana_sdk::{instruction::InstructionError, transaction::TransactionError};
    match result.expect_err("expected failure").unwrap() {
        TransactionError::InstructionError(_, InstructionError::Custom(code)) => code,
        other => panic!("unexpected error {other:?}"),
    }
}

fn anchor_code(error: pt::TournamentError) -> u32 {
    6000 + error as u32
}

async fn token_balance(ctx: &mut ProgramTestContext, account: Pubkey) -> u64 {
    let data = ctx.banks_client.get_account(account).await.unwrap().unwrap().data;
    spl_token::state::Account::unpack(&data).unwrap().amount
}

async fn now(ctx: &mut ProgramTestContext) -> i64 {
    ctx.banks_client.get_sysvar::<Clock>().await.unwrap().unix_timestamp
}

/// The test bank can roll to a new slot and recompute the clock, so callers set
/// the time again right before each time-sensitive transaction.
async fn set_time(ctx: &mut ProgramTestContext, unix: i64) {
    let mut clock = ctx.banks_client.get_sysvar::<Clock>().await.unwrap();
    clock.unix_timestamp = unix;
    ctx.set_sysvar(&clock);
}

async fn fund(ctx: &mut ProgramTestContext, to: &Pubkey, lamports: u64) {
    let ix = system_instruction::transfer(&ctx.payer.pubkey(), to, lamports);
    send(ctx, &[ix], &[]).await.unwrap();
}

async fn token_account(env: &mut Env, owner: &Pubkey, amount: u64) -> Pubkey {
    let account = Keypair::new();
    let rent = ctx_rent(&mut env.ctx, spl_token::state::Account::LEN).await;
    let ixs = [
        system_instruction::create_account(&env.ctx.payer.pubkey(), &account.pubkey(), rent,
            spl_token::state::Account::LEN as u64, &spl_token::ID),
        spl_token::instruction::initialize_account3(&spl_token::ID, &account.pubkey(), &env.mint.pubkey(), owner).unwrap(),
        spl_token::instruction::mint_to(&spl_token::ID, &env.mint.pubkey(), &account.pubkey(), &env.admin.pubkey(), &[], amount).unwrap(),
    ];
    let admin = env.admin.insecure_clone();
    send(&mut env.ctx, &ixs, &[&account, &admin]).await.unwrap();
    account.pubkey()
}

async fn ctx_rent(ctx: &mut ProgramTestContext, len: usize) -> u64 {
    ctx.banks_client.get_rent().await.unwrap().minimum_balance(len)
}

async fn setup(vault_funding: u64) -> Env {
    let mut test = ProgramTest::new("pronos_tournament", pt::ID, processor!(entry));
    test.prefer_bpf(false);
    let mut ctx = test.start_with_context().await;
    let admin = Keypair::new();
    let quote = Keypair::new();
    let resolver = Keypair::new();
    let mint = Keypair::new();
    fund(&mut ctx, &admin.pubkey(), 10_000_000_000).await;
    let rent = ctx_rent(&mut ctx, spl_token::state::Mint::LEN).await;
    let ixs = [
        system_instruction::create_account(&ctx.payer.pubkey(), &mint.pubkey(), rent,
            spl_token::state::Mint::LEN as u64, &spl_token::ID),
        spl_token::instruction::initialize_mint2(&spl_token::ID, &mint.pubkey(), &admin.pubkey(), None, 6).unwrap(),
    ];
    send(&mut ctx, &ixs, &[&mint]).await.unwrap();
    let config = pda(&[pt::CONFIG_SEED]);
    let vault = pda(&[pt::VAULT_SEED]);
    let ix = Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::Initialize {
            admin: admin.pubkey(), config, mint: mint.pubkey(), vault,
            token_program: spl_token::ID, system_program: solana_sdk::system_program::ID,
        }.to_account_metas(None),
        data: pt::instruction::Initialize { quote_authority: quote.pubkey(), resolution_authority: resolver.pubkey() }.data(),
    };
    send(&mut ctx, &[ix], &[&admin]).await.unwrap();
    let mint_ix = spl_token::instruction::mint_to(&spl_token::ID, &mint.pubkey(), &vault, &admin.pubkey(), &[], vault_funding).unwrap();
    send(&mut ctx, &[mint_ix], &[&admin]).await.unwrap();
    Env { ctx, admin, quote, resolver, mint, config, vault }
}

async fn create_market(env: &mut Env, cutoff: i64) -> Pubkey {
    let key = [7u8; 32];
    let market = pda(&[pt::MARKET_SEED, &1u32.to_le_bytes(), &key]);
    let ix = Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::CreateMarket {
            admin: env.admin.pubkey(), config: env.config, market, system_program: solana_sdk::system_program::ID,
        }.to_account_metas(None),
        data: pt::instruction::CreateMarket { args: CreateMarketArgs {
            cycle_id: 1, market_key: key, record_digest: [9; 32], trading_cutoff: cutoff, fee_bps: 500,
            fee_policy_version: 1, max_wallet_shares: 200 * MXNP, max_side_shares: 300 * MXNP,
        } }.data(),
    };
    let admin = env.admin.insecure_clone();
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();
    market
}

fn buy_args(id: u8, side: u8, shares: u64, notional: u64, expires_at: i64) -> BuyArgs {
    let fee = (notional * 500).div_ceil(10_000);
    BuyArgs { quote_id: [id; 32], side, shares, notional, fee, total: notional + fee, expires_at,
        evidence_digest: [id; 32], record_digest: [9; 32] }
}

fn buy_ix(env: &Env, market: Pubkey, buyer: &Pubkey, buyer_token: Pubkey, quote_authority: Pubkey, args: BuyArgs) -> Instruction {
    Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::Buy {
            buyer: *buyer, quote_authority, config: env.config, market,
            position: pda(&[pt::POSITION_SEED, market.as_ref(), buyer.as_ref()]),
            receipt: pda(&[pt::QUOTE_SEED, &args.quote_id]),
            mint: env.mint.pubkey(), buyer_token, vault: env.vault,
            token_program: spl_token::ID, system_program: solana_sdk::system_program::ID,
        }.to_account_metas(None),
        data: pt::instruction::Buy { args }.data(),
    }
}

async fn buy(env: &mut Env, market: Pubkey, buyer: &Keypair, token: Pubkey, args: BuyArgs) -> Result<(), BanksClientError> {
    let quote = env.quote.insecure_clone();
    let ix = buy_ix(env, market, &buyer.pubkey(), token, quote.pubkey(), args);
    send(&mut env.ctx, &[ix], &[buyer, &quote]).await
}

fn finalize_ix(env: &Env, market: Pubkey, signer: Pubkey, yes: u64, no: u64) -> Instruction {
    Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::Finalize { resolution_authority: signer, config: env.config, market }.to_account_metas(None),
        data: pt::instruction::Finalize { payout_yes: yes, payout_no: no, evidence_digest: [42; 32] }.data(),
    }
}

fn claim_ix(env: &Env, market: Pubkey, owner: &Pubkey, owner_token: Pubkey) -> Instruction {
    Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::Claim {
            owner: *owner, config: env.config, market,
            position: pda(&[pt::POSITION_SEED, market.as_ref(), owner.as_ref()]),
            mint: env.mint.pubkey(), owner_token, vault: env.vault, token_program: spl_token::ID,
        }.to_account_metas(None),
        data: pt::instruction::Claim {}.data(),
    }
}

fn withdraw_ix(env: &Env, destination: Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::Withdraw {
            admin: env.admin.pubkey(), config: env.config, mint: env.mint.pubkey(), vault: env.vault,
            destination, token_program: spl_token::ID,
        }.to_account_metas(None),
        data: pt::instruction::Withdraw { amount }.data(),
    }
}

fn pause_ix(env: &Env, paused: bool) -> Instruction {
    Instruction {
        program_id: pt::ID,
        accounts: pt::accounts::AdminConfig { admin: env.admin.pubkey(), config: env.config }.to_account_metas(None),
        data: pt::instruction::SetBuysPaused { paused }.data(),
    }
}

async fn read<T: anchor_lang::AccountDeserialize>(ctx: &mut ProgramTestContext, key: Pubkey) -> T {
    let data = ctx.banks_client.get_account(key).await.unwrap().unwrap().data;
    T::try_deserialize(&mut data.as_slice()).unwrap()
}

async fn liability(env: &mut Env) -> u64 {
    let config = env.config;
    read::<pt::Config>(&mut env.ctx, config).await.liability
}

#[tokio::test]
async fn two_wallets_buy_to_claim() {
    let mut env = setup(100 * MXNP).await;
    let start = now(&mut env.ctx).await;
    let cutoff = start + 3_600;
    let market = create_market(&mut env, cutoff).await;
    let alice = Keypair::new();
    let bob = Keypair::new();
    fund(&mut env.ctx, &alice.pubkey(), 1_000_000_000).await;
    fund(&mut env.ctx, &bob.pubkey(), 1_000_000_000).await;
    let alice_token = token_account(&mut env, &alice.pubkey(), 500 * MXNP).await;
    let bob_token = token_account(&mut env, &bob.pubkey(), 500 * MXNP).await;

    // Roadmap example: 100 YES at 0.60 = 60 notional + 3 fee = 63.
    buy(&mut env, market, &alice, alice_token, buy_args(1, pt::SIDE_YES, 100 * MXNP, 60 * MXNP, cutoff)).await.unwrap();
    assert_eq!(token_balance(&mut env.ctx, alice_token).await, 437 * MXNP);
    assert_eq!(token_balance(&mut env.ctx, env.vault).await, 163 * MXNP);
    assert_eq!(liability(&mut env).await, 100 * MXNP);

    // Opposite side at 0.42: 42 + 2.1 fee.
    buy(&mut env, market, &bob, bob_token, buy_args(2, pt::SIDE_NO, 100 * MXNP, 42 * MXNP, cutoff)).await.unwrap();
    assert_eq!(token_balance(&mut env.ctx, bob_token).await, 500 * MXNP - 44_100_000);
    assert_eq!(liability(&mut env).await, 100 * MXNP, "max(YES, NO) reserve");

    let receipt: QuoteReceipt = read(&mut env.ctx, pda(&[pt::QUOTE_SEED, &[1; 32]])).await;
    assert_eq!((receipt.buyer, receipt.shares, receipt.total, receipt.evidence_digest),
        (alice.pubkey(), 100 * MXNP, 63 * MXNP, [1; 32]));

    // A consumed quote ID cannot fill again, even with a new blockhash.
    env.ctx.get_new_latest_blockhash().await.unwrap();
    assert!(buy(&mut env, market, &alice, alice_token, buy_args(1, pt::SIDE_YES, 10 * MXNP, 6 * MXNP, cutoff)).await.is_err());

    // Quote authority must co-sign: a buyer cannot authorize their own quote.
    let ix = buy_ix(&env, market, &alice.pubkey(), alice_token, alice.pubkey(), buy_args(3, pt::SIDE_YES, 10 * MXNP, 6 * MXNP, cutoff));
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&alice]).await), anchor_code(pt::TournamentError::Unauthorized));

    // Fee must match the market policy.
    let mut bad = buy_args(4, pt::SIDE_YES, 10 * MXNP, 6 * MXNP, cutoff);
    bad.fee -= 1;
    bad.total -= 1;
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, bad).await), anchor_code(pt::TournamentError::InvalidFee));

    // Wallet cap (200 shares).
    let over = buy_args(5, pt::SIDE_NO, 101 * MXNP, 50 * MXNP, cutoff);
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, over).await), anchor_code(pt::TournamentError::WalletCap));

    // Expired quote.
    let expired = buy_args(6, pt::SIDE_YES, MXNP, MXNP / 2, start - 1);
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, expired).await), anchor_code(pt::TournamentError::QuoteExpired));

    // Stale reviewed record.
    let mut stale = buy_args(7, pt::SIDE_YES, MXNP, MXNP / 2, cutoff);
    stale.record_digest = [8; 32];
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, stale).await), anchor_code(pt::TournamentError::RecordChanged));

    // Finalization waits for the cutoff, and only the resolution authority can write it.
    let resolver = env.resolver.insecure_clone();
    let ix = finalize_ix(&env, market, resolver.pubkey(), 1_000_000, 0);
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&resolver]).await), anchor_code(pt::TournamentError::TradingOpen));

    // Pause buys; claims must still work afterwards.
    let admin = env.admin.insecure_clone();
    let ix = pause_ix(&env, true);
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, buy_args(8, pt::SIDE_YES, MXNP, MXNP / 2, cutoff)).await),
        anchor_code(pt::TournamentError::BuysPaused));

    set_time(&mut env.ctx, cutoff).await;
    let ix = pause_ix(&env, false);
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();
    set_time(&mut env.ctx, cutoff).await;
    assert_eq!(error_code(buy(&mut env, market, &alice, alice_token, buy_args(9, pt::SIDE_YES, MXNP, MXNP / 2, cutoff + 10)).await),
        anchor_code(pt::TournamentError::CutoffPassed));
    let ix = pause_ix(&env, true);
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();

    set_time(&mut env.ctx, cutoff).await;
    let ix = finalize_ix(&env, market, admin.pubkey(), 1_000_000, 0);
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&admin]).await), anchor_code(pt::TournamentError::Unauthorized));
    set_time(&mut env.ctx, cutoff).await;
    let ix = finalize_ix(&env, market, resolver.pubkey(), 500_000, 500_000);
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&resolver]).await), anchor_code(pt::TournamentError::UnsupportedPayout));
    set_time(&mut env.ctx, cutoff).await;
    let ix = finalize_ix(&env, market, resolver.pubkey(), 1_000_000, 0);
    send(&mut env.ctx, &[ix], &[&resolver]).await.unwrap();
    let state: Market = read(&mut env.ctx, market).await;
    assert_eq!((state.status, state.payout_yes, state.evidence_digest), (pt::STATUS_FINALIZED, 1_000_000, [42; 32]));
    assert_eq!(liability(&mut env).await, 100 * MXNP);

    // Admin cannot withdraw into the claim reserve. Vault = 100 + 63 + 44.1 = 207.1.
    let sink = token_account(&mut env, &admin.pubkey(), 0).await;
    let ix = withdraw_ix(&env, sink, 107_100_001);
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&admin]).await), anchor_code(pt::TournamentError::Insolvent));

    // Winner gets exactly 100, loser 0, and neither can claim twice.
    let ix = claim_ix(&env, market, &alice.pubkey(), alice_token);
    send(&mut env.ctx, &[ix], &[&alice]).await.unwrap();
    assert_eq!(token_balance(&mut env.ctx, alice_token).await, 537 * MXNP);
    let ix = claim_ix(&env, market, &bob.pubkey(), bob_token);
    send(&mut env.ctx, &[ix], &[&bob]).await.unwrap();
    assert_eq!(token_balance(&mut env.ctx, bob_token).await, 500 * MXNP - 44_100_000);
    env.ctx.get_new_latest_blockhash().await.unwrap();
    let ix = claim_ix(&env, market, &alice.pubkey(), alice_token);
    assert_eq!(error_code(send(&mut env.ctx, &[ix], &[&alice]).await), anchor_code(pt::TournamentError::AlreadyClaimed));
    assert_eq!(token_balance(&mut env.ctx, alice_token).await, 537 * MXNP, "repeat claim pays nothing");
    let position: Position = read(&mut env.ctx, pda(&[pt::POSITION_SEED, market.as_ref(), alice.pubkey().as_ref()])).await;
    assert_eq!((position.claimed, position.payout), (true, 100 * MXNP));

    // Someone else cannot claim into their own token account with Alice's position.
    let ix = claim_ix(&env, market, &bob.pubkey(), alice_token);
    assert!(send(&mut env.ctx, &[ix], &[&bob]).await.is_err());

    assert_eq!(liability(&mut env).await, 0);
    assert_eq!(token_balance(&mut env.ctx, env.vault).await, 107_100_000);
    let ix = withdraw_ix(&env, sink, 107_100_000);
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();
    assert_eq!(token_balance(&mut env.ctx, env.vault).await, 0);
}

#[tokio::test]
async fn buy_rejected_when_vault_cannot_cover_payout() {
    // Vault holds 30; a 100-share buy at 0.60 brings it to 93 < 100 liability.
    let mut env = setup(30 * MXNP).await;
    let cutoff = now(&mut env.ctx).await + 3_600;
    let market = create_market(&mut env, cutoff).await;
    let alice = Keypair::new();
    fund(&mut env.ctx, &alice.pubkey(), 1_000_000_000).await;
    let alice_token = token_account(&mut env, &alice.pubkey(), 500 * MXNP).await;
    let result = buy(&mut env, market, &alice, alice_token, buy_args(1, pt::SIDE_YES, 100 * MXNP, 60 * MXNP, cutoff)).await;
    assert_eq!(error_code(result), anchor_code(pt::TournamentError::Insolvent));
    assert_eq!(token_balance(&mut env.ctx, alice_token).await, 500 * MXNP, "failed buy moves nothing");
    // With 37 in the vault it is exactly solvent.
    let admin = env.admin.insecure_clone();
    let ix = spl_token::instruction::mint_to(&spl_token::ID, &env.mint.pubkey(), &env.vault, &admin.pubkey(), &[], 7 * MXNP).unwrap();
    send(&mut env.ctx, &[ix], &[&admin]).await.unwrap();
    buy(&mut env, market, &alice, alice_token, buy_args(2, pt::SIDE_YES, 100 * MXNP, 60 * MXNP, cutoff)).await.unwrap();
}

/// Cross-language check: solana/client/src/program.test.js encodes the same args.
#[test]
fn buy_instruction_data_vector() {
    let data = pt::instruction::Buy { args: BuyArgs {
        quote_id: [1; 32], side: pt::SIDE_NO, shares: 100 * MXNP, notional: 60 * MXNP, fee: 3 * MXNP,
        total: 63 * MXNP, expires_at: 1_800_000_000, evidence_digest: [2; 32], record_digest: [3; 32],
    } }.data();
    let hex: String = data.iter().map(|b| format!("{b:02x}")).collect();
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/buy_vector.hex");
    assert_eq!(std::fs::read_to_string(path).unwrap().trim(), hex);
}

/// Account layout vectors decoded by solana/client/src/program.test.js.
#[test]
fn account_layout_vectors() {
    use anchor_lang::AccountSerialize;
    fn hex<T: AccountSerialize>(account: &T) -> String {
        let mut data = Vec::new();
        account.try_serialize(&mut data).unwrap();
        data.iter().map(|b| format!("{b:02x}")).collect()
    }
    let k = |n: u8| Pubkey::new_from_array([n; 32]);
    let lines = [
        hex(&pt::Config { admin: k(1), quote_authority: k(2), resolution_authority: k(3), mint: k(4), vault: k(5),
            buys_paused: true, liability: 7, bump: 8, vault_bump: 9 }),
        hex(&Market { cycle_id: 1001, market_key: [1; 32], record_digest: [2; 32], trading_cutoff: -5, fee_bps: 500,
            fee_policy_version: 1, max_wallet_shares: 10, max_side_shares: 11, yes_shares: 12, no_shares: 13,
            status: 2, payout_yes: 1_000_000, payout_no: 0, evidence_digest: [3; 32], reserved: 14, bump: 15 }),
        hex(&Position { market: k(1), owner: k(2), yes_shares: 3, no_shares: 4, total_paid: 5, claimed: true,
            payout: 6, bump: 7 }),
        hex(&QuoteReceipt { quote_id: [1; 32], market: k(2), buyer: k(3), side: 1, shares: 4, notional: 5, fee: 6,
            total: 7, expires_at: 8, evidence_digest: [9; 32], record_digest: [10; 32], filled_at: 11, slot: 12,
            bump: 13 }),
    ];
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/account_vectors.hex");
    let expected = std::fs::read_to_string(path).unwrap_or_default();
    if std::env::var("WRITE_VECTORS").is_ok() {
        std::fs::write(path, lines.join("\n") + "\n").unwrap();
    } else {
        assert_eq!(expected.trim(), lines.join("\n"));
    }
}

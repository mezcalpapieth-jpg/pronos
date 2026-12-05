//! Pronos x Worm simulated tournament positions (Solana Devnet, test MXNP only).
//!
//! Buyers pay test MXNP into a program-owned vault and receive nontransferable
//! YES/NO share balances on one reviewed child market. Each buy must be
//! co-signed by the quote authority, which signs only the exact quote the
//! server priced; the quote ID can be used once. A separate resolution
//! authority writes the reviewed 1/0 payout vector and evidence digest, after
//! which holders claim exactly once. The vault must always cover the worst-case
//! payout of every open market plus every unpaid finalized claim.
//!
//! Units: test MXNP and shares both use 6 decimals. A payout vector entry is
//! scaled by 1_000_000 (Polymarket's convention), so 1 share pays at most 1 MXNP.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

pub mod math;

declare_id!("FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ");

pub const CONFIG_SEED: &[u8] = b"config";
pub const VAULT_SEED: &[u8] = b"vault";
pub const MARKET_SEED: &[u8] = b"market";
pub const POSITION_SEED: &[u8] = b"position";
pub const QUOTE_SEED: &[u8] = b"quote";

pub const SIDE_YES: u8 = 0;
pub const SIDE_NO: u8 = 1;

pub const STATUS_OPEN: u8 = 0;
pub const STATUS_PAUSED: u8 = 1;
pub const STATUS_FINALIZED: u8 = 2;

#[program]
pub mod pronos_tournament {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        quote_authority: Pubkey,
        resolution_authority: Pubkey,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.quote_authority = quote_authority;
        config.resolution_authority = resolution_authority;
        config.mint = ctx.accounts.mint.key();
        config.vault = ctx.accounts.vault.key();
        config.buys_paused = false;
        config.liability = 0;
        config.bump = ctx.bumps.config;
        config.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn set_buys_paused(ctx: Context<AdminConfig>, paused: bool) -> Result<()> {
        ctx.accounts.config.buys_paused = paused;
        emit!(BuysPaused { paused });
        Ok(())
    }

    pub fn create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
        require!(args.max_wallet_shares > 0 && args.max_side_shares > 0, TournamentError::InvalidCap);
        require!(args.fee_bps <= 1_000, TournamentError::InvalidFee);
        let now = Clock::get()?.unix_timestamp;
        require!(args.trading_cutoff > now, TournamentError::CutoffPassed);
        let market = &mut ctx.accounts.market;
        market.cycle_id = args.cycle_id;
        market.market_key = args.market_key;
        market.record_digest = args.record_digest;
        market.trading_cutoff = args.trading_cutoff;
        market.fee_bps = args.fee_bps;
        market.fee_policy_version = args.fee_policy_version;
        market.max_wallet_shares = args.max_wallet_shares;
        market.max_side_shares = args.max_side_shares;
        market.yes_shares = 0;
        market.no_shares = 0;
        market.status = STATUS_OPEN;
        market.payout_yes = 0;
        market.payout_no = 0;
        market.evidence_digest = [0; 32];
        market.reserved = 0;
        market.bump = ctx.bumps.market;
        Ok(())
    }

    pub fn set_market_paused(ctx: Context<AdminMarket>, paused: bool) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.status != STATUS_FINALIZED, TournamentError::MarketFinalized);
        market.status = if paused { STATUS_PAUSED } else { STATUS_OPEN };
        Ok(())
    }

    pub fn buy(ctx: Context<Buy>, args: BuyArgs) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let config = &mut ctx.accounts.config;
        let market = &mut ctx.accounts.market;
        require!(!config.buys_paused, TournamentError::BuysPaused);
        require!(market.status == STATUS_OPEN, TournamentError::MarketNotOpen);
        require!(now < market.trading_cutoff, TournamentError::CutoffPassed);
        require!(now < args.expires_at, TournamentError::QuoteExpired);
        require!(args.side == SIDE_YES || args.side == SIDE_NO, TournamentError::InvalidSide);
        require!(args.record_digest == market.record_digest, TournamentError::RecordChanged);
        math::check_amounts(args.shares, args.notional, args.fee, args.total, market.fee_bps)?;

        let position = &mut ctx.accounts.position;
        if position.owner == Pubkey::default() {
            position.market = market.key();
            position.owner = ctx.accounts.buyer.key();
            position.bump = ctx.bumps.position;
        }
        let wallet_after = position
            .yes_shares
            .checked_add(position.no_shares)
            .and_then(|v| v.checked_add(args.shares))
            .ok_or(TournamentError::Overflow)?;
        require!(wallet_after <= market.max_wallet_shares, TournamentError::WalletCap);
        let (yes, no) = if args.side == SIDE_YES {
            (market.yes_shares.checked_add(args.shares).ok_or(TournamentError::Overflow)?, market.no_shares)
        } else {
            (market.yes_shares, market.no_shares.checked_add(args.shares).ok_or(TournamentError::Overflow)?)
        };
        require!(yes.max(no) <= market.max_side_shares, TournamentError::MarketCap);

        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.buyer_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            args.total,
            ctx.accounts.mint.decimals,
        )?;

        if args.side == SIDE_YES {
            position.yes_shares = position.yes_shares.checked_add(args.shares).ok_or(TournamentError::Overflow)?;
        } else {
            position.no_shares = position.no_shares.checked_add(args.shares).ok_or(TournamentError::Overflow)?;
        }
        position.total_paid = position.total_paid.checked_add(args.total).ok_or(TournamentError::Overflow)?;
        market.yes_shares = yes;
        market.no_shares = no;
        let reserve = yes.max(no);
        config.liability = math::replace_reserve(config.liability, market.reserved, reserve)?;
        market.reserved = reserve;

        ctx.accounts.vault.reload()?;
        require!(ctx.accounts.vault.amount >= config.liability, TournamentError::Insolvent);

        let receipt = &mut ctx.accounts.receipt;
        receipt.quote_id = args.quote_id;
        receipt.market = market.key();
        receipt.buyer = ctx.accounts.buyer.key();
        receipt.side = args.side;
        receipt.shares = args.shares;
        receipt.notional = args.notional;
        receipt.fee = args.fee;
        receipt.total = args.total;
        receipt.expires_at = args.expires_at;
        receipt.evidence_digest = args.evidence_digest;
        receipt.record_digest = args.record_digest;
        receipt.filled_at = now;
        receipt.slot = Clock::get()?.slot;
        receipt.bump = ctx.bumps.receipt;

        emit!(BuyFilled {
            quote_id: args.quote_id,
            market: market.key(),
            buyer: receipt.buyer,
            side: args.side,
            shares: args.shares,
            notional: args.notional,
            fee: args.fee,
            total: args.total,
            evidence_digest: args.evidence_digest,
        });
        Ok(())
    }

    pub fn finalize(ctx: Context<Finalize>, payout_yes: u64, payout_no: u64, evidence_digest: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let config = &mut ctx.accounts.config;
        let market = &mut ctx.accounts.market;
        require!(market.status != STATUS_FINALIZED, TournamentError::MarketFinalized);
        require!(now >= market.trading_cutoff, TournamentError::TradingOpen);
        math::check_binary_payout(payout_yes, payout_no)?;
        require!(evidence_digest != [0; 32], TournamentError::MissingEvidence);
        let owed = math::owed_ceil(market.yes_shares, market.no_shares, payout_yes, payout_no)?;
        config.liability = math::replace_reserve(config.liability, market.reserved, owed)?;
        market.reserved = owed;
        market.payout_yes = payout_yes;
        market.payout_no = payout_no;
        market.evidence_digest = evidence_digest;
        market.status = STATUS_FINALIZED;
        emit!(MarketFinalized { market: market.key(), payout_yes, payout_no, evidence_digest });
        Ok(())
    }

    /// Claims stay available while buys are paused.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        let position = &mut ctx.accounts.position;
        require!(market.status == STATUS_FINALIZED, TournamentError::NotFinalized);
        require!(!position.claimed, TournamentError::AlreadyClaimed);
        let payout = math::payout_floor(position.yes_shares, position.no_shares, market.payout_yes, market.payout_no)?;
        position.claimed = true;
        position.payout = payout;
        let config = &mut ctx.accounts.config;
        config.liability = config.liability.checked_sub(payout).ok_or(TournamentError::Overflow)?;
        market.reserved = market.reserved.checked_sub(payout).ok_or(TournamentError::Overflow)?;
        if payout > 0 {
            let bump = [config.bump];
            let seeds: &[&[&[u8]]] = &[&[CONFIG_SEED, &bump]];
            token::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.owner_token.to_account_info(),
                        authority: config.to_account_info(),
                    },
                    seeds,
                ),
                payout,
                ctx.accounts.mint.decimals,
            )?;
        }
        emit!(Claimed { market: market.key(), owner: position.owner, payout });
        Ok(())
    }

    /// Admin withdrawal that can never leave the vault below outstanding liability.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        let remaining = ctx.accounts.vault.amount.checked_sub(amount).ok_or(TournamentError::Insolvent)?;
        require!(remaining >= config.liability, TournamentError::Insolvent);
        let bump = [config.bump];
        let seeds: &[&[&[u8]]] = &[&[CONFIG_SEED, &bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.destination.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                seeds,
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateMarketArgs {
    pub cycle_id: u32,
    pub market_key: [u8; 32],
    pub record_digest: [u8; 32],
    pub trading_cutoff: i64,
    pub fee_bps: u16,
    pub fee_policy_version: u16,
    pub max_wallet_shares: u64,
    pub max_side_shares: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct BuyArgs {
    pub quote_id: [u8; 32],
    pub side: u8,
    pub shares: u64,
    pub notional: u64,
    pub fee: u64,
    pub total: u64,
    pub expires_at: i64,
    pub evidence_digest: [u8; 32],
    pub record_digest: [u8; 32],
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub quote_authority: Pubkey,
    pub resolution_authority: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub buys_paused: bool,
    /// Worst-case payout of open markets plus unpaid finalized claims.
    pub liability: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub cycle_id: u32,
    pub market_key: [u8; 32],
    pub record_digest: [u8; 32],
    pub trading_cutoff: i64,
    pub fee_bps: u16,
    pub fee_policy_version: u16,
    pub max_wallet_shares: u64,
    pub max_side_shares: u64,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub status: u8,
    pub payout_yes: u64,
    pub payout_no: u64,
    pub evidence_digest: [u8; 32],
    /// This market's current share of `Config::liability`.
    pub reserved: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub total_paid: u64,
    pub claimed: bool,
    pub payout: u64,
    pub bump: u8,
}

/// One per accepted quote. Never closed, so a quote ID can fill only once.
#[account]
#[derive(InitSpace)]
pub struct QuoteReceipt {
    pub quote_id: [u8; 32],
    pub market: Pubkey,
    pub buyer: Pubkey,
    pub side: u8,
    pub shares: u64,
    pub notional: u64,
    pub fee: u64,
    pub total: u64,
    pub expires_at: i64,
    pub evidence_digest: [u8; 32],
    pub record_digest: [u8; 32],
    pub filled_at: i64,
    pub slot: u64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = admin, seeds = [VAULT_SEED], bump, token::mint = mint, token::authority = config)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ TournamentError::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(args: CreateMarketArgs)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ TournamentError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &args.cycle_id.to_le_bytes(), &args.market_key], bump)]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminMarket<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ TournamentError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.cycle_id.to_le_bytes(), &market.market_key], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
#[instruction(args: BuyArgs)]
pub struct Buy<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    pub quote_authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump,
        has_one = quote_authority @ TournamentError::Unauthorized,
        has_one = mint @ TournamentError::WrongMint,
        has_one = vault @ TournamentError::WrongVault)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.cycle_id.to_le_bytes(), &market.market_key], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init_if_needed, payer = buyer, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), buyer.key().as_ref()], bump)]
    pub position: Box<Account<'info, Position>>,
    #[account(init, payer = buyer, space = 8 + QuoteReceipt::INIT_SPACE, seeds = [QUOTE_SEED, &args.quote_id], bump)]
    pub receipt: Box<Account<'info, QuoteReceipt>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = buyer)]
    pub buyer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    pub resolution_authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump,
        has_one = resolution_authority @ TournamentError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.cycle_id.to_le_bytes(), &market.market_key], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump,
        has_one = mint @ TournamentError::WrongMint, has_one = vault @ TournamentError::WrongVault)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.cycle_id.to_le_bytes(), &market.market_key], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref()], bump = position.bump,
        has_one = owner @ TournamentError::Unauthorized)]
    pub position: Account<'info, Position>,
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = owner)]
    pub owner_token: Account<'info, TokenAccount>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ TournamentError::Unauthorized,
        has_one = mint @ TournamentError::WrongMint, has_one = vault @ TournamentError::WrongVault)]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct BuyFilled {
    pub quote_id: [u8; 32],
    pub market: Pubkey,
    pub buyer: Pubkey,
    pub side: u8,
    pub shares: u64,
    pub notional: u64,
    pub fee: u64,
    pub total: u64,
    pub evidence_digest: [u8; 32],
}

#[event]
pub struct MarketFinalized {
    pub market: Pubkey,
    pub payout_yes: u64,
    pub payout_no: u64,
    pub evidence_digest: [u8; 32],
}

#[event]
pub struct Claimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
}

#[event]
pub struct BuysPaused {
    pub paused: bool,
}

#[error_code]
pub enum TournamentError {
    #[msg("Signer is not the configured authority")]
    Unauthorized,
    #[msg("Wrong test MXNP mint")]
    WrongMint,
    #[msg("Wrong vault")]
    WrongVault,
    #[msg("Buys are paused")]
    BuysPaused,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Trading cutoff has passed")]
    CutoffPassed,
    #[msg("Trading is still open")]
    TradingOpen,
    #[msg("Quote has expired")]
    QuoteExpired,
    #[msg("Invalid side")]
    InvalidSide,
    #[msg("Reviewed market record changed")]
    RecordChanged,
    #[msg("Invalid quote amounts")]
    InvalidAmounts,
    #[msg("Fee does not match the market fee policy")]
    InvalidFee,
    #[msg("Invalid cap")]
    InvalidCap,
    #[msg("Wallet share cap exceeded")]
    WalletCap,
    #[msg("Market share cap exceeded")]
    MarketCap,
    #[msg("Vault cannot cover outstanding liability")]
    Insolvent,
    #[msg("Market already finalized")]
    MarketFinalized,
    #[msg("Market is not finalized")]
    NotFinalized,
    #[msg("Only 1/0 payout vectors are supported")]
    UnsupportedPayout,
    #[msg("Evidence digest is required")]
    MissingEvidence,
    #[msg("Position already claimed")]
    AlreadyClaimed,
    #[msg("Arithmetic overflow")]
    Overflow,
}

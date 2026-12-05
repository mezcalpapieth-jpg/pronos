//! Integer arithmetic shared by buy, finalize and claim. Mirrored in
//! frontend/api/_lib/worm-solana-quote.js and checked by the same vectors.
use anchor_lang::prelude::*;

use crate::TournamentError;

pub const PAYOUT_SCALE: u64 = 1_000_000;
pub const BPS: u64 = 10_000;

// Written out instead of u128::div_ceil so older SBF toolchains (Solana Playground) build it.
fn div_ceil(a: u128, b: u128) -> u128 {
    a / b + u128::from(a % b != 0)
}

/// Simulated fee on notional, rounded up so the vault never under-collects.
pub fn fee_for(notional: u64, fee_bps: u16) -> Result<u64> {
    let product = (notional as u128) * (fee_bps as u128);
    let fee = div_ceil(product, BPS as u128);
    u64::try_from(fee).map_err(|_| error!(TournamentError::Overflow))
}

/// A price is strictly between 0 and 1 MXNP per share, so 0 < notional < shares.
pub fn check_amounts(shares: u64, notional: u64, fee: u64, total: u64, fee_bps: u16) -> Result<()> {
    require!(shares > 0 && notional > 0 && notional < shares, TournamentError::InvalidAmounts);
    require!(fee == fee_for(notional, fee_bps)?, TournamentError::InvalidFee);
    require!(notional.checked_add(fee) == Some(total), TournamentError::InvalidAmounts);
    Ok(())
}

pub fn check_binary_payout(payout_yes: u64, payout_no: u64) -> Result<()> {
    require!(
        (payout_yes == PAYOUT_SCALE && payout_no == 0) || (payout_yes == 0 && payout_no == PAYOUT_SCALE),
        TournamentError::UnsupportedPayout
    );
    Ok(())
}

fn scaled(shares: u64, payout: u64, round_up: bool) -> Result<u64> {
    let product = (shares as u128) * (payout as u128);
    let value = if round_up { div_ceil(product, PAYOUT_SCALE as u128) } else { product / PAYOUT_SCALE as u128 };
    u64::try_from(value).map_err(|_| error!(TournamentError::Overflow))
}

/// What one position receives.
pub fn payout_floor(yes: u64, no: u64, payout_yes: u64, payout_no: u64) -> Result<u64> {
    scaled(yes, payout_yes, false)?
        .checked_add(scaled(no, payout_no, false)?)
        .ok_or(error!(TournamentError::Overflow))
}

/// Upper bound on everything a finalized market can owe its holders.
pub fn owed_ceil(yes: u64, no: u64, payout_yes: u64, payout_no: u64) -> Result<u64> {
    scaled(yes, payout_yes, true)?
        .checked_add(scaled(no, payout_no, true)?)
        .ok_or(error!(TournamentError::Overflow))
}

pub fn replace_reserve(total: u64, old: u64, new: u64) -> Result<u64> {
    total
        .checked_sub(old)
        .and_then(|v| v.checked_add(new))
        .ok_or(error!(TournamentError::Overflow))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roadmap_example() {
        // 100 YES shares at 0.60 debits 63 MXNP including a 3 MXNP fee.
        assert_eq!(fee_for(60_000_000, 500).unwrap(), 3_000_000);
        assert!(check_amounts(100_000_000, 60_000_000, 3_000_000, 63_000_000, 500).is_ok());
        assert_eq!(payout_floor(100_000_000, 0, PAYOUT_SCALE, 0).unwrap(), 100_000_000);
    }

    #[test]
    fn fee_rounds_up() {
        assert_eq!(fee_for(1, 500).unwrap(), 1);
        assert_eq!(fee_for(20, 500).unwrap(), 1);
        assert_eq!(fee_for(21, 500).unwrap(), 2);
        assert_eq!(fee_for(0, 500).unwrap(), 0);
    }

    #[test]
    fn rejects_bad_amounts() {
        assert!(check_amounts(0, 1, 1, 2, 500).is_err());
        assert!(check_amounts(10, 10, 1, 11, 500).is_err());
        assert!(check_amounts(100, 60, 2, 62, 500).is_err());
        assert!(check_amounts(100, 60, 3, 64, 500).is_err());
    }

    #[test]
    fn only_binary_payouts() {
        assert!(check_binary_payout(PAYOUT_SCALE, 0).is_ok());
        assert!(check_binary_payout(0, PAYOUT_SCALE).is_ok());
        assert!(check_binary_payout(500_000, 500_000).is_err());
        assert!(check_binary_payout(0, 0).is_err());
    }
}

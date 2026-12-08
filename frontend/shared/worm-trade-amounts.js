export const WORM_MAX_SPEND_MXN = 100_000;
export const WORM_MAX_SHARE_AMOUNT = 100_000;

export function isWormMaxSpendMxn(value) {
  return typeof value === 'string' && value.trim() === value && /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(value)
    && Number(value) > 0 && Number(value) <= WORM_MAX_SPEND_MXN;
}

export function isWormShareAmount(value) {
  return typeof value === 'string' && value.trim() === value && /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/.test(value)
    && Number(value) > 0 && Number(value) <= WORM_MAX_SHARE_AMOUNT;
}

export function wormTradeAmount({ side, mxnAmount, maxSpendMxn, shareAmount }, presetAmounts) {
  if (!['buy', 'sell'].includes(side)
    || [mxnAmount, maxSpendMxn, shareAmount].filter(value => value !== undefined).length !== 1) return null;
  if (presetAmounts.includes(mxnAmount)) return { mxnAmount };
  if (side === 'buy' && isWormMaxSpendMxn(maxSpendMxn)) return { maxSpendMxn };
  if (side === 'sell' && isWormShareAmount(shareAmount)) return { shareAmount };
  return null;
}

export const WORM_SOLANA_DEMO = Object.freeze({
  eventId: '4rAsTcv3AK5iJMCkEunaCgCKFMZ8MSScLLvtpaz2xCRQ',
  marketId: 'FMNY1DZrUV96iJtGMZYp4jBGirpsab9eBU6hPVhJYnn8',
  conditionId: '0xfe1c00ef5583143875abb67bef9254a7e1a2afeb48ff83926c3c61ff947a927d',
});

export function isWormSolanaDemoEnabled(env) {
  return env?.WORM_PREVIEW_ENABLED === 'true'
    && env.VERCEL_ENV === 'preview'
    && env.VERCEL_GIT_COMMIT_REF === 'worm-tournament'
    && env.WORM_TOURNAMENT_FEATURED_EVENT_ID === WORM_SOLANA_DEMO.eventId;
}

export function getWormTournamentFeature(env) {
  return isWormSolanaDemoEnabled(env) ? WORM_SOLANA_DEMO : null;
}

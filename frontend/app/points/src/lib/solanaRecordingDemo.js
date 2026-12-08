import { setWormMxnRate } from './wormProbability.js';

// Reference pesos per USDC until the demo session brings a Dynerox Stage rate.
export const RECORDING_REFERENCE_MXN_PER_USDC = 19.65;

export const solanaRecordingDemoEnabled = import.meta.env.BASE_URL === '/solana/'
  && import.meta.env.VITE_WORM_SOLANA_RECORDING_DEMO === 'true';

if (solanaRecordingDemoEnabled) setWormMxnRate(RECORDING_REFERENCE_MXN_PER_USDC);

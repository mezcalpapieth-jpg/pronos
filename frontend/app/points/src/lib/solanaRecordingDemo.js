const hostname = globalThis.location?.hostname ?? '';
const isProtectedPreviewHost = hostname.endsWith('.vercel.app') && !hostname.startsWith('pronos-solana-origin-');

export const solanaRecordingDemoEnabled = import.meta.env.BASE_URL === '/solana/'
  && import.meta.env.VITE_WORM_SOLANA_RECORDING_DEMO === 'true'
  && isProtectedPreviewHost;

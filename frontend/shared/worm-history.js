export const WORM_HISTORY_RANGES = Object.freeze({
  '1h': { seconds: 3_600, interval: '5m', intervalSeconds: 300, label: { en: '1h', es: '1 h' } },
  '6h': { seconds: 21_600, interval: '5m', intervalSeconds: 300, label: { en: '6h', es: '6 h' } },
  '24h': { seconds: 86_400, interval: '30m', intervalSeconds: 1_800, label: { en: '24h', es: '24 h' } },
  '7d': { seconds: 604_800, interval: '30m', intervalSeconds: 1_800, label: { en: '7d', es: '7 días' } },
  '30d': { seconds: 2_592_000, interval: '30m', intervalSeconds: 1_800, label: { en: '30d', es: '30 días' } },
});

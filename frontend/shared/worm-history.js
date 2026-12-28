export const WORM_HISTORY_RANGES = Object.freeze({
  '1h': { seconds: 3_600, interval: '5m', intervalSeconds: 300, label: { en: '1h', es: '1 h' } },
  '6h': { seconds: 21_600, interval: '5m', intervalSeconds: 300, label: { en: '6h', es: '6 h' } },
  '24h': { seconds: 86_400, interval: '30m', intervalSeconds: 1_800, label: { en: '24h', es: '24 h' } },
  '7d': { seconds: 604_800, interval: '30m', intervalSeconds: 1_800, label: { en: '7d', es: '7 días' } },
  '30d': { seconds: 2_592_000, interval: '30m', intervalSeconds: 1_800, label: { en: '30d', es: '30 días' } },
});

export function wormHistoryFallbackRange(range) {
  return range === '1h' || range === '6h' ? '24h' : null;
}

export function wormHistoryHasData(history) {
  return history.series.some(series => series.data.length > 0);
}

export async function loadWormHistoryWithFallback(range, load) {
  const history = await load(range);
  const fallbackRange = wormHistoryFallbackRange(range);
  if (fallbackRange && !wormHistoryHasData(history)) {
    return { history: await load(fallbackRange), usedFallback: true };
  }
  return { history, usedFallback: false };
}

export function wormHistoryFallbackMessage(range, lang) {
  const label = WORM_HISTORY_RANGES[range].label;
  return lang === 'en' ? `No data for ${label.en}. Showing 24h.` : `Sin datos para ${label.es}. Se muestran 24 h.`;
}

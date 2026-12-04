import { getWormBrowseDate } from '@app/lib/pointsMarketOrdering.js';

const labels = {
  es: { close: 'Cierre', start: 'Inicio', original_start: 'Inicio original', resolution: 'Resolución prevista' },
  en: { close: 'Closes', start: 'Starts', original_start: 'Original start', resolution: 'Scheduled resolution' },
};

export function wormCardDateLabel(market, lang) {
  const date = getWormBrowseDate(market);
  if (!date) return null;
  const display = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-MX', {
    day: 'numeric', month: 'short', timeZone: 'America/Mexico_City',
  }).format(new Date(date.at));
  return `${(labels[lang] ?? labels.es)[date.kind]} · ${display}`;
}

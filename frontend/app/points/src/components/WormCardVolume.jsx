import React from 'react';

export default function WormCardVolume({ volume: current, cachedVolume, lang, label, event = false }) {
  const cacheIsNewer = cachedVolume && (!current || Date.parse(cachedVolume.observedAt) > Date.parse(current.observedAt));
  const volume = cacheIsNewer ? cachedVolume : current;
  if (volume?.totalVolume == null) return null;
  const english = lang === 'en';
  const format = new Intl.NumberFormat(english ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  const amount = volume.totalVolume > 0 && volume.totalVolume < 0.000001
    ? `<${format.format(0.000001)}` : format.format(volume.totalVolume);
  return (
    <span className="worm-card-volume" data-worm-market-volume={event ? undefined : volume.totalVolume}
      data-worm-event-volume={event ? volume.totalVolume : undefined}
      title={english ? 'Cumulative volume reported by Worm' : 'Volumen acumulado reportado por Worm'}>
      {label ?? (english ? 'Volume' : 'Volumen')} <strong className="points-ui-number">{amount}</strong>
      {volume.stale && <small>{english ? 'Last reported' : 'Último dato'}</small>}
    </span>
  );
}

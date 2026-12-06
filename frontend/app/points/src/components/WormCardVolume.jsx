import React from 'react';

export default function WormCardVolume({ volume, lang }) {
  if (volume?.totalVolume == null) return null;
  const english = lang === 'en';
  const format = new Intl.NumberFormat(english ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  const amount = volume.totalVolume > 0 && volume.totalVolume < 0.000001
    ? `<${format.format(0.000001)}` : format.format(volume.totalVolume);
  return (
    <span className="worm-card-volume" data-worm-market-volume={volume.totalVolume}
      title={english ? 'Cumulative volume reported by Worm' : 'Volumen acumulado reportado por Worm'}>
      {english ? 'Volume' : 'Volumen'} <strong className="points-ui-number">{amount}</strong>
      {volume.stale && <small>{english ? 'Last reported' : 'Último dato'}</small>}
    </span>
  );
}

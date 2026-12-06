import React from 'react';
import { useWormMarketVolume } from '../lib/useWormMarketVolume.js';
import { wormEventVolume } from '../lib/wormMarketDisplay.js';
import './WormCardBook.css';

function WormVolume({ row, lang, label, event = false }) {
  const en = lang === 'en';
  const amount = row?.totalVolume;
  const stale = row?.stale === true;
  const title = amount == null ? (en ? 'Worm volume unavailable' : 'Volumen de Worm no disponible')
    : stale ? (en ? 'Last reported cumulative volume from Worm' : 'Último volumen acumulado reportado por Worm')
      : (en ? 'Cumulative volume reported by Worm' : 'Volumen acumulado reportado por Worm');
  const format = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  const number = amount == null ? '—' : amount > 0 && amount < 0.000001 ? `<${format.format(0.000001)}` : format.format(amount);
  return (
    <span className="worm-market-volume" title={title}
      data-worm-market-volume={event ? undefined : amount ?? 'unavailable'}
      data-worm-event-volume={event ? amount ?? 'unavailable' : undefined}>
      <span>{label ?? (en ? 'Volume' : 'Volumen')}</span>
      <strong className="points-ui-number">{number}</strong>
      {stale && <small>{en ? 'Last' : 'Último'}</small>}
    </span>
  );
}

export function WormEventVolume({ markets, volumes, lang, openOnly = false }) {
  const en = lang === 'en';
  const row = wormEventVolume(markets, volumes);
  if (!row.count) return null;

  const volume = openOnly ? (en ? 'Open-market volume' : 'Volumen de mercados abiertos') : (en ? 'Volume' : 'Volumen');
  let label = volume;
  if (row.known > 0 && row.known < row.count) {
    const reported = openOnly ? volume : en ? 'Reported volume' : 'Volumen reportado';
    label = `${reported} (${row.known}/${row.count})`;
  } else if (!openOnly && row.known === row.count) {
    label = en ? 'Total volume' : 'Volumen total';
  }
  return <div className="worm-event-volume" aria-live="polite">
    <WormVolume event row={row} lang={lang} label={label} />
  </div>;
}

export default function WormMarketVolume({ marketId, cardRef, row, lang }) {
  const detail = useWormMarketVolume(row === undefined ? marketId : null, cardRef);
  return <WormVolume row={row === undefined ? detail : row} lang={lang} />;
}

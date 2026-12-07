import React from 'react';
import { useWormMarketVolume } from '../lib/useWormMarketVolume.js';
import { hasWormMarketVolume, wormEventVolume } from '../lib/wormMarketDisplay.js';
import './WormCardBook.css';

function WormVolume({ row, lang, label, event = false, detail = false }) {
  const amount = row?.totalVolume;
  if (!hasWormMarketVolume(amount)) return null;

  const en = lang === 'en';
  const stale = row?.stale === true;
  const title = stale ? (en ? 'Last reported cumulative volume from Worm' : 'Último volumen acumulado reportado por Worm')
    : (en ? 'Cumulative volume reported by Worm' : 'Volumen acumulado reportado por Worm');
  const format = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { maximumFractionDigits: 6 });
  const number = amount < 0.000001 ? `<${format.format(0.000001)}` : format.format(amount);
  const volume = (
    <span className="worm-market-volume" title={title}
      data-worm-market-volume={event ? undefined : amount}
      data-worm-event-volume={event ? amount : undefined}>
      <span>{label ?? (en ? 'Volume' : 'Volumen')}</span>
      <strong className="points-ui-number">{number}</strong>
      {stale && <small>{en ? 'Last' : 'Último'}</small>}
    </span>
  );
  if (!event && !detail) return volume;
  return <div className="worm-event-volume" aria-live={event ? 'polite' : undefined}>{volume}</div>;
}

export function WormEventVolume({ markets, volumes, lang, openOnly = false }) {
  const en = lang === 'en';
  const row = wormEventVolume(markets, volumes);
  if (!row.known) return null;

  const volume = openOnly ? (en ? 'Open-market volume' : 'Volumen de mercados abiertos') : (en ? 'Volume' : 'Volumen');
  let label = volume;
  if (row.known < row.count) {
    const reported = openOnly ? volume : en ? 'Reported volume' : 'Volumen reportado';
    label = `${reported} (${row.known}/${row.count})`;
  } else if (!openOnly && row.known === row.count) {
    label = en ? 'Total volume' : 'Volumen total';
  }
  return <WormVolume event row={row} lang={lang} label={label} />;
}

export default function WormMarketVolume({ marketId, cardRef, row, lang, detail = false }) {
  const reported = useWormMarketVolume(row === undefined ? marketId : null, cardRef);
  return <WormVolume row={row === undefined ? reported : row} lang={lang} detail={detail} />;
}

import React, { useEffect, useState } from 'react';
import { wormClient } from '../lib/useWormCatalog.js';
import WormCardVolume from './WormCardVolume.jsx';
import './WormCardBook.css';

export function WormMarketPageVolume({ marketId, lang }) {
  const [volume, setVolume] = useState(null);
  useEffect(() => {
    if (!marketId) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    wormClient.marketVolume(marketId, { signal }).then(result => {
      if (!signal.aborted) setVolume(result.volume);
    }).catch(() => {
      // The market page can display independently of its stats.
    });
    return () => controller.abort();
  }, [marketId]);
  if (!marketId || volume?.id !== marketId || volume.totalVolume == null) return null;
  return (
    <div className="worm-page-volume" aria-live="polite">
      <WormCardVolume volume={volume} lang={lang} label={lang === 'en' ? 'Cumulative volume' : 'Volumen acumulado'} />
    </div>
  );
}

export function WormEventPageVolume({ markets, volumes, lang, openOnly = false }) {
  if (!volumes?.size) return null;
  const ids = new Set(markets.map(market => market.id));
  const rows = [...ids].map(id => volumes.get(id)).filter(row => row?.totalVolume != null);
  if (!rows.length) return null;

  const en = lang === 'en';
  const partial = rows.length < ids.size;
  const firstLabel = openOnly ? (en ? 'Open-market volume' : 'Volumen de mercados abiertos')
    : partial ? (en ? 'Reported volume' : 'Volumen reportado') : (en ? 'Total volume' : 'Volumen total');
  const label = partial ? `${firstLabel} (${rows.length}/${ids.size})` : firstLabel;
  const volume = { totalVolume: rows.reduce((total, row) => total + row.totalVolume, 0), stale: rows.some(row => row.stale) };
  if (!Number.isFinite(volume.totalVolume)) return null;
  return (
    <div className="worm-page-volume" aria-live="polite">
      <WormCardVolume event volume={volume} label={label} lang={lang} />
    </div>
  );
}

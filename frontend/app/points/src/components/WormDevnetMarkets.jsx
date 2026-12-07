import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { wormMarketPath } from '@app/lib/wormRoutes.js';

// Worm markets that trade on Solana Devnet in the tournament Preview. The
// endpoint answers only when the Devnet demo is enabled, so the section stays
// hidden everywhere else.
// Catalog records carry no category, so shelves match on the title. Every
// head-to-head market in the catalog names its matchup as "A vs B".
export const isEsportsDevnetMarket = row => /^(Counter-Strike|Dota 2|League of Legends|LoL|Valorant)\b/i.test(row.title);
export const isSportsDevnetMarket = row => / vs\.? /i.test(row.title) && !isEsportsDevnetMarket(row);

export default function WormDevnetMarkets({ lang = 'es', limit = 12, filter = null }) {
  const en = lang === 'en';
  const [data, setData] = useState(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/worm-solana-demo?view=markets', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { Accept: 'application/json' } })
      .then(response => response.ok ? response.json() : null)
      .then(body => { if (!controller.signal.aborted && body?.ok && Array.isArray(body.data?.markets)) setData(body.data); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const markets = (data?.markets ?? []).filter(row => !filter || filter(row));
  if (!markets.length) return null;
  const shown = expanded ? markets : markets.slice(0, limit);
  const closes = iso => new Date(iso).toLocaleString(en ? 'en-US' : 'es-MX',
    { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <section className="worm-devnet-markets" aria-labelledby="worm-devnet-markets-heading"
      style={{ margin: '16px 0 24px', padding: 16, border: '1px solid rgba(153, 69, 255, 0.45)', borderRadius: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 id="worm-devnet-markets-heading" style={{ margin: 0, fontSize: 18 }}>
          {en ? 'Trade on Solana Devnet' : 'Opera en Solana Devnet'}
        </h2>
        <span style={{ fontSize: 13, opacity: 0.75 }}>
          {en ? `${filter ? markets.length : data.open} open markets · live Worm prices · test MXNP`
            : `${filter ? markets.length : data.open} mercados abiertos · precios en vivo de Worm · MXNP de prueba`}
        </span>
      </div>
      <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'grid', gap: 8,
        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {shown.map(row => (
          <li key={row.marketId}>
            <Link to={wormMarketPath(row.marketId)} data-worm-devnet-market={row.marketId}
              style={{ display: 'block', padding: '10px 12px', borderRadius: 8, background: 'rgba(153, 69, 255, 0.08)',
                color: 'inherit', textDecoration: 'none' }}>
              <span style={{ display: 'block', fontWeight: 600, fontSize: 14 }}>{en ? row.title : row.titleEs ?? row.title}</span>
              <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>
                {en ? 'Closes ' : 'Cierra '}{closes(row.tradingCutoff)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {markets.length > shown.length && (
        <button type="button" onClick={() => setExpanded(true)}
          style={{ marginTop: 12, background: 'none', border: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>
          {en ? `Show all ${markets.length}` : `Ver los ${markets.length}`}
        </button>
      )}
    </section>
  );
}

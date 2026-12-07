import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { formatAdminMarketDate } from '../lib/adminMarketFilters.js';
import { getJson } from '../lib/pointsApi.js';

const INITIAL_LIMIT = 12;

export default function WormDevnetMarkets() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getJson('/api/worm-solana-demo?view=markets', { signal: controller.signal })
      .then(body => {
        if (controller.signal.aborted) return;
        if (body.ok && Array.isArray(body.data?.markets)) setData(body.data);
        else setFailed(true);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  const markets = data?.markets ?? [];
  const shown = expanded ? markets : markets.slice(0, INITIAL_LIMIT);

  return (
    <section className="pb-admin-panel" aria-labelledby="worm-devnet-markets-heading">
      <div className="pb-admin-panel-heading">
        <h2 id="worm-devnet-markets-heading">Mercados de Solana Devnet</h2>
        {data && <small>{data.open} mercados abiertos</small>}
      </div>
      {failed ? (
        <div className="pb-admin-message pb-admin-error" role="alert">
          No se pudo cargar el catálogo de Solana Devnet.
          <button type="button" className="pb-admin-button" onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}>Reintentar</button>
        </div>
      ) : !data ? <p className="pb-admin-message" role="status">Cargando mercados…</p>
        : !markets.length && <p className="pb-admin-message">No hay mercados abiertos.</p>}
      {shown.map(row => (
        <Link key={row.marketId} to={wormMarketPath(row.marketId)} className="pb-admin-row"
          data-worm-devnet-market={row.marketId}>
          <div>
            <strong>{row.titleEs ?? row.title}</strong>
            <small>Cierra {formatAdminMarketDate(row.tradingCutoff, { timeZone: 'America/Mexico_City' })} CDMX</small>
          </div>
        </Link>
      ))}
      {markets.length > shown.length && (
        <div className="pb-admin-message">
          <button type="button" className="pb-admin-button" onClick={() => setExpanded(true)}>
            Ver los {markets.length}
          </button>
        </div>
      )}
    </section>
  );
}

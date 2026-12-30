import React, { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { wormEventPath, wormMarketPath } from '@app/lib/wormRoutes.js';
import WormDevnetMarkets from '../components/WormDevnetMarkets.jsx';
import { adminToggleWormFeatured } from '../lib/pointsApi.js';
import { formatAdminMarketDate } from '../lib/adminMarketFilters.js';
import { AdminFilterGroup, AdminMarketQueue, useAdminQueueData } from './PointsAdminWorkspace.jsx';

const VIEWS = [
  { key: 'event', label: 'Eventos' },
  { key: 'market', label: 'Contratos' },
  { key: 'featured', label: 'En Tendencia' },
  ...(import.meta.env.BASE_URL === '/solana/' ? [{ key: 'devnet', label: 'Solana Devnet' }] : []),
];

const CATEGORIES = { sports: 'Deportes', politics: 'Política', weather: 'Clima', crypto: 'Cripto',
  finance: 'Finanzas', tech: 'Tecnología', wtf: 'Neta?' };
const CATEGORY_OPTIONS = [{ key: '', label: 'Todas' }, ...Object.entries(CATEGORIES).map(([key, label]) => ({ key, label }))];

function displayDate(value) {
  return `${formatAdminMarketDate(value, { timeZone: 'America/Mexico_City' })} CDMX`;
}

export default function PointsAdminWormMarkets({ catalog, onExpired }) {
  const [view, setView] = useState('event');
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [cursors, setCursors] = useState([null]);
  const [pendingPin, setPendingPin] = useState(null);
  const [pinError, setPinError] = useState('');
  const showDevnet = view === 'devnet';
  const params = new URLSearchParams(catalog ? undefined : { provider: 'worm' });
  params.set(view === 'featured' ? 'featured' : 'kind', view === 'featured' ? '1' : view);
  if (query) params.set('q', query);
  if (category) params.set('category', category);
  if (cursors.at(-1)) params.set('cursor', cursors.at(-1));
  const handleExpired = useCallback(error => {
    if (error.status === 401) onExpired?.(error);
  }, [onExpired]);
  const resource = catalog ? params.toString() : `/api/points/admin/markets?${params}`;
  const { rows, data, loading, error, reload, setRows } = useAdminQueueData(showDevnet ? null : resource, 'markets', {
    load: catalog?.load,
    onError: handleExpired,
  });
  const setFeatured = catalog?.setFeatured ?? adminToggleWormFeatured;

  function submitSearch(event) {
    event.preventDefault();
    const text = draft.trim();
    if (text.length === 1) return;
    setQuery(text);
    setCursors([null]);
  }

  function clearSearch() {
    setDraft('');
    setQuery('');
    setCursors([null]);
  }

  async function toggle(market) {
    const featured = !market.featured;
    setPendingPin(`${market.kind}:${market.id}`);
    setPinError('');
    try {
      await setFeatured({ kind: market.kind, id: market.id, featured });
      setRows(visible => view === 'featured'
        ? visible.filter(row => row.kind !== market.kind || row.id !== market.id)
        : visible.map(row => row.id === market.id && row.kind === market.kind ? { ...row, featured } : row));
    } catch (error) {
      handleExpired(error);
      setPinError(error.code === 'worm_market_not_open'
        ? 'Este mercado ya no está abierto en Worm.'
        : 'No se pudo actualizar Tendencia. Intenta de nuevo.');
    } finally {
      setPendingPin(null);
    }
  }

  function flame(market, compact = false) {
    const label = market.featured ? 'Quitar de Tendencia' : 'Destacar en Tendencia';
    const busy = pendingPin === `${market.kind}:${market.id}`;
    return <button className="pb-admin-button pb-admin-worm-flame" type="button"
      title={label} aria-label={`${label} · ${market.question}`} aria-pressed={market.featured}
      disabled={Boolean(pendingPin) || (market.status === 'closed' && !market.featured)} onClick={() => toggle(market)}>
      <span aria-hidden="true">{busy ? '…' : '🔥'}</span>{!compact && ` ${label}`}
    </button>;
  }

  const visibleRows = rows?.map(row => ({ ...row, queueId: `${row.kind}:${row.id}`, category: CATEGORIES[row.category] || row.category }));
  return <div>
    <div className="pb-admin-panel pb-admin-toolbar">
      <AdminFilterGroup label="Catálogo Worm" options={VIEWS} value={view} onChange={value => {
        setView(value);
        setCursors([null]);
        setPinError('');
      }} />
      {!showDevnet && <>
        <AdminFilterGroup label="Categoría" options={CATEGORY_OPTIONS} value={category} onChange={value => {
          setCategory(value);
          setCursors([null]);
        }} />
        <div className="pb-admin-filter-row">
          <form className="pb-admin-search" onSubmit={submitSearch}>
            <label className="pb-admin-field"><span>Buscar mercados de Worm</span>
              <input type="search" value={draft} onChange={event => setDraft(event.target.value)}
                placeholder="Título o ID de Worm" maxLength={120} />
            </label>
            <button type="submit" className="pb-admin-button">Buscar</button>
          </form>
          {(query || draft) && <button className="pb-admin-button" type="button" onClick={clearSearch}>Limpiar búsqueda</button>}
        </div>
      </>}
    </div>
    {showDevnet ? <WormDevnetMarkets /> : <>
      {pinError && <p className="pb-admin-message pb-admin-error" role="alert">{pinError}</p>}
      <AdminMarketQueue rows={visibleRows} loading={loading} error={error} onRetry={reload}
        queue={{ status: 'all', hasFilters: Boolean(query || category), reset: () => { clearSearch(); setCategory(''); } }}
        renderRowActions={market => <div className="pb-admin-row-actions">{flame(market, true)}</div>}>
        {market => <div className="points-admin-market-card">
          <div className="points-admin-market-main">
            <h2 className="points-admin-market-title">{market.question}</h2>
            <div className="pb-admin-market-facts">
              <div className="pb-admin-fact-heading"><span>Worm · {market.kind === 'event' ? 'Evento' : 'Contrato'}{market.category && ` · ${market.category}`}</span></div>
              <dl>
                <div><dt>ID de Worm</dt><dd>{market.id}</dd></div>
                {market.startAt && <div><dt>Inicio</dt><dd>{displayDate(market.startAt)}</dd></div>}
                {market.resolutionAt && <div><dt>Resolución prevista</dt><dd>{displayDate(market.resolutionAt)}</dd></div>}
              </dl>
            </div>
          </div>
          <div className="points-admin-market-actions">
            {flame(market)}
            <Link className="pb-admin-button" to={market.kind === 'event' ? wormEventPath(market.id) : wormMarketPath(market.id)}>Ver mercado</Link>
          </div>
        </div>}
      </AdminMarketQueue>
      {!loading && !error && (data?.nextCursor || cursors.length > 1) && <div className="pb-admin-tools">
        {cursors.length > 1 && <button type="button" className="pb-admin-button" onClick={() => setCursors(previous => previous.slice(0, -1))}>Anterior</button>}
        {data?.nextCursor && !cursors.includes(data.nextCursor) && <button type="button" className="pb-admin-button"
          onClick={() => setCursors(previous => [...previous, data.nextCursor])}>Siguiente</button>}
      </div>}
    </>}
  </div>;
}

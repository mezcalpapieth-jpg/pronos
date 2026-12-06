import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { validWormEventId } from '@app/lib/wormRoutes.js';
import WormEventContract from '../components/WormEventContract.jsx';
import { WormEventVolume } from '../components/WormMarketVolume.jsx';
import { useWormEventVolumes } from '../lib/useWormEventVolumes.js';
import { useWormCatalog, wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormOscarsCatalogYear, wormOscarsTitle, wormOscarsYear } from '../lib/wormOscars.js';
import './PointsExternalMarkets.css';
import './PointsWormEvent.css';

const CINEMA = '/c/musica?topic=cine';
const AWARD_PREFIX = /^(?:(?:oscars|premios [óo]scar) 20\d{2}|20\d{2} oscars)\s*[:–—-]\s*/iu;

function OscarContracts({ eventId, lang, returnState }) {
  const en = lang === 'en';
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    wormClient.event(eventId, { lang, signal: controller.signal }).then(event => {
      if (!controller.signal.aborted) setDetail({ lang, retry, event });
    }).catch(() => {
      if (!controller.signal.aborted) setDetail({ lang, retry, error: true });
    });
    return () => controller.abort();
  }, [eventId, lang, retry]);

  const active = detail?.lang === lang && detail.retry === retry ? detail : null;
  const volumes = useWormEventVolumes(eventId, active?.event?.markets.length > 0)?.rows;
  if (!active) return <p className="external-empty" role="status">{en ? 'Loading markets…' : 'Cargando mercados…'}</p>;
  if (active.error) return (
    <div>
      <p className="external-empty" role="alert">{en ? 'Could not load these markets.' : 'No se pudieron cargar estos mercados.'}</p>
      <button type="button" className="filter-btn" onClick={() => setRetry(value => value + 1)}>
        {en ? 'Retry' : 'Reintentar'}
      </button>
    </div>
  );
  const markets = active.event.markets;
  if (!markets.length) return <p className="external-empty">{en ? 'No markets available.' : 'No hay mercados disponibles.'}</p>;
  return (
    <>
      <WormEventVolume markets={markets} volumes={volumes} lang={lang} />
      <ul className="worm-event-contracts" aria-label={en ? 'Markets in this category' : 'Mercados de esta categoría'}>
        {markets.map(market => (
          <WormEventContract key={market.id} market={market} lang={lang} returnState={returnState}
            volume={volumes?.get(market.id) ?? null} />
        ))}
      </ul>
    </>
  );
}

function OscarsHub({ year }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('award');
  const catalog = useWormCatalog({ category: 'wtf', tag: 'oscars', limit: 100, lang });
  const groups = useMemo(() => {
    const catalogYear = wormOscarsCatalogYear(catalog.markets);
    const events = new Map();
    for (const market of catalog.markets) {
      if (!validWormEventId(market.eventId) || events.has(market.eventId) || wormOscarsYear(market, catalogYear) !== year) continue;
      const localized = localizeWormMarket(market, lang);
      const title = localized.eventTitle || localized.title;
      events.set(market.eventId, { id: market.eventId, title: title.replace(AWARD_PREFIX, '') || title });
    }
    return [...events.values()];
  }, [catalog.markets, lang, year]);
  const from = location.state?.from;
  const back = typeof from === 'string' && /^\/(?![\/\\])/.test(from) ? from : CINEMA;
  const returnState = { from: location.pathname + location.search, returnState: location.state };

  function toggleAward(eventId) {
    const next = new URLSearchParams(params);
    if (selected === eventId) next.delete('award');
    else next.set('award', eventId);
    setParams(next, { replace: true, state: location.state });
  }

  return (
    <main className="external-markets external-market-detail worm-event-page">
      <Link className="external-market-back" to={back}>← {en ? 'Back to markets' : 'Volver a mercados'}</Link>
      <header className="external-detail-header">
        <div className="external-venue-label">
          <span>{en ? 'Source' : 'Fuente'}</span><strong>Worm</strong>
        </div>
        <h1>{wormOscarsTitle(year, lang)}</h1>
      </header>
      <ul className="worm-oscars-events" aria-label={en ? 'Oscar categories' : 'Categorías de los Óscar'}>
        {groups.map(group => {
          const expanded = group.id === selected;
          const panelId = `oscars-award-${group.id}`;
          return (
            <li key={group.id}>
              <button type="button" className="worm-oscars-toggle" aria-expanded={expanded} aria-controls={panelId}
                onClick={() => toggleAward(group.id)}>
                <span>{group.title}</span><span aria-hidden="true">{expanded ? '−' : '+'}</span>
              </button>
              <div id={panelId} hidden={!expanded}>
                {expanded && <OscarContracts eventId={group.id} lang={lang} returnState={returnState} />}
              </div>
            </li>
          );
        })}
      </ul>
      {catalog.pending && <p className="external-empty" role="status">{en ? 'Loading categories…' : 'Cargando categorías…'}</p>}
      {catalog.error && <p className="external-empty" role="alert">{en ? 'Could not load Oscar categories.' : 'No se pudieron cargar las categorías de los Óscar.'}</p>}
      {!groups.length && !catalog.pending && !catalog.error && !catalog.nextCursor
        && <p className="external-empty">{en ? 'No markets available.' : 'No hay mercados disponibles.'}</p>}
      {!catalog.pending && (catalog.nextCursor || catalog.error) && (
        <button type="button" className="filter-btn worm-event-more" onClick={catalog.nextCursor ? catalog.loadMore : catalog.retry}>
          {catalog.error ? (en ? 'Retry' : 'Reintentar') : (en ? 'Load more categories' : 'Cargar más categorías')}
        </button>
      )}
    </main>
  );
}

export default function PointsWormOscars() {
  const { year } = useParams();
  return /^20\d{2}$/.test(year) ? <OscarsHub key={year} year={Number(year)} /> : <Navigate to={CINEMA} replace />;
}

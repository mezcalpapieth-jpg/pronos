import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import WormCardBook from '../components/WormCardBook.jsx';
import { WormEventVolume } from '../components/WormMarketVolume.jsx';
import { useWormEventVolumes } from '../lib/useWormEventVolumes.js';
import { useWormCatalog, wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket, toWormPronosCard } from '../lib/wormDiscovery.js';
import {
  getWormWeatherCity,
  groupWormWeatherDays,
  initialWormWeatherDay,
  validWormWeatherCitySlug,
  wormWeatherDayLabel,
} from '../lib/wormWeatherCities.js';
import './PointsExternalMarkets.css';
import './PointsWormWeatherCity.css';

function cityContracts(markets, slug, lang) {
  const contracts = [];
  let cityName = '';
  for (const raw of markets) {
    const card = toWormPronosCard(raw, { lang });
    const city = getWormWeatherCity(card, lang);
    if (city?.slug !== slug) continue;
    cityName = city.name;
    const localized = localizeWormMarket(raw, lang);
    contracts.push({
      ...card,
      eventLogo: raw.eventLogo,
      contractTitle: localized.title,
      eventLabel: localized.eventTitle,
    });
  }
  return { cityName, contracts };
}

function WeatherContract({ market, lang, returnState, volume }) {
  const ref = useRef(null);
  return (
    <li>
      <Link ref={ref} to={wormMarketPath(market.id)} state={returnState}>
        <div className="worm-weather-contract-title">
          <span>{market.contractTitle}</span>
          <WormCardBook marketId={market.id} cardRef={ref} lang={lang} market={market} live={market.state === 'open'} volume={volume} />
        </div>
        <span className="worm-weather-row-arrow" aria-hidden="true">→</span>
      </Link>
    </li>
  );
}

function WeatherCity({ slug }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const lookup = useRef({ key: '', requests: 0 });
  const [detail, setDetail] = useState(null);
  const [retryDetail, setRetryDetail] = useState(0);
  const back = location.state?.from;
  const from = typeof back === 'string' && /^\/(?![\/\\])/.test(back) ? back : '/c/weather';
  const events = useWormCatalog({ weatherEvents: true, limit: 100, lang });
  const eventMatches = useMemo(() => cityContracts(events.markets, slug, lang), [events.markets, slug, lang]);
  // The markets catalog also contains standalone contracts without Worm events.
  const useMarketCatalog = !events.pending && !eventMatches.cityName;
  const markets = useWormCatalog({ category: 'weather', sort: 'ending_soon', limit: 100, lang, enabled: useMarketCatalog });
  const catalog = useMarketCatalog ? markets : events;
  const { cityName, contracts } = useMemo(() => useMarketCatalog
    ? cityContracts(markets.markets, slug, lang) : eventMatches, [markets.markets, slug, lang, eventMatches, useMarketCatalog]);
  const days = useMemo(() => groupWormWeatherDays(contracts), [contracts]);
  const requestedDay = params.get('day');
  const requestedEvent = params.get('event');
  const matchedDay = days.find(day => day.id === requestedDay);
  const selectedDay = requestedDay ? matchedDay : initialWormWeatherDay(days);
  const matchedEvent = selectedDay?.events.find(event => event.id === requestedEvent);
  const selectedEvent = requestedEvent ? matchedEvent : selectedDay?.events[0];
  const lookupKey = [lang, useMarketCatalog, requestedDay, requestedEvent].join('/');
  const missingSelection = Boolean((requestedDay && !matchedDay) || (requestedEvent && !matchedEvent));
  const { loadMore, nextCursor, pending, error } = catalog;

  const eventId = useMarketCatalog ? null : selectedEvent?.id;
  const detailKey = JSON.stringify([eventId, lang, retryDetail]);
  useEffect(() => {
    if (!eventId) return;
    const controller = new AbortController();
    wormClient.weatherEvent(eventId, { lang, signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) {
        setDetail({ key: detailKey, contracts: cityContracts(rows, slug, lang).contracts });
      }
    }).catch(error => {
      if (!controller.signal.aborted) setDetail({ key: detailKey, error: error.message });
    });
    return () => controller.abort();
  }, [detailKey, eventId, lang, slug]);

  const selectedDetail = detail?.key === detailKey ? detail : null;
  const shownContracts = useMarketCatalog ? selectedEvent?.markets : selectedDetail?.contracts;
  const volumes = useWormEventVolumes(eventId, Boolean(eventId && shownContracts?.length))?.rows;

  useEffect(() => {
    if (lookup.current.key !== lookupKey) lookup.current = { key: lookupKey, requests: 0 };
    if ((cityName && !missingSelection) || !nextCursor || pending || error || lookup.current.requests >= 3) return;
    lookup.current.requests += 1;
    loadMore();
  }, [cityName, error, loadMore, lookupKey, missingSelection, nextCursor, pending]);

  function select(key, value) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set(key, value);
      if (key === 'day') next.delete('event');
      if (key === 'event') next.set('day', selectedDay.id);
      return next;
    }, { replace: true, state: location.state });
  }

  return (
    <main className="external-markets external-market-detail worm-weather-city">
      <Link className="external-market-back" to={from}>
        ← {en ? 'Back to markets' : 'Volver a mercados'}
      </Link>
      <header className="external-detail-header">
        <h1>{cityName || (en ? 'Weather' : 'Clima')}</h1>
      </header>
      {catalog.error && <p className="external-empty" role="alert">{catalog.error}</p>}
      {catalog.pending && !selectedEvent && (
        <p className="external-empty" role="status">{en ? 'Loading markets…' : 'Cargando mercados…'}</p>
      )}
      {!catalog.pending && !catalog.error && !selectedEvent && (
        <p className="external-empty">
          {missingSelection ? (en ? 'The selected date or event is unavailable.' : 'La fecha o el evento seleccionado no está disponible.')
            : catalog.nextCursor
            ? (en ? 'Load more dates to search for markets in this city.' : 'Carga más fechas para encontrar mercados de esta ciudad.')
            : (en ? 'No weather markets are available in this city.' : 'No hay mercados de clima disponibles en esta ciudad.')}
        </p>
      )}
      {days.length > 0 && (
        <div className="worm-weather-selectors">
          <label>
            <span>{en ? 'Date' : 'Fecha'}</span>
            <select value={selectedDay?.id ?? ''} onChange={event => select('day', event.target.value)}>
              {!selectedDay && <option value="" disabled>{en ? 'Choose a date' : 'Elige una fecha'}</option>}
              {days.map(day => <option key={day.id} value={day.id}>{wormWeatherDayLabel(day, lang)}</option>)}
            </select>
          </label>
          {selectedDay && (selectedDay.events.length > 1 || !selectedEvent) && (
            <label>
              <span>{en ? 'Event' : 'Evento'}</span>
              <select value={selectedEvent?.id ?? ''} onChange={event => select('event', event.target.value)}>
                {!selectedEvent && <option value="" disabled>{en ? 'Choose an event' : 'Elige un evento'}</option>}
                {selectedDay.events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {selectedDay && selectedEvent && (
        <>
          {selectedDay.events.length === 1 && selectedEvent.title && (
            <h2 className="worm-weather-event-title">{selectedEvent.title}</h2>
          )}
          {eventId && !selectedDetail && (
            <p className="external-empty" role="status">{en ? 'Loading markets…' : 'Cargando mercados…'}</p>
          )}
          {selectedDetail?.error && (
            <>
              <p className="external-empty" role="alert">{selectedDetail.error}</p>
              <button type="button" className="filter-btn" onClick={() => setRetryDetail(value => value + 1)}>
                {en ? 'Retry' : 'Reintentar'}
              </button>
            </>
          )}
          {shownContracts?.length === 0 && (
            <p className="external-empty">{en ? 'This event has no open markets.' : 'Este evento no tiene mercados abiertos.'}</p>
          )}
          {eventId && shownContracts?.length > 0 && (
            <WormEventVolume markets={shownContracts} volumes={volumes} lang={lang} openOnly />
          )}
          {shownContracts?.length > 0 && <ul className="worm-weather-contract-list" aria-label={en ? 'Markets' : 'Mercados'}>
            {shownContracts.map(market => (
              <WeatherContract
                key={market.id} market={market} lang={lang}
                volume={eventId ? volumes?.get(market.id) ?? null : undefined}
                returnState={{ from: location.pathname + location.search, returnState: { from } }}
              />
            ))}
          </ul>}
        </>
      )}
      {(catalog.nextCursor || catalog.error) && (
        <button
          type="button"
          className="filter-btn worm-weather-more"
          disabled={catalog.pending}
          onClick={catalog.nextCursor ? catalog.loadMore : catalog.retry}
        >
          {catalog.pending ? (en ? 'Loading…' : 'Cargando…')
            : catalog.nextCursor ? (en ? 'Load more dates' : 'Cargar más fechas') : (en ? 'Retry' : 'Reintentar')}
        </button>
      )}
    </main>
  );
}

export default function PointsWormWeatherCity() {
  const { city } = useParams();
  return validWormWeatherCitySlug(city)
    ? <WeatherCity key={city} slug={city} />
    : <Navigate to="/c/weather" replace />;
}

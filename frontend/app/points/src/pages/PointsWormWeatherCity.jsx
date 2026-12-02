import React, { useEffect, useMemo, useRef } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { useWormCatalog } from '../lib/useWormCatalog.js';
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

function WeatherCity({ slug }) {
  const lang = useLang();
  const en = lang === 'en';
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const lookup = useRef({ key: '', requests: 0 });
  const back = location.state?.from;
  const from = typeof back === 'string' && /^\/(?![\/\\])/.test(back) ? back : '/c/weather';
  const catalog = useWormCatalog({ category: 'weather', sort: 'ending_soon', limit: 100, lang });
  const priceFormat = useMemo(() => new Intl.NumberFormat(lang, {
    style: 'percent', maximumFractionDigits: 1,
  }), [lang]);
  const { cityName, days } = useMemo(() => {
    const contracts = [];
    let cityName = '';
    for (const raw of catalog.markets) {
      const card = toWormPronosCard(raw, { lang });
      const city = getWormWeatherCity(card, lang);
      if (city?.slug !== slug) continue;
      cityName = city.name;
      const localized = localizeWormMarket(raw, lang);
      contracts.push({
        ...card,
        endAt: raw.endAt,
        eventLogo: raw.eventLogo,
        contractTitle: localized.title,
        eventLabel: localized.eventTitle,
      });
    }
    return { cityName, days: groupWormWeatherDays(contracts) };
  }, [catalog.markets, lang, slug]);

  const requestedDay = params.get('day');
  const requestedEvent = params.get('event');
  const matchedDay = days.find(day => day.id === requestedDay);
  const selectedDay = requestedDay ? matchedDay : initialWormWeatherDay(days);
  const matchedEvent = selectedDay?.events.find(event => event.id === requestedEvent);
  const selectedEvent = requestedEvent ? matchedEvent : selectedDay?.events[0];
  const lookupKey = [lang, requestedDay, requestedEvent].join('/');
  const missingSelection = Boolean((requestedDay && !matchedDay) || (requestedEvent && !matchedEvent));
  const { loadMore, nextCursor, pending, error } = catalog;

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
            <span>{en ? 'Date (Mexico City time)' : 'Fecha (hora de Ciudad de México)'}</span>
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
          <ul className="worm-weather-contract-list" aria-label={en ? 'Markets' : 'Mercados'}>
            {selectedEvent.markets.map(market => (
              <li key={market.id}>
                <Link
                  to={wormMarketPath(market.id)}
                  state={{ from: location.pathname + location.search, returnState: { from } }}
                >
                  <span>{market.contractTitle}</span>
                  {market.lastTradePrice != null && (
                    <span className="worm-weather-last-trade">
                      {en ? 'Last traded' : 'Último precio'} {priceFormat.format(Number(market.lastTradePrice))}
                    </span>
                  )}
                  <span className="worm-weather-row-arrow" aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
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

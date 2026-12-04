export const WORM_CATALOG_PATH = '/markets/external';
export const WORM_WEATHER_CITY_PATH = WORM_CATALOG_PATH + '/weather';
export const WORM_SPORTS_EVENT_PATH = WORM_CATALOG_PATH + '/sports';
export const WORM_EVENT_PATH = WORM_CATALOG_PATH + '/event';
export const WORM_OSCARS_PATH = WORM_CATALOG_PATH + '/oscars';

export function validWormEventId(id) {
  return typeof id === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id);
}

export function wormMarketPath(id) {
  return `${WORM_CATALOG_PATH}/${encodeURIComponent(id)}`;
}

export function wormWeatherCityPath(city) {
  return `${WORM_WEATHER_CITY_PATH}/${encodeURIComponent(city)}`;
}

export function wormSportsEventPath(eventId) {
  return `${WORM_SPORTS_EVENT_PATH}/${encodeURIComponent(eventId)}`;
}

export function wormEventPath(eventId) {
  return `${WORM_EVENT_PATH}/${encodeURIComponent(eventId)}`;
}

export function wormOscarsPath(year) {
  return `${WORM_OSCARS_PATH}/${year}`;
}

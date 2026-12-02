export const WORM_CATALOG_PATH = '/markets/external';
export const WORM_WEATHER_CITY_PATH = WORM_CATALOG_PATH + '/weather';

export function wormMarketPath(id) {
  return `${WORM_CATALOG_PATH}/${encodeURIComponent(id)}`;
}

export function wormWeatherCityPath(city) {
  return `${WORM_WEATHER_CITY_PATH}/${encodeURIComponent(city)}`;
}

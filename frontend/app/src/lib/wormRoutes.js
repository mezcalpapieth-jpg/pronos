export const WORM_CATALOG_PATH = '/markets/external';

export function wormMarketPath(id) {
  return `${WORM_CATALOG_PATH}/${encodeURIComponent(id)}`;
}

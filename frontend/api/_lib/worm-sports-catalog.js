import { publicJson } from './mxn-checkout-data.js';

const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function indexItems(rows) {
  const items = new Map();
  for (const row of rows) {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    if (typeof row?.slug !== 'string' || !SLUG.test(row.slug) || !name || name.length > 128
      || /[\x00-\x1f\x7f]/.test(name) || items.has(row.slug)) continue;
    items.set(row.slug, { slug: row.slug, name });
  }
  return items;
}

export async function getWormSportsCatalog({ fetchImpl = globalThis.fetch } = {}) {
  const response = await publicJson(fetchImpl, 'https://api.worm.wtf/sports/');
  if (response?.error || !Array.isArray(response?.data)) throw new Error('worm_invalid_data');

  const sportNames = indexItems(response.data);
  const leaguesBySport = new Map();
  for (const sport of response.data) {
    if (!sportNames.has(sport?.slug) || !Array.isArray(sport.leagues)) continue;
    const leagues = leaguesBySport.get(sport.slug) ?? [];
    for (const league of sport.leagues) leagues.push(league);
    leaguesBySport.set(sport.slug, leagues);
  }
  const sports = [...sportNames.values()].map(sport => ({
    ...sport, leagues: [...indexItems(leaguesBySport.get(sport.slug) ?? []).values()],
  }));
  return { sports, source: 'worm', readOnly: true };
}

const TIME_ZONE = 'America/Mexico_City';
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function citySlug(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function validWormWeatherCitySlug(value) {
  return typeof value === 'string' && value.length <= 100 && /^[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function getWormWeatherCity(market, lang = 'es') {
  if (market?.source !== 'worm' || market.category !== 'weather' || market.geoStatus !== 'verified') return null;
  const location = market.geoLocations?.[0];
  const country = location?.country?.toLowerCase();
  if (location?.granularity !== 'city' || !country || !location.name) return null;
  const nameSlug = citySlug(location.name);
  const mexicoCity = country === 'mx' && ['ciudad-de-mexico', 'mexico-city', 'cdmx'].includes(nameSlug);
  const panamaCity = country === 'pa' && ['ciudad-de-panama', 'panama-city'].includes(nameSlug);
  const london = country === 'gb' && ['london', 'londres'].includes(nameSlug);
  const slug = country + '-' + (mexicoCity ? 'mexico-city' : panamaCity ? 'panama-city' : london ? 'london' : nameSlug);
  if (!validWormWeatherCitySlug(slug)) return null;
  const name = mexicoCity ? (lang === 'en' ? 'Mexico City' : 'Ciudad de México')
    : panamaCity ? (lang === 'en' ? 'Panama City' : 'Ciudad de Panamá')
    : london ? (lang === 'en' ? 'London' : 'Londres') : location.name;
  return { slug, name, location };
}

export function groupWormWeatherCards(markets, lang = 'es', now = Date.now()) {
  const today = calendarDay(new Date(now).toISOString());
  const groups = new Map();
  const cards = [];
  for (const market of markets) {
    const city = getWormWeatherCity(market, lang);
    if (!city) {
      cards.push(market);
      continue;
    }
    let card = groups.get(city.slug);
    if (!card) {
      card = {
        id: 'worm-weather-city-' + city.slug,
        source: 'worm',
        surface: 'worm',
        category: 'weather',
        categoryLabel: market.categoryLabel,
        displayTitle: city.name,
        weatherCity: city.slug,
        marketCount: 0,
        sample: null,
        sampleDay: null,
        geoLocations: [city.location],
      };
      groups.set(city.slug, card);
      cards.push(card);
    }
    card.marketCount += 1;
    if (market.state !== 'open' || !market.contractTitle) continue;
    // The provider's observation date belongs to the underlying event. Its
    // resolution timestamp can be after midnight and refer to the next day.
    const day = observationDay(market.eventTitle, market.eventLogo)
      ?? calendarDay(market.endAt) ?? calendarDay(market.resolutionAt);
    if (day && day < today) continue;
    if (!card.sample || (day && (!card.sampleDay || day < card.sampleDay))) {
      card.sample = market;
      card.sampleDay = day;
    }
  }
  return cards;
}

function calendarDay(value) {
  const time = Date.parse(value ?? '');
  if (!Number.isFinite(time)) return null;
  const parts = Object.fromEntries(dayFormat.formatToParts(time).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function observationDay(eventTitle, eventLogo) {
  const date = /^(?:highest|lowest) temperature in .+ on ([a-z]+) ([0-9]{1,2})(?:,? ([0-9]{4}))?\?$/i.exec(eventTitle);
  if (!date) return null;
  const name = date[1].toLowerCase();
  const month = MONTHS.indexOf(name) + 1;
  if (!month) return null;
  // Worm omits the year from some event titles but includes the same date
  // in the underlying event's image URL.
  const published = /^https:\/\/cdn\.worm\.wtf\/events\/logos\/(?:[a-z0-9_-]+)-on-([a-z]+)-([0-9]{1,2})-([0-9]{4})\.(?:jpg|jpeg|png|webp)$/i.exec(eventLogo);
  const year = date[3] ?? (published && published[1].toLowerCase() === name && Number(published[2]) === Number(date[2]) ? published[3] : null);
  if (!year) return null;
  const day = [year, String(month).padStart(2, '0'), date[2].padStart(2, '0')].join('-');
  const time = Date.parse(day + 'T12:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day + 'T') ? day : null;
}

export function groupWormWeatherDays(markets) {
  const grouped = new Map();
  const seen = new Set();
  for (const market of markets) {
    if (seen.has(market.id)) continue;
    seen.add(market.id);
    const closingDay = calendarDay(market.endAt);
    const observed = observationDay(market.eventTitle, market.eventLogo);
    const day = closingDay ?? observed ?? calendarDay(market.resolutionAt);
    const kind = closingDay ? 'close' : observed ? 'observation' : day ? 'resolution' : 'unknown';
    const dayId = day ? kind + '-' + day : 'undated';
    if (!grouped.has(dayId)) grouped.set(dayId, { id: dayId, day, kind, events: new Map() });
    const bucket = grouped.get(dayId);
    // Name alone cannot identify a Worm event. Event-less markets each retain
    // their own entry even when two provider titles are identical.
    const eventId = market.eventId ?? 'market-' + market.id;
    if (!bucket.events.has(eventId)) {
      bucket.events.set(eventId, { id: eventId, title: market.eventLabel || market.contractTitle, markets: [] });
    }
    bucket.events.get(eventId).markets.push(market);
  }
  return [...grouped.values()]
    .sort((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999') || a.kind.localeCompare(b.kind))
    .map(bucket => ({ ...bucket, events: [...bucket.events.values()] }));
}

export function initialWormWeatherDay(days, now = Date.now()) {
  const today = calendarDay(new Date(now).toISOString());
  return days.find(day => day.day && day.day >= today) ?? days.find(day => day.kind === 'unknown') ?? days.at(-1);
}

export function wormWeatherDayLabel(day, lang = 'es') {
  const en = lang === 'en';
  if (!day.day) return en ? 'Date unavailable' : 'Sin fecha publicada';
  const date = new Intl.DateTimeFormat(en ? 'en-US' : 'es-MX', { dateStyle: 'medium', timeZone: TIME_ZONE })
    .format(new Date(day.day + 'T12:00:00Z'));
  const labels = {
    close: en ? 'Closes (Mexico City time)' : 'Cierre (hora de Ciudad de México)',
    observation: en ? 'Observation date' : 'Fecha de observación',
    resolution: en ? 'Expected resolution (Mexico City time)' : 'Resolución prevista (hora de Ciudad de México)',
  };
  const label = labels[day.kind];
  return `${date} · ${label}`;
}

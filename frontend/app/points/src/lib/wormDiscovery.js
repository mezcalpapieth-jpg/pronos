import { extractNewsLocations, normalizeGeoLocationToCountry } from '../../../src/lib/newsGeo.js';
import { wormRegionalSubject } from '../../../../shared/worm-geography.js';
import { isWormOscarsMarket } from './wormOscars.js';

// Reuse Pronos category slugs and translation keys. Technology/science are not
// evidence of AI; unrecognized provider categories stay visible under Other.
export const WORM_CATEGORIES = Object.freeze([
  { providerCategory: 'sports', category: 'deportes', tKey: 'points.cat.deportes', label: { es: 'Deportes', en: 'Sports' } },
  { providerCategory: 'crypto', category: 'crypto', tKey: 'points.cat.crypto', label: { es: 'Crypto', en: 'Crypto' } },
  { providerCategory: 'politics', category: 'politica', tKey: 'points.cat.politica', label: { es: 'Política Intl.', en: 'World Politics' } },
  { providerCategory: 'finance', category: 'finanzas', tKey: 'points.cat.finanzas', label: { es: 'Finanzas', en: 'Finance' } },
  { providerCategory: 'weather', category: 'weather', tKey: 'points.topic.weather', label: { es: 'Clima', en: 'Weather' } },
  { providerCategory: 'tech', category: 'other', tKey: null, label: { es: 'Tecnología', en: 'Technology' } },
  { providerCategory: 'wtf', category: 'neta', tKey: 'points.cat.neta', label: { es: 'Neta?', en: 'Neta?' } },
].map(item => Object.freeze({ ...item, label: Object.freeze(item.label) })));

// These classifications may appear in an unfiltered response but are not part
// of the documented query-category allowlist exported above.
const ADDITIONAL_CATEGORIES = [
  { providerCategory: 'entertainment', category: 'musica', tKey: 'points.cat.musica', label: { es: 'Entretenimiento', en: 'Entertainment' } },
  { providerCategory: 'ai', category: 'ai', tKey: 'points.cat.ai', label: { es: 'IA', en: 'AI' } },
  ...['science', 'other'].map(providerCategory => ({
    providerCategory, category: 'other', tKey: null, label: { es: 'Otros', en: 'Other' },
  })),
];

const CATEGORY_BY_PROVIDER = new Map([...WORM_CATEGORIES, ...ADDITIONAL_CATEGORIES].map(item => [item.providerCategory, item]));
const OTHER = CATEGORY_BY_PROVIDER.get('other');
const ENTERTAINMENT = CATEGORY_BY_PROVIDER.get('entertainment');
// The compact Worm catalog omits the child rules for Don Toliver's album features.
const NITROUS_FEATURES_EVENT = 'CJq6N5pGfXxWdKXWpfujF6qnUcid6zxKwEbQJUDSoS6H';
// Worm also puts news and novelty questions under WTF and Pop Culture. Use
// explicit entertainment subjects from the market or its parent event.
const ENTERTAINMENT_SUBJECTS = [
  ['tv', /\b(?:emmys|emmy (?:awards|winner|nomination)|love island|saturday night live|snl|netflix (?:show|series)|(?:limited|drama|comedy|television) series|(?:on|made for) television)\b/],
  ['cine', /\b(?:box office|golden globes|critics choice awards|netflix movie|film festival|best picture odds|highest grossing movie|rotten tomatoes score)\b/],
  ['musica', /\b(?:grammys|grammy (?:awards|winner|nomination)|billboard (?:200|hot 100)|lollapalooza|coachella|spotify streams|streams in 20\d{2}|album (?:sales|equivalent units|of the year)|release a new (?:album|song)|announce a new tour|halftime show performers|top \d+ song|stagecoach 20\d{2} headliners?)\b/],
  ['musica', /(?:^where will .+ perform this year$|\bperform at (?:madison square garden|las vegas sphere)\b)/],
  ['farandula', /\b(?:taylor swift(?: s)? (?:wedding|views on)|highest daily view count|vogue (?:us )?20\d{2} cover models|sports illustrated swimsuit issue|call her daddy)\b/],
];
const CITY_ALIASES = new Map([['mexico city', 'Ciudad de México']]);
// Bounded weather subjects observed in Worm's 2026-12-01 weather catalog. These
// names resolve to the EXISTING newsGeo city table; no station coordinates are
// invented. Other same-named cities and unmapped subjects remain unknown.
const WEATHER_CITIES = new Map([
  ['mexico city', 'Ciudad de México'], ['ciudad de mexico', 'Ciudad de México'],
  ['london', 'London'], ['londres', 'London'], ['buenos aires', 'Buenos Aires'], ['toronto', 'Toronto'],
]);
// Additional exact weather subjects require their settlement station, not just
// a familiar city name. NOAA stationinfo verified these on 2026-12-01:
// https://aviationweather.gov/api/site/stationinfo?ids=KSEA,KSFO,KDEN,MPMG&format=json
// MPMG's identity in Panama is also corroborated by the Panama AAC AIP,
// AD 2.2-MPMG (03 SEP 26). These points are stations, not city centroids.
const WEATHER_STATIONS = new Map([
  ['seattle', { name: 'Seattle', stationCode: 'KSEA', stationName: 'Seattle-Tacoma International Airport',
    country: 'US', lat: 47.44467, lng: -122.31442, subdivisionId: 'us-washington', subdivisionName: 'Washington' }],
  ['san francisco', { name: 'San Francisco', stationCode: 'KSFO', stationName: 'San Francisco International Airport',
    country: 'US', lat: 37.61961, lng: -122.36561, subdivisionId: 'us-california', subdivisionName: 'California' }],
  ['denver', { name: 'Denver', stationCode: 'KDEN', stationName: 'Denver International Airport',
    country: 'US', lat: 39.84657, lng: -104.65623, subdivisionId: 'us-colorado', subdivisionName: 'Colorado' }],
  ['panama city', { name: 'Panama City', stationCode: 'MPMG', stationName: 'Marcos A. Gelabert Intl Airport',
    country: 'PA', lat: 8.967, lng: -79.555 }],
]);

function text(value, max = 1000) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
}

function normalized(value) {
  return text(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function object(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function unknown(reason = 'location_not_provided') {
  return { status: 'unknown', reason, location: null };
}

function isWormEsports(market) {
  return market.sport === 'esports' || [market.logo, market.eventLogo, market.event?.logo].some(value => {
    try {
      const url = new URL(value);
      return url.origin === 'https://cdn.worm.wtf' && !url.username && !url.password
        && /^\/events\/logos\/esports\/[a-z0-9-]+\.png$/i.test(url.pathname);
    } catch {
      return false;
    }
  });
}

function isAlbumFeatureMarket(eventTitle, artist, description) {
  const album = normalized(text(eventTitle).match(/^(.+?)\s*[·:]\s*features$/i)?.[1]);
  if (!album || !artist) return false;
  const clause = text(description, 32_000)
    .match(/^If (.{1,300}?) is featured on the album (.{1,300}?), then the market resolves to Yes\./i);
  return clause != null && normalized(clause[1]) === artist && normalized(clause[2]) === album;
}

function entertainmentTopic(market) {
  if (isWormOscarsMarket(market)) return 'cine';
  const eventTitle = market.eventTitle ?? market.event?.title;
  const title = normalized(market.title);
  const isNitrousFeature = (market.eventId ?? market.event?.condition_id) === NITROUS_FEATURES_EVENT
    && normalized(eventTitle) === 'nitrous features';
  if (isNitrousFeature || isAlbumFeatureMarket(eventTitle, title, market.description)) return 'musica';
  const subjects = [normalized(eventTitle), title];
  return ENTERTAINMENT_SUBJECTS.find(([, pattern]) => subjects.some(subject => pattern.test(subject)))?.[0];
}

export function classifyWormMarket(market = {}, { lang = 'es' } = {}) {
  const providerCategory = text(market?.providerCategory ?? market?.category, 128).toLowerCase();
  if (providerCategory === 'sports' && isWormEsports(market)) {
    return { providerCategory, category: 'esports', categoryTags: ['esports', 'deportes'], topicTags: ['esports', 'deportes'],
      categoryLabel: 'Esports', providerCategoryLabel: lang === 'en' ? 'Sports' : 'Deportes', categoryTranslationKey: 'points.cat.esports' };
  }
  const mapped = CATEGORY_BY_PROVIDER.get(providerCategory) ?? OTHER;
  const topic = ['wtf', 'entertainment'].includes(providerCategory) ? entertainmentTopic(market) : null;
  if (topic) {
    return { providerCategory, category: ENTERTAINMENT.category, categoryTags: [ENTERTAINMENT.category],
      topicTags: [topic], categoryLabel: ENTERTAINMENT.label[lang] ?? ENTERTAINMENT.label.es,
      providerCategoryLabel: mapped.label[lang] ?? mapped.label.es, categoryTranslationKey: ENTERTAINMENT.tKey };
  }
  return { providerCategory: providerCategory || null, category: mapped.category,
    categoryTags: [mapped.category], topicTags: mapped === ENTERTAINMENT || mapped.category === 'other' ? [] : [mapped.category],
    categoryLabel: (mapped.category === 'other' ? OTHER : mapped).label[lang] ?? mapped.label.es,
    providerCategoryLabel: mapped.label[lang] ?? mapped.label.es, categoryTranslationKey: mapped.tKey };
}

function countryLocation(value) {
  const raw = text(value, 100);
  if (!raw) return null;
  const alias = { USA: 'US', UK: 'GB', MEX: 'MX', CAN: 'CA' };
  const code = alias[raw.toUpperCase()] ?? raw.toUpperCase();
  const byCode = normalizeGeoLocationToCountry({ country: code });
  if (/^[A-Z]{2}$/.test(code) && Number.isFinite(byCode.lat) && Number.isFinite(byCode.lng)) return byCode;
  // Only accept a whole explicit country name, never a country mentioned in a
  // title, team, politician's name, description, or resolution-source sentence.
  const candidates = extractNewsLocations({ title: raw }).filter(location => location.granularity === 'country');
  if (candidates.length !== 1) return null;
  const location = candidates[0];
  const names = [location.name, location.id.replace(/-/g, ' ')];
  for (const language of ['en', 'es']) {
    try { names.push(new Intl.DisplayNames([language], { type: 'region' }).of(location.country)); } catch { /* no new coordinates */ }
  }
  return names.some(name => normalized(name) === normalized(raw)) ? location : null;
}

function cityLocation(value, country = null) {
  const raw = text(value, 150);
  if (!raw) return null;
  const canonical = CITY_ALIASES.get(normalized(raw)) ?? raw;
  const candidates = extractNewsLocations({ title: canonical }).filter(location => location.granularity === 'city'
    && (!country || location.country === country.country)
    && [location.name, location.id.replace(/-/g, ' ')].some(name => normalized(name) === normalized(canonical)));
  return candidates.length === 1 ? candidates[0] : null;
}

function number(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolved(location, metadata) {
  return { status: 'verified', reason: null, location: { ...location, ...metadata } };
}

function structuredLocation(value, sourceField) {
  const countryValue = value.countryCode ?? value.country_code ?? value.country;
  const country = countryLocation(countryValue);
  const city = text(value.city, 150);
  const latValue = value.latitude ?? value.lat;
  const lngValue = value.longitude ?? value.lng;
  if (latValue != null || lngValue != null) {
    const lat = number(latValue);
    const lng = number(lngValue);
    if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return unknown('invalid_provider_coordinates');
    const label = city || text(value.name, 150) || country?.name || `${lat}, ${lng}`;
    return resolved({ id: `worm-location-${lat}-${lng}`, name: label,
      lat, lng, country: country?.country ?? null, region: country?.region ?? null,
      granularity: city ? 'city' : 'point', render: 'point', confidence: 0.95 },
    { source: 'worm_provider_coordinates', sourceField, approximate: false, confidenceLevel: 'provider_explicit' });
  }
  if (city && country) {
    const cityMatch = cityLocation(city, country);
    if (cityMatch) return resolved(cityMatch, { source: 'worm_provider_city', sourceField,
      approximate: true, confidenceLevel: 'explicit_city_lookup' });
    if (cityLocation(city)) return unknown('conflicting_provider_location');
  }
  // A city name alone is ambiguous outside the bounded weather-subject path.
  if (country) return resolved(country, { source: 'worm_provider_country', sourceField,
    approximate: true, confidenceLevel: 'explicit_country_centroid' });
  return unknown(city ? 'unverified_provider_city' : 'unverified_provider_location');
}

function weatherSubject(title) {
  const patterns = [
    /^(?:highest|lowest|average|maximum|minimum) temperature in (.+?) on .+\??$/i,
    /^(?:precipitation|rainfall|snowfall) in (.+?) (?:in|on|during) .+\??$/i,
    /^will it (?:rain|snow) in (.+?) (?:on|during) .+\??$/i,
  ];
  for (const pattern of patterns) {
    const match = text(title).match(pattern);
    if (match) return normalized(match[1]);
  }
  return null;
}

function weatherStationLocation(market, subject, sourceField) {
  const station = WEATHER_STATIONS.get(subject);
  if (!station) return unknown('weather_city_not_in_verified_lookup');
  const entries = [['description', market.description], ['rules', market.rules]];
  const evidence = [];
  for (const [field, value] of entries) {
    const paragraphs = typeof value === 'string' ? [value] : Array.isArray(value) ? value.slice(0, 100) : [];
    for (const paragraph of paragraphs) {
      // Only a settlement-source clause may corroborate geography. An airport
      // mentioned elsewhere, an execution venue, or a lookalike URL cannot.
      const clause = /The resolution source for this market will be the routine observations for ([^\n]{1,150}?) \(([A-Z0-9]{4})\) published here:\s*(https:\/\/[^\s<>"']+)/g;
      for (const match of text(paragraph, 32_000).matchAll(clause)) {
        let url;
        try { url = new URL(match[3]); } catch { return unknown('weather_station_not_corroborated'); }
        if (match[2] !== station.stationCode || normalized(match[1]) !== normalized(station.stationName)
          || url.protocol !== 'https:' || url.hostname !== 'aviationweather.gov' || url.username || url.password || url.port
          || !['/api/data/metar', '/api/site/metar'].includes(url.pathname)
          || url.searchParams.getAll('ids').length !== 1 || url.searchParams.get('ids') !== station.stationCode) {
          return unknown('conflicting_weather_station');
        }
        evidence.push({ field, url: url.href });
      }
    }
  }
  if (!evidence.length) return unknown('weather_station_not_corroborated');
  const country = countryLocation(station.country);
  return resolved({ ...station, id: `worm-weather-${station.stationCode.toLowerCase()}`,
    region: country?.region ?? null, granularity: 'city', render: 'point', confidence: 0.92 },
  { source: 'worm_event_weather_station', sourceField, evidenceSourceField: evidence[0].field,
    settlementSource: evidence[0].url, approximate: true,
    confidenceLevel: 'weather_subject_settlement_station', coordinateGranularity: 'weather_station',
    coordinateSource: `https://aviationweather.gov/api/site/stationinfo?ids=${station.stationCode}&format=json`,
    coordinateVerifiedAt: '2026-12-01' });
}

export function resolveWormMarketLocation(market = {}) {
  if (!object(market)) return unknown();
  // `venues` is execution routing at Worm and is deliberately never geography.
  const candidates = [
    ['geography', market.geography], ['location', market.location], ['geoLocation', market.geoLocation],
    ['event.location', market.event?.location], ['event.venue', market.event?.venue], ['eventVenue', market.eventVenue],
  ].filter(([, value]) => object(value));
  if (candidates.length) {
    const locations = candidates.map(([field, value]) => structuredLocation(value, field));
    if (locations.some(value => value.status !== 'verified')) return locations.find(value => value.status !== 'verified');
    const distinct = new Set(locations.map(value => `${value.location.lat}:${value.location.lng}`));
    return distinct.size === 1 ? locations[0] : unknown('ambiguous_provider_location');
  }
  if (classifyWormMarket(market).category !== 'weather') return unknown();
  const eventTitle = text(market.eventTitle ?? market.event?.title);
  const title = text(market.title);
  const subjects = [...new Set([weatherSubject(eventTitle), weatherSubject(title)].filter(Boolean))];
  if (subjects.length > 1) return unknown('ambiguous_weather_subject');
  if (!subjects.length) return unknown(/\b(worldwide|global|world)\b/i.test(eventTitle || title) ? 'global_market' : 'weather_subject_not_verified');
  const sourceField = weatherSubject(eventTitle) ? 'eventTitle' : 'title';
  const canonical = WEATHER_CITIES.get(subjects[0]);
  const location = canonical ? cityLocation(canonical) : null;
  if (!location) return weatherStationLocation(market, subjects[0], sourceField);
  return resolved(location, { source: 'worm_event_weather_subject',
    sourceField,
    approximate: true, confidenceLevel: 'weather_subject_city_centroid' });
}

function providerPrice(value) {
  const raw = typeof value === 'number' ? String(value) : text(value, 64);
  if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(raw)) return null;
  return raw;
}

function probability(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export function interleaveWormMarkets(native, worm) {
  const markets = [];
  for (let index = 0; index * 2 < native.length || index < worm.length; index += 1) {
    markets.push(...native.slice(index * 2, index * 2 + 2));
    if (index < worm.length) markets.push(worm[index]);
  }
  return markets;
}

export function localizeWormMarket(market, lang) {
  const translation = lang === 'es' ? market.translations?.es : null;
  if (!translation) return market;
  const outcomes = market.outcomes.map(outcome => {
    const label = translation.outcomes?.find(option => option.is_yes === outcome.is_yes)?.text;
    return label ? { ...outcome, text: label } : outcome;
  });
  return {
    ...market,
    title: translation.title || market.title,
    eventTitle: translation.eventTitle || market.eventTitle,
    description: translation.description || market.description,
    outcomes,
  };
}

function verifiedWormResult(market) {
  if (market.state !== 'resolved' || !market.provider || !Array.isArray(market.venues)) return null;
  const matches = market.venues.filter(venue => venue?.venue === market.provider);
  if (matches.length !== 1) return null;
  const { state, outcome } = matches[0].settlement ?? {};
  return state === 'settled' && ['yes', 'no', 'half', 'void'].includes(outcome) ? outcome : null;
}

export function toWormPronosCard(market = {}, { lang = 'es' } = {}) {
  if (!object(market)) return null;
  const id = text(market.id ?? market.condition_id, 128);
  const title = text(market.title);
  if (!id || !title) return null;
  const eventTitle = text(market.eventTitle ?? market.event?.title) || null;
  const eventId = text(market.eventId ?? market.event?.condition_id, 128) || null;
  const sourceOutcomes = Array.isArray(market.outcomes) && market.outcomes.length === 2
    ? market.outcomes : [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }];
  const localized = localizeWormMarket({ ...market, title, outcomes: sourceOutcomes }, lang);
  const eventLabel = localized.eventTitle ?? eventTitle;
  const displayTitle = eventLabel && eventLabel !== localized.title ? eventLabel + ' · ' + localized.title : localized.title;
  const geography = resolveWormMarketLocation(market);
  const location = geography.location;
  const lastTradePrice = providerPrice(market.lastTradePrice ?? market.last_trade_price);
  // Keep the last YES trade separate from provider-supplied probabilities.
  // Card display can label it as a reference without changing executable odds.
  const probabilityYes = probability(market.probabilityYes);
  const probabilityNo = probability(market.probabilityNo);
  const classification = classifyWormMarket(market, { lang });
  const endAt = text(market.endAt, 64) || null;
  // Political or economic jurisdiction does not establish a map location.
  const region = location?.region ?? (geography.reason === 'location_not_provided' ? wormRegionalSubject(market) : null);
  const geoTags = ['mexico', 'latam'].includes(region) ? [region] : [];
  const outcomes = localized.outcomes.map(outcome => outcome.text || (outcome.is_yes ? 'Yes' : 'No'));
  const prices = probabilityYes == null && probabilityNo == null
    ? null
    : localized.outcomes.map(outcome => outcome.is_yes ? probabilityYes : probabilityNo);
  return {
    id, source: 'worm', surface: 'worm', readOnly: true, executionReady: false,
    title, question: displayTitle, eventId, eventTitle, eventLabel, displayTitle,
    catalogTag: text(market.catalogTag, 64) || null,
    contractTitle: localized.title,
    ...classification,
    categoryTags: [...classification.categoryTags, ...(geoTags.length ? ['mexico'] : [])],
    sport: classification.category === 'esports' ? 'esports' : text(market.sport, 64) || null, league: text(market.league, 64) || null,
    createdAt: text(market.createdAt, 64) || null,
    startAt: text(market.startAt, 64) || null, startAtSource: text(market.startAtSource, 64) || null,
    endTime: endAt, endAt,
    status: market.state === 'open' ? 'active' : market.state === 'resolved' ? 'resolved' : null,
    resolvedOutcome: verifiedWormResult(market),
    outcomes, outcomeOptions: localized.outcomes,
    yesOutcome: outcomes[localized.outcomes.findIndex(outcome => outcome.is_yes)] ?? null,
    geoLocations: location ? [location] : [], geoStatus: geography.status, geoReason: geography.reason,
    locationLabel: location?.name ?? null, locationApproximate: location?.approximate ?? null,
    geoTags,
    lastTradePrice, probability: probabilityYes, probabilityYes, probabilityNo,
    priceSource: lastTradePrice != null ? 'worm_last_trade' : probabilityYes != null ? 'worm_normalized_probability' : null,
    prices, // Never seed 50/50 or manufacture the other side of a stale trade.
    state: text(market.state, 64) || null, resolutionAt: text(market.resolutionAt, 64) || null,
    logo: text(market.logo, 2000) || null,
    eventLogo: text(market.eventLogo ?? market.event?.logo, 2000) || null,
    eventThumbnail: text(market.eventThumbnail ?? market.event?.thumbnail_url, 2000) || null,
    observedAt: text(market.observedAt, 64) || null,
  };
}

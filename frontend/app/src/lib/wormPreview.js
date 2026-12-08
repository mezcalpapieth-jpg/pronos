import { WORM_CARD_BOOK_BATCH_SIZE } from '../../../shared/worm-card-books.js';
import { validWormGeoFilter } from '../../../shared/worm-geography.js';
import { WORM_HISTORY_RANGES } from '../../../shared/worm-history.js';
import { validWormTopicCutoff, wormTopicFilter } from '../../../shared/worm-topic-filters.js';
import { wormTradeAmount } from '../../../shared/worm-trade-amounts.js';
import { WORM_CACHED_VOLUME_BATCH_SIZE } from '../../../shared/worm-volumes.js';
import { validWormEventId } from './wormRoutes.js';

const ENDPOINT = '/api/worm-preview';
export const WORM_TICKETS_MXN = [100, 300, 1000];
const DEFAULT_RETRY_MS = 30_000;

const ERRORS = {
  worm_preview_disabled: 'La vista previa de Worm está deshabilitada en este entorno.',
  invalid_query: 'Revisa el mercado y el monto seleccionado.',
  market_not_found: 'El mercado ya no está disponible. Actualiza la lista.',
  market_not_trading: 'El mercado ya no acepta operaciones.',
  invalid_market_id: 'Selecciona un mercado de la lista.',
  upstream_unavailable: 'El proveedor no respondió. Intenta nuevamente.',
  worm_rate_limited: 'Las actualizaciones de Worm están en pausa. Intenta nuevamente en unos segundos.',
  stale_quote: 'La cotización caducó. Solicita una nueva.',
  stale_book: 'El libro está desactualizado. Vuelve a consultar.',
  funding_unavailable: 'Las rutas de fondeo no respondieron. Intenta nuevamente.',
  stale_fx: 'El tipo de cambio de referencia caducó. Vuelve a consultar.',
  invalid_fx: 'No se pudo verificar el tipo de cambio de referencia.',
};

const marketId = value => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const validMarket = value => value && marketId(value.id) && typeof value.title === 'string'
  && Array.isArray(value.outcomes) && value.outcomes.length === 2
  && value.outcomes.every(outcome => typeof outcome?.is_yes === 'boolean' && typeof outcome.text === 'string')
  && new Set(value.outcomes.map(outcome => outcome.is_yes)).size === 2;
const CATEGORIES = new Set(['politics', 'sports', 'crypto', 'wtf', 'tech', 'finance', 'weather']);
const CATALOG_SORTS = new Set(['trending', 'ending_soon', 'created', 'total_volume']);
const sportSlug = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value);
const validCursor = value => typeof value === 'string' && value.length <= 2000 && /^[\x21-\x7e]+$/.test(value);
const PUBLIC_READS = ['markets', 'resolved_markets', 'featured', 'market', 'history', 'weather_events', 'weather_event', 'sports_catalog', 'soccer_card', 'sports_events', 'sports_event', 'event', 'ranked_event', 'event_volumes', 'snapshot', 'stream', 'card_books'];
const validSnapshot = (result, id) => result?.source === 'worm' && result.readOnly === true
  && result.marketId === id && result.quoteOutcome === 'yes' && Number.isFinite(Date.parse(result.observedAt))
  && result.price && result.liquidity && result.movement && Array.isArray(result.sparkline);
const validKnownVolume = row => Number.isFinite(row?.totalVolume) && row.totalVolume >= 0
  && typeof row.observedAt === 'string' && Number.isFinite(Date.parse(row.observedAt)) && typeof row.stale === 'boolean';

function validCachedVolumes(rows, ids) {
  return Array.isArray(rows) && rows.length <= ids.length
    && rows.every(row => ids.includes(row?.id) && validKnownVolume(row))
    && new Set(rows.map(row => row.id)).size === rows.length;
}

function validMarketPage(result, maximum) {
  return Array.isArray(result.markets) && result.markets.length <= maximum && result.markets.every(validMarket)
    && (result.nextCursor == null || validCursor(result.nextCursor))
    && (result.hasMore == null || result.hasMore === (result.nextCursor != null))
    && new Set(result.markets.map(market => market.id)).size === result.markets.length;
}

function validWeatherEventMarket(market) {
  return market.category === 'weather' && market.state === 'open' && marketId(market.eventId);
}

function retryDelay(milliseconds) {
  return Number.isSafeInteger(milliseconds) && milliseconds > 0 ? Math.min(milliseconds, 2_147_483_647) : null;
}

function responseError(response, body) {
  const providerCode = typeof body?.error === 'string' ? body.error : body?.error?.code;
  const code = response.status === 429 ? 'worm_rate_limited' : providerCode;
  if (typeof code !== 'string' || !Object.hasOwn(ERRORS, code)) {
    return new Error('No se pudo completar la consulta. Intenta nuevamente.');
  }

  const error = Object.assign(new Error(ERRORS[code]), { code });
  if (code === 'worm_rate_limited') {
    const retryAfter = response.headers?.get?.('Retry-After');
    const milliseconds = /^\d+$/.test(retryAfter ?? '') ? Number(retryAfter) * 1000 : NaN;
    error.retryAfterMs = retryDelay(milliseconds) ?? DEFAULT_RETRY_MS;
  }
  return error;
}

export function wormQuoteExpired(expiresAt, now = Date.now()) {
  return !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= now;
}

export function createWormPreviewClient({ fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  async function request(parameters, signal) {
    const controller = new AbortController();
    if (signal?.aborted) throw new DOMException('La consulta fue reemplazada.', 'AbortError');
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, timeoutMs);
    const publicRead = PUBLIC_READS.includes(parameters.view) && parameters.only !== 'onair';
    try {
      const response = await fetchImpl(`${ENDPOINT}?${new URLSearchParams(parameters)}`, {
        // Vercel Preview protects the page and the same-origin API with a session cookie.
        method: 'GET', credentials: 'same-origin',
        cache: publicRead ? 'default' : 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true || !body.data || typeof body.data !== 'object') throw responseError(response, body);
      return body.data;
    } catch (error) {
      if (controller.signal.aborted && !signal?.aborted) {
        throw new Error('La consulta tardó demasiado. Intenta nuevamente.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }

  function selected(input) {
    if (!marketId(input.marketId) || !['yes', 'no'].includes(input.outcome)) {
      throw new Error('Selecciona un mercado y un resultado.');
    }
    return { marketId: input.marketId, outcome: input.outcome };
  }

  return {
    async featured({ signal, lang = 'en' } = {}) {
      const result = await request({ view: 'featured', ...(lang === 'es' ? { lang } : {}) }, signal);
      if (result.source !== 'worm' || result.readOnly !== true || !validMarketPage(result, 80)
        || !Array.isArray(result.pins) || !result.pins.every(pin => ['event', 'market'].includes(pin?.kind) && marketId(pin.id))) {
        throw new Error('No se pudieron verificar los mercados destacados.');
      }
      return result;
    },
    async markets({ resolved = false, signal, cursor = null, limit = 20, category = null, q = null, sort = null,
      sport = null, league = null, tag = null, group = null, geo = null, resolutionAfter = null, lang = 'en' } = {}) {
      const phrase = typeof q === 'string' ? q.replace(/\s+/gu, ' ').trim() || null : null;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor != null && !validCursor(cursor))
        || (category != null && !CATEGORIES.has(category)) || (sort != null && !CATALOG_SORTS.has(sort))
        || (sport != null && (category !== 'sports' || !sportSlug(sport)))
        || (league != null && (!sport || !sportSlug(league)))
        || (tag != null && !wormTopicFilter(category, tag))
        || (geo != null && (!validWormGeoFilter({ geo, tag, group, sport, league })))
        || (group != null && (group !== 'event' || category !== 'wtf' || tag != null))
        || (resolutionAfter != null && !validWormTopicCutoff(resolutionAfter))
        || (resolved && (tag != null || group != null || resolutionAfter != null))
        || (q != null && typeof q !== 'string')
        || (phrase != null && (phrase.length < 2 || phrase.length > 200 || /[\x00-\x1f\x7f]/.test(phrase)))) {
        throw new Error('Revisa los filtros y la página de mercados.');
      }
      const result = await request({ view: resolved ? 'resolved_markets' : 'markets', limit, ...(cursor ? { cursor } : {}),
        ...(category ? { category } : {}), ...(phrase ? { q: phrase } : {}), ...(sort ? { sort } : {}),
        ...(sport ? { sport } : {}), ...(league ? { league } : {}), ...(tag ? { tag } : {}), ...(group ? { group } : {}),
        ...(geo ? { geo } : {}),
        ...(resolutionAfter != null ? { resolutionAfter } : {}), ...(lang === 'es' ? { lang } : {}) }, signal);
      const maximum = !resolved && (tag || group || (geo && !sport)) ? limit * 2 : limit;
      if (!validMarketPage(result, maximum) || (resolved && (result.source !== 'worm' || result.readOnly !== true
        || !result.markets.every(market => market.state === 'resolved')))) {
        throw new Error('La lista de mercados está incompleta. Actualiza la consulta.');
      }
      return result;
    },
    async weatherEvents({ signal, cursor = null, limit = 100, resolutionAfter = null, lang = 'en' } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor != null && !validCursor(cursor))
        || (resolutionAfter != null && !validWormTopicCutoff(resolutionAfter))) {
        throw new Error('Revisa la página de eventos de clima.');
      }
      const result = await request({ view: 'weather_events', limit, ...(cursor ? { cursor } : {}),
        ...(resolutionAfter != null ? { resolutionAfter } : {}),
        ...(lang === 'es' ? { lang } : {}) }, signal);
      if (!validMarketPage(result, limit * 2) || !result.markets.every(validWeatherEventMarket)) {
        throw new Error('La lista de eventos de clima está incompleta. Actualiza la consulta.');
      }
      return result;
    },
    async weatherEvent(eventId, { signal, lang = 'en' } = {}) {
      if (!marketId(eventId)) throw new Error('Selecciona un evento de clima.');
      const result = await request({ view: 'weather_event', eventId, ...(lang === 'es' ? { lang } : {}) }, signal);
      if (result.eventId !== eventId || !validMarketPage(result, Infinity)
        || !result.markets.every(market => validWeatherEventMarket(market) && market.eventId === eventId)) {
        throw new Error('Los mercados recibidos no corresponden al evento seleccionado.');
      }
      return result.markets;
    },
    async sportsCatalog({ signal } = {}) {
      const result = await request({ view: 'sports_catalog' }, signal);
      const isNamed = row => sportSlug(row?.slug) && typeof row.name === 'string' && row.name.trim();
      if (result.source !== 'worm' || result.readOnly !== true || !Array.isArray(result.sports)
        || !result.sports.every(sport => isNamed(sport) && Array.isArray(sport.leagues) && sport.leagues.every(isNamed))) {
        throw new Error('No se pudo verificar el catálogo de ligas.');
      }
      return result;
    },
    async soccerCard(eventId, { signal } = {}) {
      if (!validWormEventId(eventId)) throw new Error('Selecciona un partido de la lista.');
      const result = await request({ view: 'soccer_card', eventId }, signal);
      const roles = ['home', 'draw', 'away'];
      const isPrice = price => price === null || (Number.isFinite(price) && price >= 0 && price <= 1);
      const outcomes = result.outcomes;
      if (result.eventId !== eventId || result.source !== 'worm' || result.readOnly !== true
        || result.priceSource !== 'last_trade' || !Array.isArray(outcomes)
        || (outcomes.length > 0 && (outcomes.length !== roles.length
          || !outcomes.every((row, i) => row?.role === roles[i] && marketId(row.marketId)
            && typeof row.title === 'string' && row.title.trim() && isPrice(row.yesPrice) && isPrice(row.noPrice))
          || new Set(outcomes.map(row => row.marketId)).size !== roles.length))) {
        throw new Error('Los mercados recibidos no corresponden al partido seleccionado.');
      }
      return result;
    },
    async sportsEvents({ signal, sport, league, sort, cursor = null, limit = 48, resolutionAfter = null, lang = 'en' } = {}) {
      if (!sportSlug(sport) || (league != null && !sportSlug(league)) || (sort != null && !CATALOG_SORTS.has(sort))
        || !Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor != null && !validCursor(cursor))
        || (resolutionAfter != null && !validWormTopicCutoff(resolutionAfter))) {
        throw new Error('Revisa los filtros de eventos deportivos.');
      }
      const result = await request({ view: 'sports_events', sport, limit, ...(league ? { league } : {}), ...(sort ? { sort } : {}),
        ...(cursor ? { cursor } : {}), ...(resolutionAfter != null ? { resolutionAfter } : {}),
        ...(lang === 'es' ? { lang } : {}) }, signal);
      if (!validMarketPage(result, limit * 2)
        || !result.markets.every(market => market.category === 'sports' && market.state === 'open'
          && validWormEventId(market.eventId) && market.sport === sport && (!league || market.league === league))) {
        throw new Error('La lista de eventos deportivos está incompleta. Actualiza la consulta.');
      }
      return result;
    },
    async sportsEvent(eventId, { signal, lang = 'en' } = {}) {
      if (!marketId(eventId)) throw new Error('Selecciona un evento deportivo.');
      const result = await request({ view: 'sports_event', eventId, ...(lang === 'es' ? { lang } : {}) }, signal);
      if (result.eventId !== eventId || !validMarketPage(result, Infinity)
        || !result.markets.every(market => market.category === 'sports' && market.state === 'open' && market.eventId === eventId)) {
        throw new Error('Los mercados recibidos no corresponden al evento seleccionado.');
      }
      return result.markets;
    },
    async event(eventId, { signal, lang = 'en' } = {}) {
      if (!validWormEventId(eventId)) throw new Error('Selecciona un evento de la lista.');
      const result = await request({ view: 'event', eventId, ...(lang === 'es' ? { lang } : {}) }, signal);
      if (result.eventId !== eventId || result.source !== 'worm' || result.readOnly !== true
        || typeof result.title !== 'string' || !result.title.trim()
        || typeof result.category !== 'string' || !validMarketPage(result, Infinity)
        || !result.markets.every(market => market.eventId === eventId)) {
        throw new Error('Los mercados recibidos no corresponden al evento seleccionado.');
      }
      return result;
    },
    async rankedEvent(eventId, { lang = 'en' } = {}) {
      if (!validWormEventId(eventId)) throw new Error('Selecciona un evento de la lista.');
      const result = await request({ view: 'ranked_event', eventId, ...(lang === 'es' ? { lang } : {}) });
      if (result.eventId !== eventId || result.source !== 'worm' || result.readOnly !== true
        || !validMarketPage(result, 8)
        || !result.markets.every(market => market.eventId === eventId && market.state === 'open')) {
        throw new Error('Los mercados recibidos no corresponden al evento seleccionado.');
      }
      return result.markets;
    },
    async eventVolumes(eventId, { offset = 0, signal } = {}) {
      if (!validWormEventId(eventId) || !Number.isSafeInteger(offset) || offset < 0) {
        throw new Error('Selecciona un evento de la lista.');
      }
      const result = await request({ view: 'event_volumes', eventId, ...(offset ? { offset } : {}) }, signal);
      if (result.eventId !== eventId || result.source !== 'worm' || result.readOnly !== true
        || (result.nextOffset != null && (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= offset))
        || !Array.isArray(result.markets) || !result.markets.every(row => marketId(row?.id)
          && (row.totalVolume === null || (Number.isFinite(row.totalVolume) && row.totalVolume >= 0)))
        || new Set(result.markets.map(row => row.id)).size !== result.markets.length) {
        throw new Error('El volumen recibido no corresponde al evento seleccionado.');
      }
      return { markets: result.markets, nextOffset: result.nextOffset ?? null, retryAfterMs: retryDelay(result.retryAfterMs) };
    },
    async cachedMarketVolumes(ids, { signal } = {}) {
      if (!Array.isArray(ids) || !ids.length || ids.length > WORM_CACHED_VOLUME_BATCH_SIZE
        || !ids.every(marketId) || new Set(ids).size !== ids.length) {
        throw new Error('Selecciona mercados de la lista.');
      }
      const result = await request({ view: 'cached_volumes', marketIds: [...ids].sort().join(',') }, signal);
      if (result.source !== 'worm' || result.readOnly !== true || !validCachedVolumes(result.markets, ids)) {
        throw new Error('El volumen recibido no corresponde a los mercados seleccionados.');
      }
      return result;
    },
    async marketVolume(id, { signal } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      const result = await request({ view: 'market_volume', marketId: id }, signal);
      const { volume } = result;
      const missing = volume?.totalVolume === null && volume.observedAt === null && volume.stale === false;
      if (result.source !== 'worm' || result.readOnly !== true || volume?.id !== id
        || (!missing && !validKnownVolume(volume))) {
        throw new Error('El volumen recibido no corresponde al mercado seleccionado.');
      }
      const retryAfterMs = retryDelay(result.retryAfterMs);
      return { source: 'worm', readOnly: true, volume, ...(retryAfterMs != null ? { retryAfterMs } : {}) };
    },
    async market(id, { signal, lang = 'en' } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      const result = await request({ view: 'market', marketId: id, ...(lang === 'es' ? { lang } : {}) }, signal);
      const market = result.market || result;
      if (!validMarket(market) || market.id !== id) throw new Error('El mercado recibido cambió. Actualiza la lista.');
      return market;
    },
    async history(id, { signal, range, includeWindow = false } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      if (range != null && !Object.hasOwn(WORM_HISTORY_RANGES, range)) throw new Error('Selecciona un periodo válido.');
      const result = await request({ view: 'history', marketId: id, ...(range != null ? { range } : {}) }, signal);
      if (result.marketId !== id || (range != null && result.range !== range)
        || !Array.isArray(result.series) || result.series.length !== 2
        || !result.series.every((series, index) => series?.key === ['yes', 'no'][index] && Array.isArray(series.data)
          && series.data.every(point => Number.isSafeInteger(point?.t) && Number.isFinite(point.p) && point.p >= 0 && point.p <= 100))) {
        throw new Error('No se pudo verificar el historial recibido.');
      }
      if (includeWindow) {
        const window = WORM_HISTORY_RANGES[result.range];
        if (!window || result.interval !== window.interval || !Number.isSafeInteger(result.startTime)
          || !Number.isSafeInteger(result.endTime) || result.endTime - result.startTime !== window.seconds) {
          throw new Error('No se pudo verificar el periodo recibido.');
        }
        return result;
      }
      return result.series;
    },
    async snapshot(id, { signal, live = false } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      const result = await request({ view: 'snapshot', marketId: id, ...(live ? { live: '1' } : {}) }, signal);
      if (!validSnapshot(result, id)) throw new Error('No se pudo verificar el resumen de liquidez.');
      return result;
    },
    async stream({ signal, only } = {}) {
      if (only != null && only !== 'onair') throw new Error('Selecciona una vista válida.');
      const result = await request({ view: 'stream', ...(only ? { only } : {}) }, signal);
      if (!result.onAir || (result.onAir.marketId != null && !marketId(result.onAir.marketId))) {
        throw new Error('No se pudo verificar el mercado al aire.');
      }
      if (!only && (result.source !== 'worm' || result.readOnly !== true
        || !Array.isArray(result.markets) || !Array.isArray(result.errors)
        || !result.markets.every(entry => marketId(entry?.marketId) && typeof entry.label === 'string'
          && validSnapshot(entry.snapshot, entry.marketId))
        || new Set(result.markets.map(entry => entry.marketId)).size !== result.markets.length)) {
        throw new Error('No se pudo verificar la lista de mercados al aire.');
      }
      return result;
    },
    async book(input, { signal, depth } = {}) {
      if (depth != null && (!Number.isInteger(depth) || depth < 1 || depth > 100)) throw new Error('Selecciona una profundidad válida.');
      const result = await request({ view: 'book', ...selected(input), ...(depth != null ? { depth } : {}) }, signal);
      if (result.marketId !== input.marketId || result.outcome !== input.outcome
        || (depth != null && result.depthLimit !== depth) || !Array.isArray(result.bids) || !Array.isArray(result.asks)) {
        throw new Error('El libro recibido no corresponde al resultado seleccionado.');
      }
      return result;
    },
    async cardBooks({ marketIds, signal }) {
      if (!Array.isArray(marketIds) || !marketIds.length || marketIds.length > WORM_CARD_BOOK_BATCH_SIZE
        || !marketIds.every(marketId) || new Set(marketIds).size !== marketIds.length) {
        throw new Error('Selecciona mercados de la lista.');
      }
      const result = await request({ view: 'card_books', marketIds: [...marketIds].sort().join(',') }, signal);
      if (!Array.isArray(result.books) || !result.books.every(book => marketIds.includes(book?.marketId))
        || new Set(result.books.map(book => book.marketId)).size !== result.books.length) {
        throw new Error('Los precios recibidos no corresponden a los mercados seleccionados.');
      }
      const { volumes } = result;
      const validVolumes = validCachedVolumes(volumes, marketIds);
      return { books: result.books, retryAfterMs: retryDelay(result.retryAfterMs), ...(validVolumes ? { volumes } : {}) };
    },
    async trade(input, { signal } = {}) {
      const amount = wormTradeAmount(input, WORM_TICKETS_MXN);
      if (!amount) throw new Error('Selecciona una operación y un monto válido.');
      const result = await request({
        view: 'trade', ...selected(input), side: input.side, ...amount,
      }, signal);
      if (result.marketId !== input.marketId || result.outcome !== input.outcome
        || result.side !== input.side || result.executable !== false
        || (amount.mxnAmount != null && Number(result.mxnAmount) !== amount.mxnAmount)
        || (amount.maxSpendMxn != null && (result.maxSpendMxn !== amount.maxSpendMxn || result.readOnly !== true
          || result.amountBasis !== 'max_spend' || !['within_budget', 'exceeds_budget', 'unverified'].includes(result.budgetStatus)
          || (result.budgetStatus === 'exceeds_budget' && result.status !== 'unavailable')))
        || (amount.shareAmount != null && (result.shareAmount !== amount.shareAmount || result.readOnly !== true
          || result.amountBasis !== 'exact_shares'))) {
        throw new Error('La simulación recibida no corresponde a esta operación.');
      }
      return result;
    },
    async funding({ direction, mxnAmount, usdcAmount }, { signal } = {}) {
      if (!['deposit', 'cashout'].includes(direction) || !WORM_TICKETS_MXN.includes(mxnAmount)
        || (usdcAmount != null && (direction !== 'cashout' || !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,6})?$/.test(usdcAmount) || Number(usdcAmount) <= 0))) {
        throw new Error('Selecciona un movimiento y un monto válido.');
      }
      const result = await request({ view: 'funding', direction, mxnAmount, ...(usdcAmount ? { usdcAmount } : {}) }, signal);
      if (result.direction !== direction || Number(result.mxnAmount) !== mxnAmount
        || result.network !== 'solana' || !Array.isArray(result.options) || result.executable !== false
        || !result.options.every(option => option && typeof option.id === 'string' && option.executable === false)
        || new Set(result.options.map(option => option.id)).size !== result.options.length
        || result.pronosSubsidyMxn !== '0') {
        throw new Error('No se pudieron verificar las rutas de fondeo.');
      }
      return result;
    },
  };
}

const ENDPOINT = '/api/worm-preview';
export const WORM_TICKETS_MXN = [100, 300, 1000];

const ERRORS = {
  worm_preview_disabled: 'La vista previa de Worm está deshabilitada en este entorno.',
  invalid_query: 'Revisa el mercado y el monto seleccionado.',
  market_not_found: 'El mercado ya no está disponible. Actualiza la lista.',
  market_not_trading: 'El mercado ya no acepta operaciones.',
  invalid_market_id: 'Selecciona un mercado de la lista.',
  upstream_unavailable: 'El proveedor no respondió. Intenta nuevamente.',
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
const CATALOG_SORTS = new Set(['trending', 'ending_soon']);
const sportSlug = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value);
const validCursor = value => typeof value === 'string' && value.length <= 2000 && /^[\x21-\x7e]+$/.test(value);
const PUBLIC_READS = ['markets', 'market', 'history', 'weather_events', 'weather_event'];

function validMarketPage(result, maximum) {
  return Array.isArray(result.markets) && result.markets.length <= maximum && result.markets.every(validMarket)
    && (result.nextCursor == null || validCursor(result.nextCursor))
    && (result.hasMore == null || result.hasMore === (result.nextCursor != null))
    && new Set(result.markets.map(market => market.id)).size === result.markets.length;
}

function validWeatherEventMarket(market) {
  return market.category === 'weather' && market.state === 'open' && marketId(market.eventId);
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
    const publicRead = PUBLIC_READS.includes(parameters.view);
    try {
      const response = await fetchImpl(`${ENDPOINT}?${new URLSearchParams(parameters)}`, {
        // Vercel Preview protects the page and the same-origin API with a session cookie.
        method: 'GET', credentials: 'same-origin',
        cache: publicRead ? 'default' : 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true || !body.data || typeof body.data !== 'object') {
        const code = typeof body?.error === 'string' ? body.error : body?.error?.code;
        throw new Error(ERRORS[code] || 'No se pudo completar la consulta. Intenta nuevamente.');
      }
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
    async markets({ signal, cursor = null, limit = 20, category = null, q = null, sort = null, sport = null, league = null, lang = 'en' } = {}) {
      const phrase = typeof q === 'string' ? q.replace(/\s+/gu, ' ').trim() || null : null;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor != null && !validCursor(cursor))
        || (category != null && !CATEGORIES.has(category)) || (sort != null && !CATALOG_SORTS.has(sort))
        || (sport != null && (category !== 'sports' || !sportSlug(sport)))
        || (league != null && (!sport || !sportSlug(league)))
        || (q != null && typeof q !== 'string')
        || (phrase != null && (phrase.length < 2 || phrase.length > 200 || /[\x00-\x1f\x7f]/.test(phrase)))) {
        throw new Error('Revisa los filtros y la página de mercados.');
      }
      const result = await request({ view: 'markets', limit, ...(cursor ? { cursor } : {}),
        ...(category ? { category } : {}), ...(phrase ? { q: phrase } : {}), ...(sort ? { sort } : {}),
        ...(sport ? { sport } : {}), ...(league ? { league } : {}), ...(lang === 'es' ? { lang } : {}) }, signal);
      if (!validMarketPage(result, limit)) {
        throw new Error('La lista de mercados está incompleta. Actualiza la consulta.');
      }
      return result;
    },
    async weatherEvents({ signal, cursor = null, limit = 100, lang = 'en' } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor != null && !validCursor(cursor))) {
        throw new Error('Revisa la página de eventos de clima.');
      }
      const result = await request({ view: 'weather_events', limit, ...(cursor ? { cursor } : {}),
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
    async market(id, { signal, lang = 'en' } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      const result = await request({ view: 'market', marketId: id, ...(lang === 'es' ? { lang } : {}) }, signal);
      const market = result.market || result;
      if (!validMarket(market) || market.id !== id) throw new Error('El mercado recibido cambió. Actualiza la lista.');
      return market;
    },
    async history(id, { signal, range } = {}) {
      if (!marketId(id)) throw new Error('Selecciona un mercado de la lista.');
      if (range != null && !['24h', '7d', '30d'].includes(range)) throw new Error('Selecciona un periodo válido.');
      const result = await request({ view: 'history', marketId: id, ...(range != null ? { range } : {}) }, signal);
      if (result.marketId !== id || (range != null && result.range !== range)
        || !Array.isArray(result.series) || result.series.length !== 2
        || !result.series.every((series, index) => series?.key === ['yes', 'no'][index] && Array.isArray(series.data)
          && series.data.every(point => Number.isSafeInteger(point?.t) && Number.isFinite(point.p) && point.p >= 0 && point.p <= 100))) {
        throw new Error('No se pudo verificar el historial recibido.');
      }
      return result.series;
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
    async trade(input, { signal } = {}) {
      if (!['buy', 'sell'].includes(input.side) || !WORM_TICKETS_MXN.includes(input.mxnAmount)) {
        throw new Error('Selecciona una operación y un monto válido.');
      }
      const result = await request({
        view: 'trade', ...selected(input), side: input.side, mxnAmount: input.mxnAmount,
      }, signal);
      if (result.marketId !== input.marketId || result.outcome !== input.outcome
        || result.side !== input.side || Number(result.mxnAmount) !== input.mxnAmount || result.executable !== false) {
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

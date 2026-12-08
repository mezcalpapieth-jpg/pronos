import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormPreviewClient, wormQuoteExpired } from './wormPreview.js';

const marketId = '2Vaqaxp8hUuP8Y8eoAf7pPBUnMTtutSQge7GFLkoTbBE';
const market = { id: marketId, title: 'Example market', outcomes: [
  { is_yes: true, text: 'Sí' }, { is_yes: false, text: 'No' },
] };
const response = data => ({ ok: true, json: async () => ({ ok: true, data }) });
const funding = { direction: 'deposit', mxnAmount: '300', network: 'solana', executable: false,
  pronosSubsidyMxn: '0', options: [{ id: 'etherfuse', status: 'setup_required', executable: false }] };

test('funding preview sends the movement and ticket without wallet or email fields', async () => {
  let observed;
  const client = createWormPreviewClient({ fetchImpl: async (url, options) => {
    observed = { url: new URL(url, 'https://pronos.example'), options };
    return response(funding);
  } });
  await client.funding({ direction: 'deposit', mxnAmount: 300, walletAddress: 'private-session-address', email: 'private' });
  assert.deepEqual(Object.fromEntries(observed.url.searchParams), { view: 'funding', direction: 'deposit', mxnAmount: '300' });
  assert.equal(observed.options.method, 'GET');
  assert.equal(observed.options.body, undefined);
  assert.equal(observed.options.cache, 'no-store');
});

test('a mismatched network, ticket, executable route, or subsidy cannot render as funding preview', async () => {
  for (const changed of [
    { network: 'polygon' }, { mxnAmount: 100 }, { executable: true }, { pronosSubsidyMxn: '1' },
    { options: [{ id: 'etherfuse', executable: true }] },
  ]) {
    const client = createWormPreviewClient({ fetchImpl: async () => response({ ...funding, ...changed }) });
    await assert.rejects(client.funding({ direction: 'deposit', mxnAmount: 300 }), /verificar las rutas/);
  }
});

test('market catalog rejects ambiguous binary outcomes and duplicate market IDs', async () => {
  for (const markets of [
    [market, market],
    [{ ...market, outcomes: [{ is_yes: true, text: 'A' }, { is_yes: true, text: 'B' }] }],
  ]) {
    const client = createWormPreviewClient({ fetchImpl: async () => response({ markets }) });
    await assert.rejects(client.markets(), /lista de mercados está incompleta/);
  }
});

test('resolved market pages retain the cursor and require all rows to be resolved', async () => {
  const seen = [];
  const nextCursor = 'archive+/=?';
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const query = new URL(target, 'https://pronos.example').searchParams;
    seen.push(Object.fromEntries(query));
    assert.equal(options.cache, 'default');
    return response({ source: 'worm', readOnly: true,
      markets: [{ ...market, state: query.has('cursor') ? 'canceled' : 'resolved' }],
      nextCursor, hasMore: true });
  } });
  const page = await client.markets({ resolved: true, category: 'politics' });
  await assert.rejects(client.markets({ resolved: true, category: 'politics', cursor: page.nextCursor }),
    /lista de mercados está incompleta/);
  await assert.rejects(client.markets({ resolved: true, resolutionAfter: 1_799_999_700 }), /Revisa los filtros/);
  assert.deepEqual(seen, [
    { view: 'resolved_markets', limit: '20', category: 'politics' },
    { view: 'resolved_markets', limit: '20', category: 'politics', cursor: nextCursor },
  ]);
});

test('catalog supports server-side search, weather filters and opaque paginated continuation with public requests', async () => {
  const calls = [];
  const cursor = 'opaque.Token+/=?&';
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const url = new URL(target, 'https://pronos.example');
    calls.push({ url, options });
    return response({ markets: [market], nextCursor: calls.length === 1 ? cursor : null, hasMore: calls.length === 1 });
  } });
  const first = await client.markets({ limit: 100, category: 'weather', q: '  Mexico  City ' });
  const next = await client.markets({ cursor: first.nextCursor, limit: 100, category: 'weather', q: 'Mexico City' });
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { view: 'markets', limit: '100', category: 'weather', q: 'Mexico City' });
  assert.equal(calls[1].url.searchParams.get('cursor'), cursor);
  assert.equal(next.nextCursor, null);
  assert.equal(next.hasMore, false);
  assert(calls.every(call => call.options.credentials === 'same-origin' && call.options.cache === 'default'));
});

test('catalog malformed input is rejected before fetching, and invalid continuation metadata is rejected', async () => {
  let requests = 0;
  const client = createWormPreviewClient({ fetchImpl: async () => { requests++; return response({ markets: [] }); } });
  for (const input of [{ limit: 0 }, { limit: 101 }, { limit: '100' }, { cursor: '' }, { cursor: 'bad\n' },
    { category: 'not-a-category' }, { category: 'sports', group: 'event' }, { category: 'wtf', group: 'other' },
    { q: 'a' }, { q: 42 }, { sort: 'newest' }, { resolutionAfter: 0 }]) {
    await assert.rejects(client.markets(input), /filtros y la página/);
  }
  assert.equal(requests, 0);
  for (const metadata of [{ nextCursor: 'bad\n' }, { nextCursor: null, hasMore: true }, { nextCursor: 'more', hasMore: false }]) {
    const invalid = createWormPreviewClient({ fetchImpl: async () => response({ markets: [market], ...metadata }) });
    await assert.rejects(invalid.markets(), /lista de mercados está incompleta/);
  }
});

test('tagged catalog requests preserve scope and accept two samples per parent', async () => {
  const calls = [];
  const cursor = 'opaque-topic+page';
  const client = createWormPreviewClient({ fetchImpl: async (target) => {
    calls.push(Object.fromEntries(new URL(target, 'https://pronos.example').searchParams));
    return response({ markets: [market, { ...market, id: '22222222222222222222222222222222' }], nextCursor: cursor });
  } });
  const input = { limit: 1, category: 'finance', tag: 'treasuries', resolutionAfter: 1_799_999_700, lang: 'es' };
  const first = await client.markets(input);
  await client.markets({ ...input, cursor: first.nextCursor });
  assert.equal(first.markets.length, 2);
  assert.deepEqual(calls, [{ view: 'markets', limit: '1', category: 'finance', tag: 'treasuries', resolutionAfter: '1799999700', lang: 'es' },
    { ...calls[0], cursor }]);
  await assert.rejects(client.markets({ ...input, tag: 'bitcoin' }), /filtros y la página/);
  assert.equal(calls.length, 2);
  const grouped = await client.markets({ limit: 1, category: 'wtf', group: 'event', cursor });
  assert.equal(grouped.markets.length, 2);
  assert.deepEqual(calls[2], { view: 'markets', limit: '1', cursor, category: 'wtf', group: 'event' });
});

test('weather hubs discover dates separately from the selected event contracts', async () => {
  const eventId = '8e1uQHd6GeXbcdDgLnii2ojp5dUiyzHERH2B6c1fTBAp';
  const forecast = { ...market, state: 'open', category: 'weather', eventId };
  const calls = [];
  const cursor = 'event.offset+1';
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const url = new URL(target, 'https://pronos.example');
    const query = Object.fromEntries(url.searchParams);
    calls.push(query);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'default');
    return response(query.view === 'weather_events'
      ? { markets: [forecast], nextCursor: cursor, hasMore: true }
      : { eventId, markets: [forecast] });
  } });

  const filters = { limit: 100, lang: 'es', resolutionAfter: 1_799_999_700 };
  const page = await client.weatherEvents(filters);
  await client.weatherEvents({ ...filters, cursor: page.nextCursor });
  assert.deepEqual(await client.weatherEvent(eventId, { lang: 'es' }), [forecast]);
  assert.deepEqual(calls, [
    { view: 'weather_events', limit: '100', resolutionAfter: '1799999700', lang: 'es' },
    { view: 'weather_events', limit: '100', cursor, resolutionAfter: '1799999700', lang: 'es' },
    { view: 'weather_event', eventId, lang: 'es' },
  ]);
});

test('weather event detail refuses incomplete or unrelated contracts', async () => {
  const eventId = '8e1uQHd6GeXbcdDgLnii2ojp5dUiyzHERH2B6c1fTBAp';
  const forecast = { ...market, state: 'open', category: 'weather', eventId };
  for (const result of [
    { eventId: marketId, markets: [] },
    { eventId, markets: [{ ...forecast, eventId: marketId }] },
    { eventId, markets: [{ ...forecast, state: 'closed' }] },
    { eventId, markets: [{ ...forecast, category: 'sports' }] },
    { eventId, markets: [forecast, forecast] },
  ]) {
    const client = createWormPreviewClient({ fetchImpl: async () => response(result) });
    await assert.rejects(client.weatherEvent(eventId), /no corresponden al evento seleccionado/);
  }
});

test('the selected outcome and requested ticket must match the trade response', async () => {
  const input = { marketId, outcome: 'yes', side: 'buy', mxnAmount: 100 };
  for (const changed of [{ outcome: 'no' }, { side: 'sell' }, { mxnAmount: 300 }, { executable: true }]) {
    const client = createWormPreviewClient({ fetchImpl: async () => response({ ...input, executable: false, ...changed }) });
    await assert.rejects(client.trade(input), /no corresponde a esta operación/);
  }
});

test('custom bets send a buy budget or a share quantity and verify the corresponding response', async () => {
  const seen = [];
  const base = { marketId, outcome: 'yes' };
  const buy = { ...base, side: 'buy', maxSpendMxn: '247.50' };
  const sell = { ...base, side: 'sell', shareAmount: '0.000001' };
  const quotes = [
    { ...buy, readOnly: true, executable: false, amountBasis: 'max_spend', budgetStatus: 'within_budget' },
    { ...sell, readOnly: true, executable: false, amountBasis: 'exact_shares' },
  ];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    seen.push(Object.fromEntries(new URL(target, 'https://pronos.example').searchParams));
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    return response(quotes[seen.length - 1]);
  } });
  assert.deepEqual(await client.trade(buy), quotes[0]);
  assert.deepEqual(await client.trade(sell), quotes[1]);
  assert.deepEqual(seen, [{ view: 'trade', ...buy }, { view: 'trade', ...sell }]);

  for (const mismatch of [{ maxSpendMxn: '247.5' }, { amountBasis: 'input_funds' }, { budgetStatus: null },
    { budgetStatus: 'exceeds_budget', status: 'estimated' }, { readOnly: false }, { executable: true }]) {
    const invalid = createWormPreviewClient({ fetchImpl: async () => response({ ...quotes[0], ...mismatch }) });
    await assert.rejects(invalid.trade(buy), /no corresponde a esta operación/);
  }
  const wrongShares = createWormPreviewClient({ fetchImpl: async () => response({ ...quotes[1], shareAmount: '1' }) });
  await assert.rejects(wrongShares.trade(sell), /no corresponde a esta operación/);
});

test('custom trade parameters must be canonical, bounded, and compatible with the side', async () => {
  const client = createWormPreviewClient({ fetchImpl: () => assert.fail('Unexpected provider lookup') });
  const common = { marketId, outcome: 'yes' };
  for (const input of [{ side: 'buy', maxSpendMxn: '100000.01' }, { side: 'buy', maxSpendMxn: 12.5 },
    { side: 'buy', maxSpendMxn: '12.5\n' }, { side: 'buy', maxSpendMxn: '12.5', mxnAmount: 100 },
    { side: 'sell', shareAmount: '01.5' }, { side: 'sell', shareAmount: '0.0000001' },
    { side: 'sell', shareAmount: '100000.000001' }, { side: 'sell', shareAmount: '1', maxSpendMxn: '1' },
    { side: 'sell', maxSpendMxn: '1' }, { side: 'buy', shareAmount: '1' }]) {
    await assert.rejects(client.trade({ ...common, ...input }), /monto válido/);
  }
});

test('unsupported tickets and arbitrary market IDs are rejected before fetching', async () => {
  let fetched = false;
  const client = createWormPreviewClient({ fetchImpl: async () => { fetched = true; return response({}); } });
  await assert.rejects(client.trade({ marketId, outcome: 'yes', side: 'buy', mxnAmount: 200 }), /monto válido/);
  await assert.rejects(client.book({ marketId: '../wallet', outcome: 'yes' }), /Selecciona un mercado/);
  assert.equal(fetched, false);
});

test('a book for another outcome is rejected', async () => {
  const client = createWormPreviewClient({ fetchImpl: async () => response({ marketId, outcome: 'no', bids: [], asks: [] }) });
  await assert.rejects(client.book({ marketId, outcome: 'yes' }), /no corresponde al resultado/);
});

test('server errors are rendered using a safe local message', async () => {
  const client = createWormPreviewClient({ fetchImpl: async () => ({ ok: false,
    json: async () => ({ ok: false, error: 'private_upstream_diagnostic' }),
  }) });
  await assert.rejects(client.markets(), { message: 'No se pudo completar la consulta. Intenta nuevamente.' });
});

test('rate limited preview reads preserve the server retry delay and a safe message', async () => {
  for (const [retryAfter, retryAfterMs] of [['12', 12_000], [null, 30_000], ['invalid', 30_000]]) {
    const headers = new Headers(retryAfter == null ? {} : { 'Retry-After': retryAfter });
    const client = createWormPreviewClient({ fetchImpl: async () => new Response(
      JSON.stringify({ ok: false, error: 'worm_rate_limited' }), { status: 429, headers },
    ) });
    for (const request of [client.markets(), client.market(marketId), client.history(marketId)]) {
      await assert.rejects(request, {
        code: 'worm_rate_limited', retryAfterMs, message: /Las actualizaciones de Worm están en pausa/,
      });
    }
  }
});

test('batched card books retain stale observation timestamps and a shared retry delay', async () => {
  const secondId = '22222222222222222222222222222222';
  const observedAt = '2026-12-04T20:01:00Z';
  const books = [{ marketId, observedAt, stale: true, outcomes: { yes: { observedAt, bestAsk: '0.40' } } },
    { marketId: secondId, observedAt: '2026-12-04T20:01:30Z' }];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    assert.deepEqual(Object.fromEntries(new URL(target, 'https://pronos.example').searchParams), {
      view: 'card_books', marketIds: `${secondId},${marketId}`,
    });
    assert.equal(options.cache, 'default');
    return response({ books, retryAfterMs: 17_000 });
  } });
  assert.deepEqual(await client.cardBooks({ marketIds: [marketId, secondId] }), { books, retryAfterMs: 17_000 });
  await assert.rejects(client.cardBooks({ marketIds: [marketId, marketId] }), /Selecciona mercados/);
  const unrelated = createWormPreviewClient({ fetchImpl: async () => response({ books }) });
  await assert.rejects(unrelated.cardBooks({ marketIds: [secondId] }), /no corresponden/);
});

test('optional cached card volumes preserve zero without invalidating quotes', async () => {
  const observedAt = '2026-12-04T20:01:00Z';
  const books = [{ marketId, observedAt, bestAsk: '0.40' }];
  const valid = { id: marketId, totalVolume: 0, observedAt, stale: true };
  let volumes = [valid];
  const client = createWormPreviewClient({ fetchImpl: async () => response({ books, volumes }) });
  assert.deepEqual(await client.cardBooks({ marketIds: [marketId] }), { books, retryAfterMs: null, volumes });
  for (const invalid of [-1, null, '0', Infinity]) {
    volumes = [{ ...valid, totalVolume: invalid }];
    const quotes = await client.cardBooks({ marketIds: [marketId] });
    assert.deepEqual(quotes.books, books);
    assert.equal(quotes.volumes, undefined);
  }
});

test('request cancellation reaches the outstanding fetch', async () => {
  const controller = new AbortController();
  const client = createWormPreviewClient({ fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }) });
  const pending = client.markets({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('expiry never treats missing or invalid timestamps as a valid quote', () => {
  const now = Date.parse('2026-11-25T12:00:00Z');
  assert.equal(wormQuoteExpired(null, now), true);
  assert.equal(wormQuoteExpired('unknown', now), true);
  assert.equal(wormQuoteExpired('2026-11-25T12:00:00Z', now), true);
  assert.equal(wormQuoteExpired('2026-11-25T12:00:01Z', now), false);
});


test('odds history rejects out-of-range values and uses a public cacheable request', async () => {
  const series = [{ key: 'yes', data: [{ t: 1700000000, p: 32 }] }, { key: 'no', data: [{ t: 1700000000, p: 68 }] }];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    assert.match(target, /view=history/);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'default');
    return response({ marketId, series });
  } });
  assert.deepEqual(await client.history(marketId), series);
  series[0].data[0].p = 102;
  await assert.rejects(client.history(marketId), /historial recibido/);
});

test('localized markets preserve same-origin preview authentication and validated sports filters', async () => {
  const calls = [];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const query = new URL(target, 'https://pronos.example').searchParams;
    calls.push(query);
    assert.equal(options.credentials, 'same-origin');
    return response(query.get('view') === 'markets' ? { markets: [market] } : market);
  } });
  await client.markets({ category: 'sports', sport: 'soccer', league: 'uefa.champions', sort: 'ending_soon', lang: 'es' });
  assert.equal(calls[0].get('sport'), 'soccer');
  assert.equal(calls[0].get('league'), 'uefa.champions');
  assert.equal(calls[0].get('sort'), 'ending_soon');
  assert.equal(calls[0].get('lang'), 'es');
  await client.market(marketId, { lang: 'es' });
  assert.equal(calls[1].get('lang'), 'es');
  await assert.rejects(client.markets({ category: 'weather', sport: 'soccer' }), /filtros/);
});


test('native market detail requests the chosen history period and bounded outcome depth', async () => {
  const calls = [];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const query = new URL(target, 'https://pronos.example').searchParams;
    calls.push(query);
    if (query.get('view') === 'history') {
      return response({ marketId, range: '7d', series: [{ key: 'yes', data: [] }, { key: 'no', data: [] }] });
    }
    assert.equal(options.cache, 'no-store');
    return response({ marketId, outcome: 'no', depthLimit: 5, bids: [], asks: [] });
  } });
  await client.history(marketId, { range: '7d' });
  await client.book({ marketId, outcome: 'no' }, { depth: 5 });
  assert.equal(calls[0].get('range'), '7d');
  assert.equal(calls[1].get('outcome'), 'no');
  assert.equal(calls[1].get('depth'), '5');
  await assert.rejects(client.history(marketId, { range: 'all' }), /periodo válido/);
  await assert.rejects(client.book({ marketId, outcome: 'no' }, { depth: 101 }), /profundidad válida/);
  assert.equal(calls.length, 2);
});

test('native short charts validate and preserve their five-minute window bounds', async () => {
  for (const [range, seconds] of [['1h', 3600], ['6h', 21600]]) {
    const startTime = 1700000000;
    const data = { marketId, range, interval: '5m', startTime, endTime: startTime + seconds,
      series: [{ key: 'yes', data: [] }, { key: 'no', data: [] }] };
    const client = createWormPreviewClient({ fetchImpl: async url => {
      assert.equal(new URL(url, 'http://localhost').searchParams.get('range'), range);
      return response(data);
    } });
    assert.deepEqual(await client.history(marketId, { range, includeWindow: true }), data);
    data.interval = '30m';
    await assert.rejects(client.history(marketId, { range, includeWindow: true }), /periodo recibido/);
  }
});

test('the stream and snapshot client verifies market IDs and bypasses cache for the on-air selection', async () => {
  const snapshot = { marketId, source: 'worm', readOnly: true, quoteOutcome: 'yes',
    observedAt: '2026-12-03T17:00:00Z', price: {}, liquidity: {}, movement: {}, sparkline: [] };
  const onAir = { marketId };
  const feed = { source: 'worm', readOnly: true, onAir, markets: [{ marketId, label: 'Piloto', snapshot }], errors: [] };
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const query = new URL(target, 'https://pronos.test').searchParams;
    if (query.get('only') === 'onair') {
      assert.equal(options.cache, 'no-store');
      return response({ onAir });
    }
    assert.equal(options.cache, 'default');
    return response(query.get('view') === 'snapshot' ? snapshot : feed);
  } });
  assert.deepEqual(await client.stream({ only: 'onair' }), { onAir });
  assert.deepEqual(await client.snapshot(marketId), snapshot);
  assert.deepEqual(await client.stream(), feed);
  snapshot.marketId = 'A'.repeat(43);
  await assert.rejects(client.stream(), /lista de mercados/);
  await assert.rejects(client.snapshot(marketId), /resumen de liquidez/);
});

test('sports event uses the provider event ID and refuses unrelated contracts', async () => {
  const eventId = '79xjtUL7Z9b5kq6KNhjJykFsrRvbhqZZdFc4DZEjY2XL';
  const match = { ...market, category: 'sports', state: 'open', eventId };
  const requests = [];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    requests.push({ query: Object.fromEntries(new URL(target, 'https://pronos.test').searchParams), options });
    return response({ eventId, markets: [match] });
  } });
  assert.deepEqual(await client.sportsEvent(eventId, { lang: 'es' }), [match]);
  assert.deepEqual(requests[0].query, { view: 'sports_event', eventId, lang: 'es' });
  assert.equal(requests[0].options.cache, 'default');
  match.eventId = marketId;
  await assert.rejects(client.sportsEvent(eventId), /no corresponden al evento seleccionado/);
});

test('soccer catalog pages by provider event and preserves sport and league filters', async () => {
  const eventId = '79xjtUL7Z9b5kq6KNhjJykFsrRvbhqZZdFc4DZEjY2XL';
  const match = { ...market, category: 'sports', state: 'open', sport: 'soccer', league: 'eng.1', eventId };
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    assert.deepEqual(Object.fromEntries(new URL(target, 'https://pronos.test').searchParams), {
      view: 'sports_events', sport: 'soccer', league: 'eng.1', limit: '48', sort: 'total_volume', cursor: 'next-page',
      resolutionAfter: '1799999700', lang: 'es',
    });
    assert.equal(options.cache, 'default');
    return response({ markets: [match], nextCursor: null, hasMore: false });
  } });
  const input = { sport: 'soccer', league: 'eng.1', sort: 'total_volume', cursor: 'next-page', resolutionAfter: 1_799_999_700, lang: 'es' };
  assert.deepEqual((await client.sportsEvents(input)).markets, [match]);
  match.league = 'eng.2';
  await assert.rejects(client.sportsEvents(input), /lista de eventos deportivos/);
});

test('generic event preserves the supplied binary children and verifies their parent', async () => {
  const eventId = 'H28srg4cYc7ThG6Zmq8mUf5NzUNtQJUnTeQJhDhR4NvR';
  const event = { eventId, title: 'Treasury Yield', category: 'finance', source: 'worm', readOnly: true,
    markets: [{ ...market, eventId, state: 'closed' }, { ...market, id: 'B'.repeat(43), eventId, state: 'open' }] };
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    const query = Object.fromEntries(new URL(target, 'https://pronos.test').searchParams);
    assert.deepEqual(query, { view: 'event', eventId, lang: 'es' });
    assert.equal(options.cache, 'default');
    return response(event);
  } });
  assert.deepEqual(await client.event(eventId, { lang: 'es' }), event);
  event.markets[0].eventId = marketId;
  await assert.rejects(client.event(eventId, { lang: 'es' }), /no corresponden al evento seleccionado/);
});

test('sports catalog passes the provider league slug through unchanged', async () => {
  const payload = { source: 'worm', readOnly: true, sports: [
    { slug: 'soccer', name: 'Soccer', leagues: [{ slug: 'esp.copa_del_rey', name: 'Copa del Rey' }] },
  ] };
  const client = createWormPreviewClient({ fetchImpl: async (url, options) => {
    assert.equal(url, '/api/worm-preview?view=sports_catalog');
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'default');
    return response(payload);
  } });
  assert.deepEqual(await client.sportsCatalog(), payload);
});

test('soccer card accepts a verified three-way card and rejects a different fixture', async () => {
  const payload = { eventId: marketId, source: 'worm', readOnly: true, priceSource: 'last_trade', outcomes:
    ['home', 'draw', 'away'].map((role, index) => ({
      role, title: role, marketId: marketId.slice(0, -1) + (index + 1), yesPrice: index ? 0.4 : 0, noPrice: index ? 0.6 : 1,
    })),
  };
  const client = createWormPreviewClient({ fetchImpl: async (url, options) => {
    assert.equal(url, `/api/worm-preview?view=soccer_card&eventId=${marketId}`);
    assert.equal(options.method, 'GET');
    return response(payload);
  } });
  assert.deepEqual(await client.soccerCard(marketId), payload);
  payload.eventId = 'A'.repeat(43);
  await assert.rejects(client.soccerCard(marketId), /no corresponden/);
});

test('event volume reads are event-scoped, paginate, and keep missing totals distinct from zero', async () => {
  const eventId = 'A'.repeat(43);
  const rows = [{ id: marketId, totalVolume: 0 }, { id: 'B'.repeat(43), totalVolume: null }];
  const page = { eventId, source: 'worm', readOnly: true, markets: rows, nextOffset: 32, retryAfterMs: 1200 };
  const calls = [];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    calls.push(target);
    assert.equal(options.method, 'GET');
    return response(page);
  } });
  assert.deepEqual(await client.eventVolumes(eventId), { markets: rows, nextOffset: 32, retryAfterMs: 1200 });
  assert.equal(calls[0], `/api/worm-preview?view=event_volumes&eventId=${eventId}`);
  page.nextOffset = null;
  assert.equal((await client.eventVolumes(eventId, { offset: 32 })).nextOffset, null);
  assert.equal(calls[1], `/api/worm-preview?view=event_volumes&eventId=${eventId}&offset=32`);
  page.eventId = 'C'.repeat(43);
  await assert.rejects(client.eventVolumes(eventId), /no corresponde/);
});

test('market volume validates the selected ID and keeps a reported stale zero distinct from missing', async () => {
  const missing = { id: marketId, totalVolume: null, observedAt: null, stale: false };
  const zero = { id: marketId, totalVolume: 0, observedAt: new Date(0).toISOString(), stale: true };
  const payload = { source: 'worm', readOnly: true, volume: missing };
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    assert.equal(target, '/api/worm-preview?view=market_volume&marketId=' + marketId);
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    return response(payload);
  } });
  assert.deepEqual(await client.marketVolume(marketId), payload);
  payload.volume = zero;
  assert.deepEqual(await client.marketVolume(marketId), payload);
  for (const volume of [{ ...zero, id: 'B'.repeat(43) }, { ...zero, observedAt: null }, { ...missing, stale: true }]) {
    payload.volume = volume;
    await assert.rejects(client.marketVolume(marketId), /no corresponde/);
  }
});

test('cached market volume accepts only known requested rows and rejects duplicate or malformed IDs', async () => {
  const secondId = 'B'.repeat(43);
  const zero = { id: marketId, totalVolume: 0, observedAt: new Date(0).toISOString(), stale: false };
  const payload = { source: 'worm', readOnly: true, markets: [zero] };
  const requests = [];
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    requests.push(new URL(target, 'https://pronos.example').searchParams);
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    return response(payload);
  } });
  assert.deepEqual(await client.cachedMarketVolumes([secondId, marketId]), payload);
  assert.deepEqual(Object.fromEntries(requests[0]), { view: 'cached_volumes', marketIds: [marketId, secondId].join(',') });
  for (const ids of [[], [marketId, marketId], [marketId, 'bad']]) {
    await assert.rejects(client.cachedMarketVolumes(ids), /Selecciona mercados/);
  }
  assert.equal(requests.length, 1);
  for (const markets of [[zero, zero], [{ ...zero, id: 'C'.repeat(43) }], [{ ...zero, totalVolume: null }]]) {
    payload.markets = markets;
    await assert.rejects(client.cachedMarketVolumes([marketId, secondId]), /no corresponde/);
  }
  payload.markets = [];
  assert.deepEqual(await client.cachedMarketVolumes([marketId, secondId]), payload);
});

test('ranked event uses the selected parent and accepts a verified empty list', async () => {
  const eventId = 'A'.repeat(43);
  const child = { ...market, eventId, state: 'open' };
  const result = { eventId, source: 'worm', readOnly: true, markets: [child] };
  const client = createWormPreviewClient({ fetchImpl: async (target, options) => {
    assert.equal(target, `/api/worm-preview?view=ranked_event&eventId=${eventId}&lang=es`);
    assert.equal(options.cache, 'default');
    return response(result);
  } });
  assert.deepEqual(await client.rankedEvent(eventId, { lang: 'es' }), [child]);
  result.markets = [];
  assert.deepEqual(await client.rankedEvent(eventId, { lang: 'es' }), []);
  result.markets = [{ ...child, state: 'resolved' }];
  await assert.rejects(client.rankedEvent(eventId, { lang: 'es' }), /no corresponden/);
  result.markets = [{ ...child, eventId: 'B'.repeat(43) }];
  await assert.rejects(client.rankedEvent(eventId, { lang: 'es' }), /no corresponden/);
});

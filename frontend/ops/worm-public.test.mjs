import test from 'node:test';
import assert from 'node:assert/strict';
import { getWormBook, getWormEvent, getWormHistory, getWormMarket, getWormMarkets, getWormResolvedMarkets, getWormSoccerCard,
  getWormSportsEvents, getWormTradeEstimate, getWormWeatherEvents } from '../api/_lib/worm-public.js';

const ID = '11111111111111111111111111111111';
const OTHER = '22222222222222222222222222222222';
const FIXTURE = '4yop6Vvk1qfBkEnvUcNFUcewZkdcxmqKFDNA9Mg4gVcd';
const TOTTENHAM = 'GZBWJUEzFhhh7QYgFfeNArbuEVnLE4WmT75stqWSra1j';
const DRAW = 'bTPHXQQ1Qu1NdcKhvVhYASUR8xA3Cx5wFuUmAoa8iNC';
const ARSENAL = '4unikJVGrXhgHUCVNjd7CCc3uXNWcPZzKYW99bYtPABk';
const EPL_LOGO = 'https://cdn.worm.wtf/events/logos/sports/epl.png';
const DRAW_LOGO = 'https://cdn.worm.wtf/draw.png';
const CATALOG_NOW = 1_799_999_700_000;
const market = (extra = {}) => ({ condition_id: ID, title: 'Example outcome', description: 'Original source description',
  state: 'open', category: 'sports', event: { title: 'Example fixture' }, logo: null, last_trade_price: '0.5',
  outcomes: [{ is_yes: true, text: 'Home wins' }, { is_yes: false, text: 'Home does not win' }],
  rules: ['Official score including overtime', 'Canceled events follow upstream rules'], resolution_date: 1_800_000_000,
  maker_fee: '0.02', taker_fee: '0.04', margin_enabled: true,
  config: { kind: 'polymarket', opening_fee: '0.01', closing_fee: '0.01', annual_fee_rate: '0', ignored: 'not public' },
  venues: [{ venue: 'polymarket', market_key: '0xabc', fees: { opening: '0.01', closing: '0.01', annual: '0' },
    margin_enabled: true, max_leverage: '5', settlement: { state: 'open', outcome: null, price: null },
    settlement_rules: ['Original venue rules'] }], ...extra });
const book = (extra = {}) => ({ market: ID, is_yes: true,
  bid: [{ price: '0.49', total_amount: '100' }, { price: '0.48', total_amount: '50' }],
  ask: [{ price: '0.51', total_amount: '100' }, { price: '0.52', total_amount: '50' }], ...extra });
const estimate = (extra = {}) => ({ average_price: '0.51', total_shares: '19.60', total_cost: '9.996',
  best_ask: '0.51', worst_fill_price: '0.51', is_fully_filled: true, fee_amount: '0.1', user_funds_needed: '10',
  liquidation_price: null, ...extra });

function fake({ detail = market(), depth = book(), preview = estimate(), listing = [market()], error = null,
  search, event, meta = { next_cursor: 'next-page' } } = {}) {
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    let data;
    if (url.pathname === '/markets/') data = listing;
    else if (url.pathname === '/search/') data = search ?? listing.map(summary => ({ result_type: 'market', summary }));
    else if (url.pathname === `/markets/${ID}/`) data = detail;
    else if (url.pathname === `/events/${FIXTURE}/`) data = event;
    else if (url.pathname === `/markets/${ID}/book/`) data = depth;
    else if (url.pathname === '/margin/positions/estimate/') data = typeof preview === 'function' ? preview(url) : preview;
    else assert.fail(`Unexpected public endpoint ${url.pathname}`);
    assert.equal(url.origin, 'https://api.worm.wtf');
    assert.ok(!options.method || options.method === 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    assert.equal(options.headers, undefined);
    return new Response(JSON.stringify({ data, meta, error }));
  };
  return { fetchImpl, calls, now: () => CATALOG_NOW };
}

function soccerFixture() {
  const title = 'Tottenham Hotspur FC vs. Arsenal FC';
  const outcomes = [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }];
  const child = (condition_id, title, last_trade_price, extra = {}) => market({ condition_id, title, last_trade_price,
    config: null, logo: EPL_LOGO, event: { condition_id: FIXTURE }, outcomes, ...extra });
  return { condition_id: FIXTURE, title, category: 'sports', logo: EPL_LOGO, markets: [
    child(TOTTENHAM, 'Tottenham Hotspur FC', '0.225'),
    child(ID, 'O/U 2.5', '0.6', { outcomes: [{ is_yes: true, text: 'Over' }, { is_yes: false, text: 'Under' }] }),
    child(DRAW, 'Draw', '0.271525', { logo: DRAW_LOGO }),
    child(ARSENAL, 'Arsenal FC', '0.496645'),
    child(OTHER, 'Arsenal FC', '0.4', {
      venues: [{ venue: 'polymarket', settlement_rules: ['If Arsenal FC wins within the first 45 minutes...'] }],
    }),
  ] };
}

test('soccer cards read a single exact event and expose its match outcomes with independent last-trade references', async () => {
  const upstream = fake({ event: soccerFixture() });
  const card = await getWormSoccerCard({ eventId: FIXTURE, fetchImpl: upstream.fetchImpl, now: () => 1_800_000_000_000 });
  assert.equal(card.eventId, FIXTURE);
  assert.equal(card.priceSource, 'last_trade');
  assert.equal(card.observedAt, new Date(1_800_000_000_000).toISOString());
  assert.equal(card.league, null);
  assert.equal(upstream.calls.length, 1);
  assert.deepEqual(card.outcomes.map(({ role, marketId, yesPrice, noPrice, logo }) => [role, marketId, yesPrice, noPrice, logo]), [
    ['home', TOTTENHAM, 0.225, 0.775, null],
    ['draw', DRAW, 0.271525, 0.728475, DRAW_LOGO],
    ['away', ARSENAL, 0.496645, 0.503355, null],
  ]);
  const detail = await getWormEvent({ eventId: FIXTURE, fetchImpl: upstream.fetchImpl });
  assert.deepEqual(detail.matchOutcomes, card.outcomes);
  assert.equal(detail.markets.length, 5);
});

test('soccer cards preserve missing prices and reject incomplete or ambiguous match outcome groups', async () => {
  const event = soccerFixture();
  event.title = 'Tottenham Hotspur FC v Arsenal FC';
  event.markets[2].title = 'Tie';
  event.markets[2].last_trade_price = null;
  event.markets[3].last_trade_price = '1.000';
  const upstream = fake({ event });
  const card = await getWormSoccerCard({ eventId: FIXTURE, fetchImpl: upstream.fetchImpl });
  assert.deepEqual(card.outcomes.map(({ title, yesPrice, noPrice }) => [title, yesPrice, noPrice]), [
    ['Tottenham Hotspur FC', 0.225, 0.775], ['Tie', null, null], ['Arsenal FC', 1, 0],
  ]);
  for (const bad of [
    { ...event, sport: 'hockey' },
    { ...event, logo: 'https://cdn.worm.wtf/events/logos/sports/mlb.png' },
    { ...event, logo: null },
    { ...event, markets: event.markets.slice(0, 3) },
    { ...event, markets: event.markets.filter(row => row.condition_id !== ARSENAL) },
    { ...event, markets: [event.markets[0], { ...event.markets[0], condition_id: ID }, ...event.markets.slice(2)] },
  ]) {
    const sample = fake({ event: bad });
    assert.deepEqual((await getWormSoccerCard({ eventId: FIXTURE, fetchImpl: sample.fetchImpl })).outcomes, []);
  }
  const knownSport = fake({ event: { ...event, logo: null, sport: { slug: 'soccer' } } });
  assert.equal((await getWormSoccerCard({ eventId: FIXTURE, fetchImpl: knownSport.fetchImpl })).outcomes.length, 3);
});

test('bounded catalog requests only open market summaries', async () => {
  const { fetchImpl, calls, now } = fake();
  const result = await getWormMarkets({ fetchImpl, now, limit: 5 });
  assert.equal(result.markets[0].id, ID);
  assert.equal(result.nextCursor, 'next-page');
  assert.equal(calls[0].url.searchParams.get('state'), 'open');
  assert.equal(calls[0].url.searchParams.get('limit'), '5');
  assert.equal(calls[0].url.searchParams.get('resolution_time_gt'), '1799999700');
  assert.equal(calls[0].url.searchParams.has('sort'), false);
  assert.equal(result.pageSize, 5);
  assert.equal(result.hasMore, true);
  assert.equal(result.readOnly, true);
  await assert.rejects(getWormMarkets({ fetchImpl, limit: 101 }), { code: 'invalid_query' });
});

test('resolved catalog uses exact provider state and retains unsettled outcome evidence', async () => {
  const settlement = { state: 'settled', outcome: null, price: null };
  const cursor = 'archive+/=?';
  const upstream = fake({ listing: [
    market({ state: 'resolved', resolution_date: CATALOG_NOW / 1000 + 500,
      venues: [{ venue: 'polymarket', market_key: '0xabc', settlement }] }),
    market({ condition_id: OTHER, state: 'canceled' }),
    market({ condition_id: TOTTENHAM, state: 'open', resolution_date: CATALOG_NOW / 1000 - 500 }),
  ] });
  const result = await getWormResolvedMarkets({ ...upstream, category: 'sports', sport: 'soccer',
    league: 'mex.1', q: 'Example outcome', cursor, limit: 3, sort: 'created' });
  assert.equal(upstream.calls.length, 1);
  assert.deepEqual(Object.fromEntries(upstream.calls[0].url.searchParams), {
    state: 'resolved', mode: 'keyword', result_type: 'market', limit: '3', cursor,
    category: 'sports', q: 'Example outcome', sort: 'created', sport: 'soccer', league: 'mex.1',
  });
  assert.deepEqual(result.markets.map(row => row.id), [ID]);
  assert.equal(result.markets[0].state, 'resolved');
  assert.equal(result.markets[0].league, 'mex.1');
  assert.deepEqual(result.markets[0].venues[0].settlement, settlement);
  assert.equal(result.readOnly, true);
  assert.equal(result.nextCursor, 'next-page');
  assert.equal(result.hasMore, true);
});

test('resolved LATAM soccer uses league coverage and omits active-market cutoffs', async () => {
  const upstream = fake({ listing: [market({ state: 'resolved', resolution_date: 1_750_000_000 })] });
  const result = await getWormResolvedMarkets({ ...upstream, category: 'sports', sport: 'soccer',
    geo: 'latam', sort: 'ending_soon' });
  const parameters = upstream.calls[0].url.searchParams;
  assert.equal(parameters.get('state'), 'resolved');
  assert.equal(parameters.get('tag'), null);
  assert.equal(parameters.get('sort'), null);
  assert.equal(parameters.get('resolution_time_gt'), null);
  const leagues = parameters.get('league').split(',');
  assert.ok(leagues.includes('arg.1') && leagues.includes('col.1') && !leagues.includes('mex.1'));
  assert.deepEqual(result.markets.map(row => [row.id, row.catalogGeo, row.sport]), [[ID, 'latam', 'soccer']]);
});

test('catalog passes opaque cursors unchanged, supports weather and hundred-row pages, and stops only at null cursor', async () => {
  const token = 'opaque.Token+/=?&';
  const { fetchImpl, calls, now } = fake({ listing: [], meta: { next_cursor: null } });
  const result = await getWormMarkets({ fetchImpl, now, limit: 100, cursor: token, category: 'weather' });
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { state: 'open', limit: '100', cursor: token,
    category: 'weather', mode: 'keyword', result_type: 'market', resolution_time_gt: '1799999700' });
  assert.equal(result.nextCursor, null);
  assert.equal(result.hasMore, false);
  assert.deepEqual(result.filters, { category: 'weather', q: null });
  assert.deepEqual(result.markets, []);
  const short = fake({ listing: [], meta: { next_cursor: 'more-results' } });
  assert.equal((await getWormMarkets(short)).hasMore, true);
  const home = fake();
  await getWormMarkets({ ...home, sort: 'trending' });
  assert.equal(home.calls[0].url.searchParams.get('sort'), 'trending');
});

test('search runs on the provider across open market results rather than filtering a cached first page', async () => {
  const { fetchImpl, calls, now } = fake({ listing: [market({ title: 'Mexico City temperature' })] });
  const result = await getWormMarkets({ fetchImpl, now, q: '  Mexico  City ', category: 'weather', cursor: 'search-cursor' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, '/search/');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    state: 'open', limit: '20', cursor: 'search-cursor', category: 'weather', q: 'Mexico City', mode: 'keyword',
    result_type: 'market', resolution_time_gt: '1799999700',
  });
  assert.equal(result.markets[0].title, 'Mexico City temperature');
  assert.deepEqual(result.filters, { category: 'weather', q: 'Mexico City' });
});

test('topic browsing uses server-side event tags, forwards the next cursor and caps child samples', async () => {
  const series = { condition_id: FIXTURE, title: 'Bitcoin Up or Down 5m', category: 'crypto', created: 1_799_000_000,
    markets: [market(), market({ condition_id: DRAW, state: 'resolved' }),
      market({ condition_id: OTHER }), market({ condition_id: TOTTENHAM })].map(row => ({ ...row, category: 'crypto' })),
    live: { kind: 'crypto_series', market_spec: { schedule: { expires_at: 1_800_000_000 }, condition: { period: 'm5' } } } };
  const { fetchImpl, calls, now } = fake({ search: [{ result_type: 'event', summary: series }] });
  const input = { fetchImpl, now, limit: 1, category: 'crypto', tag: 'bitcoin', q: 'Bitcoin', sort: 'ending_soon', resolutionAfter: 1_799_999_700 };
  const first = await getWormMarkets(input);
  await getWormMarkets({ ...input, cursor: first.nextCursor });
  assert.ok(calls.every(call => call.url.pathname === '/search/'));
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    state: 'open', limit: '1', category: 'crypto', tag: 'bitcoin', q: 'Bitcoin', mode: 'keyword',
    result_type: 'event', sort: 'ending_soon', resolution_time_gt: '1799999700',
  });
  assert.deepEqual(Object.fromEntries(calls[1].url.searchParams), { ...Object.fromEntries(calls[0].url.searchParams), cursor: 'next-page' });
  assert.deepEqual(first.markets.map(row => [row.id, row.category, row.eventId, row.crypto5min]),
    [[ID, 'crypto', FIXTURE, true], [OTHER, 'crypto', FIXTURE, true]]);
  assert.equal(first.markets[0].endAt, new Date(1_800_000_000_000).toISOString());
  assert.equal(first.filters.tag, 'bitcoin');
  await assert.rejects(getWormMarkets({ ...input, category: 'finance' }), { code: 'invalid_query' });
  assert.equal(calls.length, 2);
});

test('scoped sports and league reach catalog and search and fill missing sports metadata', async () => {
  const { fetchImpl, calls, now } = fake({ listing: [market(), market({ condition_id: OTHER, sport: 'basketball', league: 'nba' })] });
  const filters = { category: 'sports', sport: 'soccer', league: 'eng.1' };
  const list = await getWormMarkets({ fetchImpl, now, ...filters, limit: 5, cursor: 'prior-page', sort: 'ending_soon' });
  const search = await getWormMarkets({ fetchImpl, now, ...filters, q: 'Arsenal' });
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    state: 'open', limit: '5', cursor: 'prior-page', ...filters, sort: 'ending_soon', mode: 'keyword',
    result_type: 'market', resolution_time_gt: '1799999700',
  });
  assert.deepEqual(Object.fromEntries(calls[1].url.searchParams), {
    state: 'open', limit: '20', ...filters, q: 'Arsenal', mode: 'keyword', result_type: 'market', resolution_time_gt: '1799999700',
  });
  assert.deepEqual(list.filters, { ...filters, q: null });
  assert.equal(list.sort, 'ending_soon');
  assert.deepEqual(search.filters, { ...filters, q: 'Arsenal' });
  assert.deepEqual(list.markets.map(({ sport, league }) => [sport, league]), [['soccer', 'eng.1'], ['basketball', 'nba']]);
});

test('active browsing excludes passed and unverifiable resolution dates while direct historic market detail remains accessible', async () => {
  const expired = market({ resolution_date: CATALOG_NOW / 1000 });
  const upstream = fake({ detail: expired, listing: [expired,
    market({ condition_id: OTHER, resolution_date: null }),
    market({ condition_id: DRAW, resolution_date: '1800000000' }),
    market({ condition_id: ARSENAL, state: 'waiting_to_open' }),
    market({ condition_id: TOTTENHAM }),
  ] });
  const listing = await getWormMarkets({ ...upstream, category: 'sports', sport: 'baseball', sort: 'created', resolutionAfter: 1 });
  assert.deepEqual(listing.markets.map(row => row.id), [TOTTENHAM]);
  assert.equal(upstream.calls[0].url.searchParams.get('resolution_time_gt'), '1799999700');
  assert.equal(upstream.calls[0].url.searchParams.get('sort'), 'created');
  assert.equal((await getWormMarket({ marketId: ID, ...upstream })).resolutionTimestamp, expired.resolution_date);
});

test('sports events require a grouping ID and compare the exact date independently of kickoff', async () => {
  const parent = { condition_id: FIXTURE, title: 'Tottenham Hotspur FC vs. Arsenal FC',
    description: 'Tottenham Hotspur FC vs. Arsenal FC. Starts 2027-01-15 07:50 UTC.' };
  const upstream = fake({ listing: [market({ condition_id: TOTTENHAM, event: parent, resolution_date: CATALOG_NOW / 1000 }),
    market({ condition_id: ID, event: parent, resolution_date: null }),
    market({ condition_id: DRAW, event: parent }), market({ condition_id: ARSENAL, event: null }),
  ] });
  const result = await getWormSportsEvents({ ...upstream, sport: 'soccer', league: 'eng.1', sort: 'total_volume' });
  assert.equal(upstream.calls.length, 1);
  assert.deepEqual(Object.fromEntries(upstream.calls[0].url.searchParams), { state: 'open', category: 'sports', limit: '100',
    sort: 'total_volume', sport: 'soccer', league: 'eng.1', mode: 'keyword', result_type: 'market', resolution_time_gt: '1799999700' });
  assert.deepEqual(result.markets.map(row => [row.id, row.eventId, row.resolutionAt]), [
    [DRAW, FIXTURE, new Date(1_800_000_000_000).toISOString()],
  ]);
  assert.equal(result.markets[0].startAt, '2027-01-15T07:50:00.000Z');
  assert.equal(result.markets[0].endAt, undefined);
});

test('weather group samples preserve unknown dates and exclude explicit elapsed child dates', async () => {
  const event = { condition_id: FIXTURE, title: 'Highest temperature in Hong Kong?', category: 'weather',
    markets: [market({ category: 'weather', resolution_date: CATALOG_NOW / 1000 }),
      market({ condition_id: OTHER, category: 'weather', resolution_date: null })] };
  const upstream = fake({ search: [{ result_type: 'event', summary: event }] });
  const result = await getWormWeatherEvents(upstream);
  assert.equal(upstream.calls[0].url.searchParams.get('result_type'), 'event');
  assert.deepEqual(result.markets.map(row => [row.id, row.eventId, row.upcomingEvent, row.resolutionAt]), [
    [OTHER, FIXTURE, true, null],
  ]);
});

test('catalog metadata preserves parent identity, dates, the reported trade price and explicit geography', async () => {
  const { fetchImpl } = fake({ listing: [market({ created: 1_790_000_000, last_trade_price: '0.255000',
    event: { title: 'Mexico City temperatures', condition_id: 'event:opaque', logo: 'https://example.com/event.png' },
    sport: { slug: 'basketball' }, league: 'nba', category: 'future-category',
    geography: { city: 'Mexico City', country_code: 'MX', latitude: 19.4326, longitude: -99.1332 },
  })] });
  const result = (await getWormMarkets({ fetchImpl })).markets[0];
  assert.equal(result.eventId, 'event:opaque');
  assert.equal(result.eventTitle, 'Mexico City temperatures');
  assert.equal(result.createdAt, new Date(1_790_000_000_000).toISOString());
  assert.equal(result.createdTimestamp, 1_790_000_000);
  assert.equal(result.lastTradePrice, '0.255000');
  assert.equal(Object.hasOwn(result, 'probabilityYes'), false);
  assert.equal(Object.hasOwn(result, 'probabilityNo'), false);
  assert.equal(result.sport, 'basketball');
  assert.equal(result.league, 'nba');
  assert.equal(result.category, 'future-category');
  assert.deepEqual(result.geography, { city: 'Mexico City', countryCode: 'MX', region: null, country: null,
    latitude: 19.4326, longitude: -99.1332 });
  const without = fake({ listing: [market({ title: 'Mexico City temperature', last_trade_price: null })] });
  const absent = (await getWormMarkets(without)).markets[0];
  assert.equal(absent.geography, null);
  assert.equal(absent.createdAt, null);
});

test('malformed catalog filters fail before network calls and malformed pages cannot signal successful completion', async () => {
  const { fetchImpl, calls } = fake();
  for (const parameters of [{ limit: 0 }, { limit: 1.5 }, { limit: '20' }, { cursor: '' }, { cursor: 'line\nbreak' },
    { cursor: 'x'.repeat(2001) }, { category: 'not-a-category' }, { q: 'a' }, { q: 'x'.repeat(201) },
    { q: 'hello\u0000there' }, { sort: 'newest' }, { sport: 'soccer' }, { category: 'weather', sport: 'soccer' },
    { category: 'sports', league: 'eng.1' }, { category: 'sports', sport: 'soccer,basketball' },
    { category: 'sports', sport: 'soccer', league: '../sports' }, { category: 'sports', sport: 'x'.repeat(65) }]) {
    await assert.rejects(getWormMarkets({ fetchImpl, ...parameters }), { code: 'invalid_query' });
  }
  assert.equal(calls.length, 0);
  for (const fixture of [{ listing: [market(), market()] }, { meta: { next_cursor: '\n' } },
    { search: [{ result_type: 'event', summary: market() }] }]) {
    const sample = fake(fixture);
    await assert.rejects(getWormMarkets({ ...sample, ...(fixture.search ? { q: 'hello' } : {}) }), { code: 'worm_invalid_data' });
  }
  const closed = fake({ listing: [market({ state: 'resolved' })] });
  assert.deepEqual((await getWormMarkets(closed)).markets, []);
});

test('market keeps provider, complete rules, resolution date and per-venue rules', async () => {
  const { fetchImpl } = fake();
  const result = await getWormMarket({ marketId: ID, fetchImpl });
  assert.equal(result.provider, 'polymarket');
  assert.equal(result.providerRole, 'default_backend');
  assert.deepEqual(result.rules, market().rules);
  assert.equal(result.resolutionTimestamp, 1_800_000_000);
  assert.equal(result.resolutionAt, new Date(1_800_000_000_000).toISOString());
  assert.deepEqual(result.venues[0].rules, ['Original venue rules']);
  assert.equal(result.config.ignored, undefined);
  assert.equal(result.raw, undefined);
  assert.equal(result.fees.takerRate, null);
  assert.equal(result.fees.opening, '0.01');
});

test('native spot rates prefer config over deprecated fields', async () => {
  const { fetchImpl } = fake({ detail: market({ config: { kind: 'orderbook', maker_fee_rate: '0.001', taker_fee_rate: '0.002' } }) });
  const result = await getWormMarket({ marketId: ID, fetchImpl });
  assert.equal(result.fees.makerRate, '0.001');
  assert.equal(result.fees.takerRate, '0.002');
});

test('invalid fee rates fail closed instead of becoming a misleading zero', async () => {
  for (const rate of ['Infinity', '-0.01', '1.0001', 'unknown']) {
    const { fetchImpl } = fake({ detail: market({ config: { kind: 'polymarket', opening_fee: rate } }) });
    await assert.rejects(getWormMarket({ marketId: ID, fetchImpl }), { code: 'worm_invalid_data' });
  }
});

test('unexpected market identity fails closed', async () => {
  const { fetchImpl } = fake({ detail: market({ condition_id: OTHER }) });
  await assert.rejects(getWormMarket({ marketId: ID, fetchImpl }), { code: 'worm_invalid_data' });
});

test('input validation rejects URL injection before requests', async () => {
  const { fetchImpl, calls } = fake();
  await assert.rejects(getWormMarket({ marketId: `${ID}/../orders`, fetchImpl }), { code: 'invalid_query' });
  await assert.rejects(getWormBook({ marketId: ID, outcome: 'maybe', fetchImpl }), { code: 'invalid_query' });
  assert.equal(calls.length, 0);
});

test('NO uses server-selected NO snapshot instead of relabeling YES', async () => {
  const { fetchImpl, calls } = fake({ depth: book({ is_yes: false }) });
  const result = await getWormBook({ marketId: ID, outcome: 'no', fetchImpl });
  assert.equal(calls[0].url.searchParams.get('is_yes'), 'false');
  assert.equal(result.outcome, 'no');
  assert.equal(result.upstreamTimestamp, null);
  assert.equal(result.freshness, 'receipt_time_only');
  assert.equal(result.expiresAt, null);
});

test('requested book depth bounds provider levels and preserves top sizes', async () => {
  const { fetchImpl, calls } = fake({ depth: book({ bid: book().bid.slice(0, 1), ask: [] }) });
  const result = await getWormBook({ marketId: ID, depth: 1, fetchImpl });
  assert.equal(calls[0].url.searchParams.get('depth'), '1');
  assert.equal(result.depthLimit, 1);
  assert.equal(result.bestBid, '0.49');
  assert.equal(result.bestAsk, null);
  assert.deepEqual(result.bids[0], { price: '0.49', shares: '100' });
  await assert.rejects(getWormBook({ marketId: ID, depth: 1, fetchImpl: fake().fetchImpl }),
    { code: 'worm_invalid_data' });
});

test('history uses one bounded public request and verifies the returned outcome', async () => {
  const endTime = 1_800_000_000;
  const now = () => endTime * 1000;
  const timestamp = endTime - 3600;
  const candle = { timestamp, is_yes: true, open: '0.24', high: '0.25', low: '0.2', close: '0.22', volume: '0' };
  for (const [range, seconds, interval] of [
    ['1h', 3600, '5m'], ['6h', 21600, '5m'], ['24h', 86400, '30m'], ['7d', 604800, '30m'], ['30d', 2592000, '30m'],
  ]) {
    const urls = [];
    const fetchImpl = async target => {
      urls.push(new URL(target));
      return Response.json({ data: [candle], meta: { is_yes: true }, error: null });
    };
    const result = await getWormHistory({ marketId: ID, range, now, fetchImpl });
    assert.equal(urls.length, 1);
    assert.equal(urls[0].pathname, `/markets/${ID}/candles/`);
    assert.deepEqual(Object.fromEntries(urls[0].searchParams), {
      start_time: String(endTime - seconds), end_time: String(endTime), interval, is_yes: 'true',
    });
    assert.equal(result.range, range);
    assert.equal(result.interval, interval);
    assert.deepEqual(result.series, [
      { key: 'yes', derived: false, data: [{ t: timestamp, p: 22 }] },
      { key: 'no', derived: true, data: [{ t: timestamp, p: 78 }] },
    ]);
  }
  await assert.rejects(getWormHistory({ marketId: ID, now,
    fetchImpl: async () => Response.json({ data: [candle], meta: { is_yes: false }, error: null }),
  }), { code: 'worm_candles_unavailable' });
});

test('outcome mismatch, crossed books and malformed levels are rejected', async () => {
  for (const depth of [book({ is_yes: false }), book({ bid: [{ price: '0.6', total_amount: '1' }] }),
    book({ ask: [{ price: 'NaN', total_amount: '1' }] }), book({ ask: [{ price: '0.51', total_amount: '-1' }] })]) {
    const { fetchImpl } = fake({ depth });
    await assert.rejects(getWormBook({ marketId: ID, fetchImpl }), { code: 'worm_invalid_data' });
  }
});

test('book sorting preserves quantities and does not invent missing liquidity', async () => {
  const { fetchImpl } = fake({ depth: book({ bid: [], ask: book().ask.toReversed() }) });
  const result = await getWormBook({ marketId: ID, fetchImpl });
  assert.equal(result.bestBid, null);
  assert.equal(result.bestAsk, '0.51');
  assert.deepEqual(result.asks[0], { price: '0.51', shares: '100' });
});

test('external buy requests public estimate at exactly 1x and preserves fee fields independently', async () => {
  const { fetchImpl, calls } = fake();
  const result = await getWormTradeEstimate({ marketId: ID, usdcAmount: '10', fetchImpl });
  const request = calls.find(call => call.url.pathname === '/margin/positions/estimate/');
  assert.equal(request.url.searchParams.get('leverage'), '1');
  assert.equal(request.url.searchParams.get('funds'), '10');
  assert.equal(request.url.searchParams.get('venue'), 'polymarket');
  assert.equal(calls.some(call => call.url.pathname.endsWith('/book/')), false);
  assert.equal(result.leverage, 1);
  assert.equal(result.executable, false);
  assert.equal(result.kind, 'provider_estimate');
  assert.equal(result.executionVenue, null);
  assert.equal(result.status, 'estimated');
  assert.equal(result.shares, '19.60');
  assert.equal(result.estimatedGrossUSDC, '9.996');
  assert.equal(result.fees.providerFeeAmount, '0.1');
  assert.equal(result.fees.providerFundsNeeded, '10');
  assert.match(result.warnings.join(' '), /all-in accounting is unverified/);
});

test('external partial buy estimate remains partial', async () => {
  const { fetchImpl } = fake({ preview: estimate({ is_fully_filled: false }) });
  const result = await getWormTradeEstimate({ marketId: ID, usdcAmount: '10', fetchImpl });
  assert.equal(result.status, 'partial');
});

test('budgeted buy verifies the reported opening debit up to the exact converted cap', async () => {
  const { fetchImpl, calls } = fake();
  const result = await getWormTradeEstimate({ marketId: ID, maxSpendUSDC: '10', fetchImpl });
  assert.equal(result.amountBasis, 'max_spend');
  assert.equal(result.budgetStatus, 'within_budget');
  assert.equal(result.usdcAmount, '10');
  assert.equal(result.fees.providerFundsNeeded, '10');
  assert.equal(result.executable, false);
  assert.equal(calls.length, 2);
});

test('over-budget opening gets one round-down retry and blocks if the new debit is still high', async () => {
  const run = async secondDebit => {
    const { fetchImpl, calls } = fake({ preview: url => url.searchParams.get('funds') === '10'
      ? estimate({ user_funds_needed: '10.5' })
      : estimate({ total_cost: '9.5', total_shares: '18.60', user_funds_needed: secondDebit }) });
    const result = await getWormTradeEstimate({ marketId: ID, maxSpendUSDC: '10', fetchImpl });
    assert.deepEqual(calls.map(call => call.url.searchParams.get('funds')), [null, '10', '9.523809']);
    return result;
  };
  const verified = await run('9.9');
  assert.equal(verified.budgetStatus, 'within_budget');
  assert.equal(verified.usdcAmount, '10');
  assert.equal(verified.shares, '18.60');
  const blocked = await run('10.000000000001');
  assert.equal(blocked.budgetStatus, 'exceeds_budget');
  assert.equal(blocked.status, 'unavailable');
  assert.equal(blocked.shares, null);
  assert.equal(blocked.estimatedGrossUSDC, null);
  assert.equal(blocked.fees.providerFundsNeeded, '10.000000000001');
});

test('budgeted buy with absent or inconsistent debit and native-book estimates stay unverified', async () => {
  for (const user_funds_needed of [null, '0', '9.99']) {
    const { fetchImpl } = fake({ preview: estimate({ user_funds_needed }) });
    const result = await getWormTradeEstimate({ marketId: ID, maxSpendUSDC: '10', fetchImpl });
    assert.equal(result.budgetStatus, 'unverified');
  }
  const { fetchImpl } = fake({ detail: market({ config: { kind: 'orderbook', taker_fee_rate: '0.002' } }) });
  const native = await getWormTradeEstimate({ marketId: ID, maxSpendUSDC: '51', fetchImpl });
  assert.equal(native.kind, 'visible_book_simulation');
  assert.equal(native.budgetStatus, 'unverified');
  assert.equal(native.fees.providerFundsNeeded, null);
});

test('sell sweeps bids toward gross proceeds without calling margin estimate or claiming fees', async () => {
  const { fetchImpl, calls } = fake();
  const result = await getWormTradeEstimate({ marketId: ID, side: 'sell', usdcAmount: '49', fetchImpl });
  assert.equal(result.kind, 'visible_book_simulation');
  assert.equal(result.status, 'estimated');
  assert.equal(result.amountBasis, 'target_gross_proceeds');
  assert.equal(result.shares, '100');
  assert.equal(result.estimatedGrossUSDC, '49');
  assert.equal(result.averagePrice, '0.49');
  assert.equal(result.fees.providerFeeAmount, null);
  assert.equal(result.providerEstimate, null);
  assert.equal(calls.length, 2);
  assert.match(result.warnings.join(' '), /owned shares are unverified/);
});

test('insufficient sell depth stays partial with actual visible proceeds', async () => {
  const { fetchImpl } = fake();
  const result = await getWormTradeEstimate({ marketId: ID, side: 'sell', usdcAmount: '100', fetchImpl });
  assert.equal(result.status, 'partial');
  assert.equal(result.shares, '150');
  assert.equal(result.estimatedGrossUSDC, '73');
});

test('exact-share sell consumes visible bids across price levels and keeps fees unverified', async () => {
  const { fetchImpl, calls } = fake();
  const result = await getWormTradeEstimate({ marketId: ID, side: 'sell', shareAmount: '100.123456', fetchImpl });
  assert.equal(result.status, 'estimated');
  assert.equal(result.amountBasis, 'exact_shares');
  assert.equal(result.shares, '100.123456');
  assert.equal(result.estimatedGrossUSDC, '49.05925888');
  assert.equal(result.usdcAmount, null);
  assert.equal(result.fees.providerFeeAmount, null);
  assert.equal(result.fees.providerFundsNeeded, null);
  assert.equal(result.executable, false);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url.pathname, /\/book\/$/);
  const partial = await getWormTradeEstimate({ marketId: ID, side: 'sell', shareAmount: '150.000001', fetchImpl });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.shares, '150');
  assert.equal(partial.estimatedGrossUSDC, '73');
});

test('native buy uses asks and no margin quote', async () => {
  const { fetchImpl, calls } = fake({ detail: market({ config: { kind: 'orderbook', taker_fee_rate: '0.002' } }) });
  const result = await getWormTradeEstimate({ marketId: ID, usdcAmount: '51', fetchImpl });
  assert.equal(result.kind, 'visible_book_simulation');
  assert.equal(result.shares, '100');
  assert.equal(result.estimatedGrossUSDC, '51');
  assert.equal(result.fees.takerRate, '0.002');
  assert.equal(result.fees.providerFeeAmount, null);
  assert.equal(calls.length, 2);
});

test('closed or unsupported market cannot be given an actionable estimate', async () => {
  for (const extra of [{ state: 'resolved' }, { config: null }]) {
    const { fetchImpl, calls } = fake({ detail: market(extra) });
    const result = await getWormTradeEstimate({ marketId: ID, usdcAmount: '10', fetchImpl });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.shares, null);
    assert.equal(calls.length, 1);
  }
});

test('malformed estimate and upstream envelope error fail closed', async () => {
  for (const fixture of [{ preview: estimate({ total_cost: '-1' }) }, { error: { slug: 'throttled' } }]) {
    const { fetchImpl } = fake(fixture);
    await assert.rejects(getWormTradeEstimate({ marketId: ID, usdcAmount: '10', fetchImpl }),
      error => ['worm_invalid_data', 'worm_upstream_error'].includes(error.code));
  }
});

test('zero, huge, nonfinite, exponent and unknown-side inputs are rejected before public calls', async () => {
  const { fetchImpl, calls } = fake();
  for (const usdcAmount of ['0', '100001', 'Infinity', '1e2', '-1']) {
    await assert.rejects(getWormTradeEstimate({ marketId: ID, usdcAmount, fetchImpl }), { code: 'invalid_query' });
  }
  await assert.rejects(getWormTradeEstimate({ marketId: ID, usdcAmount: '10', side: 'short', fetchImpl }), { code: 'invalid_query' });
  for (const incompatible of [{ shareAmount: '1' }, { side: 'sell', maxSpendUSDC: '10' },
    { usdcAmount: '10', maxSpendUSDC: '10' }, { side: 'sell', usdcAmount: '10', shareAmount: '1' },
    { side: 'sell', shareAmount: '0.0000001' }]) {
    await assert.rejects(getWormTradeEstimate({ marketId: ID, ...incompatible, fetchImpl }), { code: 'invalid_query' });
  }
  assert.equal(calls.length, 0);
});

test('regional soccer gets one scoped league feed and keeps the requested page size', async () => {
  const upstream = fake({ listing: [market({ event: { title: 'River Plate vs. Independiente' } })] });
  const input = { fetchImpl: upstream.fetchImpl, now: upstream.now, category: 'sports', sport: 'soccer', geo: 'latam' };
  const result = await getWormMarkets(input);
  assert.equal(upstream.calls.length, 1);
  const parameters = upstream.calls[0].url.searchParams;
  assert.equal(parameters.get('result_type'), 'market');
  assert.equal(parameters.get('sport'), 'soccer');
  const leagues = parameters.get('league').split(',');
  assert.ok(leagues.includes('arg.1') && leagues.includes('col.1') && !leagues.includes('mex.1'));
  assert.equal(parameters.get('tag'), null);
  assert.equal(result.markets[0].catalogGeo, 'latam');
  assert.equal(result.markets[0].sport, 'soccer');
  assert.equal(result.nextCursor, 'next-page');
  await assert.rejects(() => getWormMarkets({ ...input, league: 'eng.1' }), { code: 'invalid_query' });
  await assert.rejects(() => getWormMarkets({ ...input, geo: 'mexico-latam' }), { code: 'invalid_query' });
});

test('regional search uses verified country tags, exact filters and bounded parent samples', async () => {
  const upstream = fake({ search: [{ result_type: 'event', summary: {
    condition_id: FIXTURE, title: 'Campeche Governor Election Winner', category: 'politics',
    markets: [market({ category: 'politics' }), market({ condition_id: OTHER, category: 'politics' }),
      market({ condition_id: TOTTENHAM, category: 'politics' })],
  } }] });
  const input = { ...upstream, category: 'politics', q: 'Campeche', limit: 1, cursor: 'opaque cursor'.replace(' ', '+') };
  const result = await getWormMarkets({ ...input, geo: 'mexico' });
  const parameters = upstream.calls[0].url.searchParams;
  assert.equal(parameters.get('tag'), 'mexico,mexico-election');
  assert.equal(parameters.get('result_type'), 'event');
  assert.equal(parameters.get('category'), 'politics');
  assert.equal(parameters.get('q'), 'Campeche');
  assert.equal(parameters.get('cursor'), input.cursor);
  assert.equal(result.filters.geo, 'mexico');
  assert.equal(result.nextCursor, 'next-page');
  assert.deepEqual(result.markets.map(row => [row.id, row.eventId]), [[ID, FIXTURE], [OTHER, FIXTURE]]);

  const allTopics = await getWormMarkets({ ...input, category: undefined, geo: 'mexico-latam' });
  assert.equal(allTopics.markets.length, 2);
  assert.equal(upstream.calls[1].url.searchParams.has('category'), false);
  const regionalTags = upstream.calls[1].url.searchParams.get('tag').split(',');
  assert.ok(regionalTags.includes('mexico-election') && regionalTags.includes('venezuela'));
  assert.ok(!regionalTags.includes('latam') && !regionalTags.includes('nicaragua') && !regionalTags.includes('costa-rica'));
  await assert.rejects(() => getWormMarkets({ ...input, geo: '../mexico' }), { code: 'invalid_query' });
  await assert.rejects(() => getWormMarkets({ ...input, geo: 'mexico', tag: 'mexico-election' }), { code: 'invalid_query' });
  assert.equal(upstream.calls.length, 2);
});


test('Mexico elections search also discovers governor events filed only under Mexico', async () => {
  const upstream = fake({ search: [] });
  const result = await getWormMarkets({ ...upstream, category: 'politics', tag: 'mexico-election', q: 'Campeche' });
  assert.equal(upstream.calls[0].url.searchParams.get('tag'), 'mexico,mexico-election');
  assert.equal(upstream.calls[0].url.searchParams.get('q'), 'Campeche');
  assert.equal(result.filters.tag, 'mexico-election');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createWormTranslator } from './worm-translation.js';

const WEATHER = {
  title: '25°C or higher', eventTitle: 'Highest temperature in Mexico City on December 3?',
  outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
  rules: ['Per the station.'],
};

test('localizes verified recurring phrases without a provider and retains unfamiliar originals', async () => {
  const localize = createWormTranslator({ env: {}, fetchImpl: () => assert.fail('Unexpected translation request') });
  const unknown = { title: 'What will Trump say during a TSMC event?' };
  const crypto = { title: 'Bitcoin Up or Down - December 2, 11:15AM-11:30AM ET' };
  const sports = { title: 'Will Wolverhampton Wanderers FC beat Southampton FC?' };
  const [weather, unknownLocalized, localizedCrypto, localizedSports] = await localize([WEATHER, unknown, crypto, sports]);
  assert.equal(weather.title, WEATHER.title);
  assert.equal(weather.translations.es.title, '25°C o más');
  assert.match(weather.translations.es.eventTitle, /temperatura máxima.*3 de diciembre/);
  assert.equal(weather.translations.es.rules, undefined);
  assert.equal(weather.rules, WEATHER.rules);
  assert.equal(unknownLocalized, unknown);
  assert.equal(localizedCrypto.translations.es.title, '¿Sube o baja Bitcoin? · 2 de diciembre, 11:15AM-11:30AM ET');
  assert.equal(localizedSports.translations.es.title, '¿Le ganará Wolverhampton Wanderers FC a Southampton FC?');
});

test('one cached batch translates duplicates and preserves original copy and runtime fields', async () => {
  const market = {
    title: 'Unfamiliar title?',
    eventTitle: 'Unfamiliar title?',
    description: 'Look up the stated source on 31 March.',
    rules: { Source: ['Consult https://example.com/archive before 18:00 UTC.'] },
    resolutionAt: '2026-03-31T18:00:00Z',
  };
  const replacements = new Map([
    [market.title, '¿Título desconocido?'],
    [`Source: ${market.rules.Source[0]}`, 'Fuente: Consulta https://example.com/archive antes de las 18:00 UTC.'],
    [market.description, 'Consulta la fuente indicada el 31 de marzo.'],
  ]);
  let calls = 0;
  const localize = createWormTranslator({
    env: { ANTHROPIC_API_KEY: 'test-key' },
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(init.redirect, 'error');
      const body = JSON.parse(init.body);
      const source = JSON.parse(body.messages[0].content);
      assert.deepEqual(source, [...replacements.keys()]);
      return Response.json({
        stop_reason: 'end_turn', content: [{ text: JSON.stringify(source.map(text => replacements.get(text))) }],
      });
    },
  });
  const [first, second] = await Promise.all([
    localize([market], { detail: true }), localize([market, market], { detail: true }),
  ]);
  assert.equal(first[0].translations.es.source, 'machine');
  assert.equal(first[0].translations.es.description, replacements.get(market.description));
  assert.equal(first[0].translations.es.rules, replacements.get(`Source: ${market.rules.Source[0]}`));
  assert.equal(first[0].resolutionAt, market.resolutionAt);
  assert.equal(first[0].rules, market.rules);
  assert.deepEqual(first[0], second[1]);
  assert.deepEqual(await localize([market], { detail: true }), first);
  assert.equal(calls, 1);
});

test('translates verified weather rule excerpts without altering the source rules', async () => {
  const market = { ...WEATHER, category: 'weather', rules: [
    "This market will resolve to the temperature range that contains the highest temperature reported at Benito Juárez International Airport (MMMX) on 3 Dec '26.",
    'Another rule applies if no report is posted.',
  ] };
  const localize = createWormTranslator({ env: {} });
  const [localized] = await localize([market], { detail: true });
  assert.match(localized.translations.es.rulesExcerpt, /temperatura máxima.*Benito Juárez International Airport \(MMMX\) el 3 de diciembre/);
  assert.equal(localized.translations.es.rules, undefined);
  assert.equal(localized.rules, market.rules);
});

test('marks soccer win language as an excerpt and preserves the cancellation rule', async () => {
  const market = { title: 'Southampton FC', category: 'sports', rules: [
    'Match details.\nIf Southampton FC wins, this market will resolve to "Yes".\nOtherwise, this market will resolve to "No".\nIf the game is canceled, this market will resolve to "No".',
  ] };
  const [localized] = await createWormTranslator({ env: {} })([market], { detail: true });
  assert.match(localized.translations.es.rulesExcerpt, /Si gana Southampton FC/);
  assert.equal(localized.translations.es.rules, undefined);
  assert.equal(localized.rules, market.rules);
});

test('invalid literals, markup, and outages fall back to the original', async () => {
  const market = {
    title: 'Will the last number be 40?',
    eventTitle: 'Event with valid name',
    rules: ['Read https://example.com/results.'],
  };
  const bad = createWormTranslator({
    env: { ANTHROPIC_API_KEY: 'test-key' },
    fetchImpl: async () => Response.json({
      stop_reason: 'end_turn',
      content: [{ text: JSON.stringify(['¿El número será 45?', '<b>Evento</b>', 'Ve a https://example.org/results.']) }],
    }),
  });
  assert.equal((await bad([market], { detail: true }))[0], market);
  const missing = createWormTranslator({
    env: { ANTHROPIC_API_KEY: 'test-key' }, fetchImpl: async () => new Response('', { status: 503 }),
  });
  assert.equal((await missing([market], { detail: true }))[0], market);
});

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

test('localizes live catalog labels with the same team names, ranges and dates', async () => {
  const localize = createWormTranslator({ env: {} });
  const soccer = {
    category: 'sports', title: 'Draw', eventTitle: 'Al Hilal Saudi Club vs. Al Diraiyah Saudi Club',
    outcomes: [{ is_yes: true, text: 'Draw' }, { is_yes: false, text: 'No' }],
  };
  const total = {
    category: 'sports', title: 'Total Goals', eventTitle: 'Hapoel Marmorek FC v Maccabi Ironi Sderot',
    outcomes: [{ is_yes: true, text: 'Over 2.5 goals' }, { is_yes: false, text: 'Under 2.5' }],
  };
  const outright = {
    category: 'sports', title: 'Al Hilal Saudi Club', eventTitle: soccer.eventTitle,
    outcomes: [{ is_yes: true, text: 'Al Hilal Saudi Club' }, { is_yes: false, text: 'Al Diraiyah Saudi Club' }],
  };
  const weather = {
    ...WEATHER, category: 'weather', title: '37°F or below',
    eventTitle: 'Lowest temperature in Seattle on December 4?',
  };
  const rain = { category: 'weather', title: 'Will it rain in Panama City on December 4th, 2026?' };
  const crypto = {
    category: 'crypto', title: 'Above 54,380', eventTitle: 'XRP Up or Down - December 3, 11:30AM-11:35AM ET',
  };
  const price = { category: 'crypto', title: 'Will Ethereum be above $3,000 by December 31?' };
  const threshold = { category: 'crypto', eventTitle: 'Solana above ___ on December 3?' };
  const snow = { category: 'weather', title: 'Washington, DC by November 30', eventTitle: 'First snow of the 2026 season' };
  const earthquake = { category: 'weather', title: 'Philippines', eventTitle: 'Where will a 6.0+ magnitude earthquake occur by end of November?' };
  const results = await localize([soccer, total, outright, weather, rain, crypto, price, threshold, snow, earthquake]);
  const [drawCopy, totalCopy, teamCopy, weatherCopy, rainCopy, cryptoCopy, priceCopy, thresholdCopy, snowCopy, earthquakeCopy]
    = results.map(row => row.translations.es);
  assert.equal(drawCopy.title, 'Empate');
  assert.equal(drawCopy.eventTitle, 'Al Hilal Saudi Club contra Al Diraiyah Saudi Club');
  assert.deepEqual(drawCopy.outcomes, [{ is_yes: true, text: 'Empate' }, { is_yes: false, text: 'No' }]);
  assert.equal(totalCopy.title, 'Total de goles');
  assert.deepEqual(totalCopy.outcomes.map(outcome => outcome.text), ['Más de 2.5 goles', 'Menos de 2.5']);
  assert.equal(teamCopy.title, undefined);
  assert.equal(teamCopy.outcomes, undefined);
  assert.equal(results[2].outcomes, outright.outcomes);
  assert.equal(weatherCopy.title, '37°F o menos');
  assert.equal(weatherCopy.eventTitle, '¿Cuál será la temperatura mínima en Seattle el 4 de diciembre?');
  assert.equal(rainCopy.title, '¿Lloverá en Ciudad de Panamá el 4 de diciembre de 2026?');
  assert.equal(cryptoCopy.title, 'Por encima de 54,380');
  assert.equal(cryptoCopy.eventTitle, '¿Sube o baja XRP? · 3 de diciembre, 11:30AM-11:35AM ET');
  assert.equal(priceCopy.title, '¿Estará Ethereum por encima de $3,000 a más tardar el 31 de diciembre?');
  assert.equal(thresholdCopy.eventTitle, '¿Estará Solana por encima de ___ el 3 de diciembre?');
  assert.equal(snowCopy.title, 'Washington, DC a más tardar el 30 de noviembre');
  assert.equal(snowCopy.eventTitle, 'Primera nevada de la temporada 2026');
  assert.equal(earthquakeCopy.title, 'Filipinas');
  assert.equal(earthquakeCopy.eventTitle, '¿Dónde ocurrirá un sismo de magnitud 6.0 o más antes de que termine noviembre?');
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

test('shows only documented result language in a soccer excerpt and preserves distinct venue rules', async () => {
  const market = {
    title: 'Draw', category: 'sports',
    rules: [
      'If the game ends in a draw, this market will resolve to "Yes".\nOtherwise, this market will resolve to "No".',
      'This market refers only to the outcome within the first 90 minutes of regular play plus stoppage time.',
      'If the game is canceled, this market will resolve 50-50.',
    ],
    venues: [
      { venue: 'same-rules' },
      { venue: 'other-rules', rules: [
        'If the Nuggets win, the market will resolve to "Nuggets".\nIf the Pistons win, the market will resolve to "Pistons".',
        'The result will be determined based on the final score including any overtime periods.',
        'A cancellation will void the position.',
      ] },
    ],
  };
  market.venues[0].rules = market.rules;
  const [localized] = await createWormTranslator({ env: {} })([market], { detail: true });
  assert.match(localized.translations.es.rulesExcerpt, /termina en empate.*«Sí»/);
  assert.match(localized.translations.es.rulesExcerpt, /90 minutos.*tiempo añadido/);
  assert.equal(localized.translations.es.rules, undefined);
  assert.equal(localized.rules, market.rules);
  assert.equal(localized.venues[0], market.venues[0]);
  assert.match(localized.venues[1].translations.es.rulesExcerpt, /Si gana Nuggets.*«Nuggets»/);
  assert.match(localized.venues[1].translations.es.rulesExcerpt, /periodos de tiempo extra/);
  assert.equal(localized.venues[1].rules, market.venues[1].rules);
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

test('frozen catalog marks reference rules and falls back when settlement literals change', async () => {
  const title = 'Will SOL reach $50?';
  const settlement = 'The market resolves at 11:59 PM ET.';
  const obsolete = 'The market resolves at 10:59 PM ET.';
  const localize = createWormTranslator({
    env: {},
    reviewedCopy: { [title]: '¿SOL llegará a $50?' },
    referenceCopy: {
      [title]: '¿Alcanzará SOL los $50?',
      [settlement]: 'El mercado se resuelve a las 11:59 PM ET.',
      [obsolete]: 'El mercado se resuelve a las 11:59 PM ET.',
    },
  });
  const [present, modified] = await localize([{ title, rules: settlement }, { title, rules: obsolete }], { detail: true });
  assert.equal(present.translations.es.title, '¿SOL llegará a $50?');
  assert.equal(present.translations.es.rules, 'El mercado se resuelve a las 11:59 PM ET.');
  assert.equal(present.translations.es.rulesReference, true);
  assert.equal(present.translations.es.source, 'reference');
  assert.equal(present.rules, settlement);
  assert.equal(modified.translations.es.rules, undefined);
  assert.equal(modified.rules, obsolete);
});

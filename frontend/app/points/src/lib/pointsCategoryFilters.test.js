import test from 'node:test';
import assert from 'node:assert/strict';
import { wormTopicFilter } from '../../../../shared/worm-topic-filters.js';

import {
  PUBLIC_GEO_FILTERS,
  marketInCategory,
  marketInGeo,
  marketInTopic,
  marketInWormTopic,
} from './pointsCategoryFilters.js';

test('matches public category membership through primary category or category tags', () => {
  assert.equal(marketInCategory({ category: 'politica', categoryTags: ['mexico'] }, 'mexico'), true);
  assert.equal(marketInCategory({ category: 'crypto', categoryTags: ['crypto'] }, 'mexico'), false);
});

test('Worm topic selection keeps matching native tags or bilingual titles and trusts provider search membership', () => {
  const filter = wormTopicFilter('finance', 'treasuries');
  assert.equal(marketInWormTopic({ title: 'Rendimiento del Tesoro a 7 años' }, filter), true);
  assert.equal(marketInWormTopic({ title: '5.10% o más', source: 'worm' }, filter), true);
  assert.equal(marketInWormTopic({ title: 'Tasa sube o baja', topicTags: ['treasuries'] }, filter), true);
  assert.equal(marketInWormTopic({ title: 'Precio de la plata' }, filter), false);

  const mexico = wormTopicFilter('politics', 'mexico-election');
  assert.equal(marketInWormTopic({ title: 'Elecciones en Campeche', geoTags: ['mexico'] }, mexico), true);
  assert.equal(marketInWormTopic({ title: 'Elecciones en México' }, mexico), true);
  assert.equal(marketInWormTopic({ title: 'Election in Colombia' }, mexico), false);
  assert.equal(wormTopicFilter('politics', 'bitcoin'), undefined);
});

test('new markets public slug does not alias legacy world-cup category rows', () => {
  assert.equal(marketInCategory({ category: 'world-cup', categoryTags: ['world-cup'] }, 'nuevos-mercados'), false);
  assert.equal(marketInCategory({ category: 'nuevos-mercados', categoryTags: [] }, 'nuevos-mercados'), true);
  assert.equal(marketInCategory({ category: 'world-cup', categoryTags: ['world-cup'] }, 'mexico'), false);
});

test('matches public geo and topic subfilters from derived market tags', () => {
  const weatherMarket = {
    category: 'mexico',
    categoryTags: ['mexico'],
    geoTags: ['mexico'],
    topicTags: ['weather'],
  };
  const worldMarket = {
    category: 'politica',
    categoryTags: ['politica'],
    geoTags: ['world'],
    topicTags: ['politica'],
  };

  assert.equal(marketInGeo(weatherMarket, 'mexico'), true);
  assert.equal(marketInGeo(weatherMarket, 'latam'), false);
  assert.equal(marketInTopic(weatherMarket, 'weather'), true);
  assert.equal(marketInGeo(worldMarket, 'world'), false);
});

test('public geo filters do not expose world as a Mexico and Latam subcategory', () => {
  assert.deepEqual(PUBLIC_GEO_FILTERS.map(g => g.key), ['all', 'mexico', 'latam']);
});

test('points public filters treat legacy Copa Libertadores markets as Latam sports', () => {
  const libertadoresMarket = {
    category: 'deportes',
    sport: 'soccer',
    league: 'copa-libertadores',
    categoryTags: [],
    geoTags: [],
    topicTags: [],
  };

  assert.equal(marketInCategory(libertadoresMarket, 'mexico'), true);
  assert.equal(marketInGeo(libertadoresMarket, 'latam'), true);
  assert.equal(marketInTopic(libertadoresMarket, 'deportes'), true);
});

test('points public filters treat CONMEBOL markets as Latam sports', () => {
  const conmebolMarket = {
    category: 'deportes',
    sport: 'soccer',
    league: 'conmebol',
    categoryTags: [],
    geoTags: [],
    topicTags: [],
  };

  assert.equal(marketInCategory(conmebolMarket, 'mexico'), true);
  assert.equal(marketInGeo(conmebolMarket, 'latam'), true);
  assert.equal(marketInTopic(conmebolMarket, 'deportes'), true);
});

test('points public filters treat CONCACAF markets as Latam sports', () => {
  const concacafMarket = {
    category: 'deportes',
    sport: 'soccer',
    league: 'concacaf',
    categoryTags: [],
    geoTags: [],
    topicTags: [],
  };

  assert.equal(marketInCategory(concacafMarket, 'mexico'), true);
  assert.equal(marketInGeo(concacafMarket, 'latam'), true);
  assert.equal(marketInTopic(concacafMarket, 'deportes'), true);
});

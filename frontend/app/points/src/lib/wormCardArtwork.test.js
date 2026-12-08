import test from 'node:test';
import assert from 'node:assert/strict';
import { wormCardArtwork } from './wormCardArtwork.js';

const cdn = 'https://cdn.worm.wtf';
const epl = cdn + '/events/logos/sports/epl.png';
const generic = cdn + '/events/logos/sports/soccer.png';

test('Worm league badges use scoped metadata or a recognizably specific catalog emblem', () => {
  const market = { category: 'deportes', contracts: [{ eventLogo: epl }] };
  assert.deepEqual(wormCardArtwork(market).league, { name: 'Premier League', badge: 'Premier League' });
  assert.equal(wormCardArtwork({ ...market, contracts: [{ league: 'por.1', eventLogo: epl }] }).league.name, 'Primeira Liga');
  for (const [artwork, name] of [['mex', 'Liga MX'], ['col1', 'Liga BetPlay']]) {
    const eventLogo = `${cdn}/events/logos/sports/${artwork}.png`;
    const card = wormCardArtwork({ ...market, contracts: [{ eventLogo }] });
    assert.equal(card.league.name, name);
    assert.deepEqual(card.images, [eventLogo]);
  }
  assert.equal(wormCardArtwork({ ...market, contracts: [{ league: 'gre.1', eventLogo: generic }] }, 'Greek Super League').league.name,
    'Greek Super League');
  assert.equal(wormCardArtwork({ ...market, contracts: [{ eventLogo: generic }] }).league, null);
  assert.deepEqual(wormCardArtwork({ ...market, contracts: [{ eventLogo: generic }] }).images, []);
});

test('a Worm parent uses its own artwork while the individual market can show its candidate', () => {
  const logo = cdn + '/markets/logos/candidate.jpg';
  const eventLogo = cdn + '/events/logos/election.webp';
  const eventThumbnail = cdn + '/event-videos/6880.jpg';
  const child = { category: 'politica', logo, eventLogo, eventThumbnail };
  assert.deepEqual(wormCardArtwork(child).images, [logo, eventLogo, eventThumbnail]);
  assert.deepEqual(wormCardArtwork({ category: 'politica', contracts: [{ logo }, child] }).images, [eventLogo, eventThumbnail]);
});

test('image candidates reject unsafe hosts and missing art falls back to actual last trade including 0', () => {
  const image = cdn + '/events/logos/prices.png';
  assert.deepEqual(wormCardArtwork({
    category: 'crypto', logo: 'https://cdn.worm.wtf.example.com/prices.png',
    eventLogo: 'https://user@cdn.worm.wtf/events/logos/prices.png', eventThumbnail: image, lastTradePrice: '0',
  }), { league: null, images: [image], price: 0, priceContract: null });
  assert.deepEqual(wormCardArtwork({ category: 'finanzas', displayTitle: 'Gold price in December', contracts: [
    { contractTitle: '$4,500 or above', lastTradePrice: '0.18' },
    { contractTitle: '$4,600 or above', lastTradePrice: '0.1' },
  ] }), { league: null, images: [], price: 0.18, priceContract: '$4,500 or above' });
  assert.equal(wormCardArtwork({ category: 'finanzas' }).price, null);
});

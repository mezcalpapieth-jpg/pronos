import React from 'react';
import NewsPage from '@app/pages/NewsPage.jsx';
import { fetchStorefrontNews } from '@app/lib/newsApi.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { toWormPronosCard } from '../lib/wormDiscovery.js';
import { groupWormWeatherCards } from '../lib/wormWeatherCities.js';

async function loadWormMapMarkets({ lang }) {
  const { markets } = await wormClient.weatherEvents({ limit: 48, lang });
  const cards = markets
    .map(market => toWormPronosCard(market, { lang }))
    .filter(card => card?.geoLocations.length);
  return groupWormWeatherCards(cards, lang);
}

export default function StorefrontNews() {
  return <NewsPage loadNews={fetchStorefrontNews} loadMapMarkets={loadWormMapMarkets} />;
}

/**
 * Home page for the points-app.
 *
 * Styled to match the main pronos.io landing (not the MVP):
 *   - PointsTicker strip across the top (in App.jsx, not here)
 *   - Most-traded carousel
 *   - Markets grid
 *   - How-it-works section
 *
 * There is no hero here any more. The pitch copy and the prize table moved
 * out: the copy to PointsIntroModal (shown to logged-out first-time
 * visitors, who are the only ones who needed it), and the prize table to
 * /torneo, which already renders it alongside the live leaderboard. Home
 * opens straight onto what people came for — the markets.
 *
 * The shared CSS at /css/base.css + /css/components.css + /css/sections.css
 * provides .category-bar, .markets-grid, .section-header, etc.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { matchesMarketSearch, normalizeSearchText } from '../lib/marketSearch.js';
import { Link, useSearchParams } from 'react-router-dom';
import {
  createParlay,
  fetchCurrentCycle,
  fetchMarkets,
  fetchPositions,
  publicErrorMessage,
  quoteParlay,
} from '../lib/pointsApi.js';
import { usePointsAuth } from '@app/lib/pointsAuth.js';
import WormCatalogUpdate from '../components/WormCatalogUpdate.jsx';
import { usePointsExecution } from '../lib/PointsExecution.jsx';
import { useLang, useT } from '@app/lib/i18n.js';
import { useIsMobile } from '@app/lib/useIsMobile.js';
import {
  marketMatchesFeaturedTeam,
  useFeaturedTeamKeys,
} from '@app/lib/featuredTeams.js';
import { sortMarketsByLiveThenEndDate } from '@app/lib/marketOrdering.js';
import { fetchNews, fetchPublicMapMarkets } from '@app/lib/newsApi.js';
import { enrichNewsItemsWithGeo } from '@app/lib/newsGeo.js';
import NewsMapView from '@app/components/NewsMapView.jsx';
import PointsMarketCard from '../components/PointsMarketCard.jsx';
import WormCatalogPager from '../components/WormCatalogPager.jsx';
import WormEventCard from '../components/WormEventCard.jsx';
import WormWeatherCityCard from '../components/WormWeatherCityCard.jsx';
import { groupWormEventCards } from '../lib/wormEvents.js';
import { groupWormWeatherCards } from '../lib/wormWeatherCities.js';
import { useWormCatalog, wormClient } from '../lib/useWormCatalog.js';
import { interleaveWormMarkets, toWormPronosCard } from '../lib/wormDiscovery.js';
import { openWormTrendingMarkets, orderWormTrendingCards } from '../lib/wormTrending.js';
import PointsMarketSort from '../components/PointsMarketSort.jsx';
import { orderPointsMarkets, resolvePointsMarketSort } from '@app/lib/pointsMarketOrdering.js';
import PointsActivityCarousel from '../components/PointsActivityCarousel.jsx';
import WormHotCarousel from '../components/WormHotCarousel.jsx';
import { ActivityCarouselSkeleton, MarketGridSkeleton } from '../components/PointsSkeleton.jsx';
import CombinadaMarketPickerDrawer from '../components/CombinadaMarketPickerDrawer.jsx';
import {
  PARLAY_RULES_FALLBACK,
  addParlayLeg,
  buildParlayLeg,
  parlayPayloadLegs,
  readStoredParlaySlip,
  sanitizeParlaySlip,
  storeParlaySlip,
} from '../lib/combinadaSlip.js';

function isPendingMarket(market, now = Date.now()) {
  return market?.status === 'active'
    && market?.endTime
    && new Date(market.endTime).getTime() < now;
}

function shouldShowOnHome(market, featuredTeamKeys) {
  if (market?.tournamentFeatured) return true;
  if (market?.hiddenFromHome) return false;
  return Boolean(market?.featured || market?.trending || marketMatchesFeaturedTeam(market, featuredTeamKeys));
}

function matchesWormSearch(market, query) {
  return matchesMarketSearch(market, query)
    || [market.eventTitle, market.locationLabel].some(value => normalizeSearchText(value).includes(query));
}

function prioritizeDistinctEvents(markets) {
  const events = new Map();
  const additionalMarkets = [];
  for (const market of markets) {
    const event = market.eventId ?? market.eventTitle ?? market.id;
    if (events.has(event)) additionalMarkets.push(market);
    else events.set(event, market);
  }
  return [...events.values(), ...additionalMarkets];
}

function countdownTargetForCycle(cycle, nowMs = Date.now()) {
  if (!cycle) return null;
  const status = String(cycle.status || '').toLowerCase();
  const iso = status === 'scheduled'
    ? cycle.startsAt || cycle.startedAt
    : status === 'active'
      ? cycle.operationCloseAt || cycle.endsAt
      : cycle.endsAt || cycle.rankingCutoffAt;
  const targetMs = new Date(iso || '').getTime();
  if (!Number.isFinite(targetMs) || targetMs <= nowMs) return null;
  return {
    iso,
    mode: status === 'scheduled' ? 'start' : 'close',
    seconds: Math.max(0, Math.floor((targetMs - nowMs) / 1000)),
  };
}

function displayCycleForHome(cycle, nowMs = Date.now()) {
  if (!cycle) return cycle;
  const status = String(cycle.status || '').toLowerCase();
  if (!['closed', 'scheduled', 'paused'].includes(status)) return cycle;
  const window = cycle.configuredWindow || null;
  const startsAtMs = new Date(window?.startsAt || '').getTime();
  const operationCloseAtMs = new Date(window?.operationCloseAt || window?.endsAt || '').getTime();
  const endsAtMs = new Date(window?.rankingCutoffAt || window?.endsAt || '').getTime();
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(endsAtMs) || endsAtMs <= nowMs) return cycle;
  const displayStatus = nowMs < startsAtMs
    ? 'scheduled'
    : Number.isFinite(operationCloseAtMs) && nowMs >= operationCloseAtMs
      ? 'closing'
      : 'active';
  return {
    ...cycle,
    id: status === 'closed' ? null : cycle.id,
    label: window.label || cycle.label,
    status: displayStatus,
    paused: false,
    scheduled: displayStatus === 'scheduled',
    startedAt: window.startsAt,
    startsAt: window.startsAt,
    operationCloseAt: window.operationCloseAt,
    rankingCutoffAt: window.rankingCutoffAt,
    endsAt: window.endsAt || window.rankingCutoffAt,
    advertisingNextCycle: true,
  };
}

function countdownParts(totalSeconds) {
  const safe = Math.max(0, Number(totalSeconds) || 0);
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  return { days, hours, minutes, seconds };
}

export default function PointsHome({ onOpenLogin, storefront = false }) {
  const { authenticated, refresh } = usePointsAuth();
  const { mode } = usePointsExecution();
  const onchain = mode === 'onchain';
  const t = useT();
  const lang = useLang();
  const [searchParams, setSearchParams] = useSearchParams();
  // Used to tighten section padding (60px → 24px horizontal) on phones.
  // The Hero + markets grid get their responsive treatment from CSS;
  // this hook only flips inline-styled sections lower on the page.
  const isMobile = useIsMobile();
  const [markets, setMarkets] = useState([]);
  const [positionByMarket, setPositionByMarket] = useState({});
  const [loading, setLoading] = useState(!storefront);
  const [error, setError] = useState(null);
  const wormDiscovery = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true';
  const showDyneroxPartner = wormDiscovery && import.meta.env.BASE_URL === '/solana/';
  const mapEnabled = !onchain || wormDiscovery;
  const trendingView = mapEnabled && searchParams.get('view') === 'map' ? 'map' : 'markets';
  const [mapRegion, setMapRegion] = useState('all');
  const [mapNewsItems, setMapNewsItems] = useState([]);
  const [sharedMapMarkets, setSharedMapMarkets] = useState([]);
  const [sharedMapLoaded, setSharedMapLoaded] = useState(false);
  const [comboOpen, setComboOpen] = useState(false);
  const [parlaySlip, setParlaySlip] = useState(() => readStoredParlaySlip());
  const [parlayStake, setParlayStake] = useState('25');
  const [parlayState, setParlayState] = useState({
    loading: false,
    submitting: false,
    error: null,
    message: null,
    quote: null,
  });
  const [cycle, setCycle] = useState(null);
  const [tick, setTick] = useState(0);
  const featuredTeamKeys = useFeaturedTeamKeys();
  // Search value comes from the nav input (mirrored to ?q=<text>). Living
  // in the URL keeps deep-links work and lets the nav share state without
  // a React context.
  const searchQuery = searchParams.get('q') || '';
  const sort = resolvePointsMarketSort(searchParams.get('sort'));
  const wormQuery = searchQuery.trim().replace(/\s+/gu, ' ');
  const canSearchWorm = wormQuery.length >= 2 && wormQuery.length <= 120;
  const curateWorm = wormDiscovery && trendingView === 'markets' && sort === 'trending' && !wormQuery;
  const [featuredWorm, setFeaturedWorm] = useState(null);
  const wormSort = {
    trending: storefront && !canSearchWorm ? 'trending' : undefined,
    volume: 'total_volume',
    closing: 'ending_soon',
    new: 'created',
  }[sort];
  const wormCatalog = useWormCatalog({
    q: canSearchWorm ? wormQuery : undefined, sort: wormSort, limit: 64, lang,
    enabled: wormDiscovery && trendingView === 'markets',
  });
  const { markets: wormMarkets, pending: wormMarketPending, error: wormMarketError } = wormCatalog;
  const { markets: wormWeatherMarkets, pending: wormWeatherPending, error: wormWeatherError,
    observedAt: weatherObservedAt } = useWormCatalog({
    weatherEvents: true, limit: 48, lang, enabled: wormDiscovery && trendingView === 'map',
  });

  useEffect(() => {
    if (!curateWorm) return;
    const controller = new AbortController();
    const load = () => wormClient.featured({ signal: controller.signal, lang })
      .then(data => { if (!controller.signal.aborted) setFeaturedWorm(data); })
      .catch(() => { /* Keep the last featured list while the feed recovers. */ });
    load();
    const timer = window.setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [curateWorm, lang]);

  useEffect(() => {
    if (storefront) return undefined;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        // Home is always the "Trending" view — all active markets minus
        // pending (endTime in past). Category routes handle everything
        // else via /c/:slug.
        const m = await fetchMarkets({ status: 'active', featured: 'all' });
        if (cancelled) return;
        setMarkets(m);
        setLoading(false);

        // If the caller is signed in, fetch their open positions and
        // index them by market id. Cards use this to show a "Tienes
        // posición" badge without needing to click through. Silently
        // skipped when unauthenticated — positions endpoint 401s and
        // we don't want to surface that on a public grid.
        if (authenticated) {
          try {
            const res = await fetchPositions();
            if (cancelled) return;
            const idx = {};
            for (const p of res.positions || []) {
              // Cards only need to know "has the user bet here" — pick
              // the largest holding in case the user split across
              // outcomes.
              const cur = idx[p.marketId];
              if (!cur || Number(p.shares) > Number(cur.shares)) {
                idx[p.marketId] = { outcomeIndex: p.outcomeIndex, shares: Number(p.shares) };
              }
            }
            setPositionByMarket(idx);
          } catch { /* silently best-effort */ }
        } else {
          setPositionByMarket({});
        }
      } catch (e) {
        if (!cancelled) {
          setError('load_failed');
          setLoading(false);
        }
      }
    }
    load();
    return () => { cancelled = true; };
  }, [authenticated, storefront]);

  useEffect(() => {
    if (onchain || storefront) return undefined;
    let cancelled = false;
    async function loadCycle() {
      try {
        const nextCycle = await fetchCurrentCycle();
        if (!cancelled) setCycle(nextCycle);
      } catch {
        if (!cancelled) setCycle(null);
      }
    }
    loadCycle();
    const id = window.setInterval(loadCycle, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [onchain, storefront]);

  useEffect(() => {
    const id = window.setInterval(() => setTick(value => value + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (storefront || trendingView !== 'map' || sharedMapLoaded) return;
    let cancelled = false;
    Promise.allSettled([
      fetchNews({ category: 'featured', limit: 120 }),
      fetchPublicMapMarkets({ limit: 160 }),
    ]).then(([newsResult, marketResult]) => {
      if (cancelled) return;
      if (newsResult.status === 'fulfilled') {
        const payload = newsResult.value?.data || newsResult.value || {};
        const items = Array.isArray(payload.items) ? payload.items : [];
        setMapNewsItems(enrichNewsItemsWithGeo(items));
      }
      if (marketResult.status === 'fulfilled') {
        setSharedMapMarkets(Array.isArray(marketResult.value) ? marketResult.value : []);
      }
    }).finally(() => {
      if (!cancelled) setSharedMapLoaded(true);
    });
    return () => { cancelled = true; };
  }, [storefront, trendingView, sharedMapLoaded]);

  useEffect(() => {
    if (!storefront) storeParlaySlip(parlaySlip);
  }, [parlaySlip, storefront]);

  // Map mode is broader than the home cards: it should expose every
  // active market with a geo signal, while the card grid stays curated.
  const mapMarkets = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    const now = Date.now();
    let out = markets.filter(m => !isPendingMarket(m, now));
    if (q) out = out.filter(m => matchesMarketSearch(m, q));
    return sortMarketsByLiveThenEndDate(out);
  }, [markets, searchQuery]);

  // Use the existing countdown timer to expire cached Worm cards while the page is open.
  const wormExpiryTick = wormDiscovery ? Math.floor(tick / 5) : 0;
  const filtered = useMemo(() => {
    void wormExpiryTick;
    const native = mapMarkets.filter(m => onchain || shouldShowOnHome(m, featuredTeamKeys));
    const query = normalizeSearchText(wormQuery);
    const featuredMarkets = curateWorm ? featuredWorm?.markets ?? [] : [];
    const external = openWormTrendingMarkets(wormMarkets, featuredMarkets, Date.now())
      .map(market => toWormPronosCard(market, { lang }))
      .filter(market => market && (!query || canSearchWorm || matchesWormSearch(market, query)));
    if (sort === 'trending') return interleaveWormMarkets(native, prioritizeDistinctEvents(external));
    return orderPointsMarkets([...native, ...external], sort);
  }, [mapMarkets, featuredTeamKeys, onchain, sort, wormMarkets, lang, wormQuery, canSearchWorm, curateWorm, featuredWorm, wormExpiryTick]);

  const browseCards = useMemo(() => {
    const pins = curateWorm ? featuredWorm?.pins ?? [] : [];
    const parentEventIds = new Set(pins.filter(pin => pin.kind === 'event' && pin.linkToEvent === true).map(pin => pin.id));
    const cards = groupWormEventCards(groupWormWeatherCards(filtered, lang), { parentEventIds });
    return curateWorm ? orderWormTrendingCards(cards, filtered, pins) : cards;
  }, [filtered, lang, curateWorm, featuredWorm]);

  const carouselMarkets = useMemo(() => (
    sortMarketsByLiveThenEndDate(mapMarkets.filter(m => onchain ? m.executionReady : shouldShowOnHome(m, featuredTeamKeys)))
  ), [mapMarkets, featuredTeamKeys, onchain]);

  const homeMapMarkets = useMemo(() => {
    const query = normalizeSearchText(searchQuery);
    const native = sharedMapLoaded && sharedMapMarkets.length > 0
      ? sharedMapMarkets.filter(m => shouldShowOnHome(m, featuredTeamKeys) && matchesMarketSearch(m, query))
      : carouselMarkets;
    const external = wormWeatherMarkets.map(market => toWormPronosCard(market, { lang }))
      .filter(market => market?.geoLocations.length && (!query || matchesWormSearch(market, query)));
    return [...native, ...groupWormWeatherCards(external, lang)];
  }, [sharedMapLoaded, sharedMapMarkets, carouselMarkets, featuredTeamKeys, wormWeatherMarkets, lang, searchQuery]);

  const showingMap = trendingView === 'map';
  const hasResults = showingMap ? homeMapMarkets.length + mapNewsItems.length > 0 : browseCards.length > 0;
  const showResults = hasResults && (wormDiscovery || (!loading && !error));
  const gridLoading = !showResults && (loading || (showingMap ? wormWeatherPending : wormMarketPending));
  const gridError = !showResults && !gridLoading && (error || (showingMap ? wormWeatherError : wormMarketError));

  const displayCycle = useMemo(() => {
    void tick;
    return displayCycleForHome(cycle);
  }, [cycle, tick]);

  const cycleCountdown = useMemo(() => {
    void tick;
    const target = countdownTargetForCycle(displayCycle);
    if (!target) return null;
    return {
      ...target,
      parts: countdownParts(target.seconds),
    };
  }, [displayCycle, tick]);

  function setTrendingView(view) {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      if (view === 'map') next.set('view', 'map');
      else next.delete('view');
      return next;
    }, { replace: true });
  }

  function handleAddParlayLeg({ market: targetMarket, outcomeIndex, outcomeLabel, price }) {
    const nextLeg = buildParlayLeg({
      market: targetMarket,
      outcomeIndex,
      outcomeLabel,
      price,
    });
    if (!nextLeg) return;
    setParlaySlip(current => addParlayLeg(current, nextLeg));
    setParlayState({
      loading: false,
      submitting: false,
      error: null,
      message: lang === 'en' ? 'Added to combo.' : 'Agregado a combinada.',
      quote: null,
    });
  }

  async function handleQuoteParlay() {
    setParlayState(prev => ({ ...prev, loading: true, error: null, message: null }));
    try {
      const quote = await quoteParlay({
        legs: parlayPayloadLegs(parlaySlip),
        stake: parlayStake,
      });
      setParlayState({
        loading: false,
        submitting: false,
        error: null,
        message: null,
        quote,
      });
    } catch (error) {
      setParlayState({
        loading: false,
        submitting: false,
        error: publicErrorMessage(error, lang, 'parlay_quote_failed'),
        message: null,
        quote: null,
      });
    }
  }

  async function handleCreateParlay() {
    if (!authenticated) {
      onOpenLogin?.();
      return;
    }
    setParlayState(prev => ({ ...prev, submitting: true, error: null, message: null }));
    try {
      await createParlay({
        legs: parlayPayloadLegs(parlaySlip),
        stake: parlayStake,
      });
      setParlaySlip([]);
      setParlayState({
        loading: false,
        submitting: false,
        error: null,
        message: lang === 'en' ? 'Combo created.' : 'Combinada creada.',
        quote: null,
      });
      await refresh?.();
    } catch (error) {
      setParlayState(prev => ({
        ...prev,
        loading: false,
        submitting: false,
        error: publicErrorMessage(error, lang, 'parlay_failed'),
        message: null,
      }));
    }
  }

  function handleRemoveParlayLeg(marketId) {
    setParlaySlip(current => sanitizeParlaySlip(current).filter(leg => leg.marketId !== Number(marketId)));
    setParlayState(prev => ({ ...prev, error: null, message: null, quote: null }));
  }

  function handleClearParlaySlip() {
    setParlaySlip([]);
    setParlayState({ loading: false, submitting: false, error: null, message: null, quote: null });
  }

  return (
    <>

      {/* ── Most-traded carousel ──────────────────────────────
          Seven hidden editorial slots: last-hour, four-hour, seven-day
          volume/activity, all-time volume, and the live rapid Bitcoin
          market when available. Each slide pairs the price chart with a
          live buy/sell tape. Reads from the same `markets` list the grid
          below already fetched, so it costs no extra market call — only
          the chart + tape batches it fires itself. Hidden while searching:
          a query means the user is hunting for one market, not browsing
          what's hot. */}
      {wormDiscovery && !searchQuery && trendingView === 'markets' && (
        <WormHotCarousel markets={wormMarkets} lang={lang} />
      )}

      {!wormDiscovery && !error && !searchQuery && trendingView === 'markets' && (
        loading
          ? <ActivityCarouselSkeleton isMobile={isMobile} />
          : <PointsActivityCarousel markets={carouselMarkets} count={7} />
      )}

      {!onchain && cycleCountdown && (
        <section style={{
          padding: isMobile ? '18px 16px 0' : '24px 48px 0',
          maxWidth: 1280,
          margin: '0 auto',
        }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'minmax(220px, 1fr) auto auto',
            alignItems: 'center',
            gap: isMobile ? 14 : 20,
            padding: isMobile ? '16px' : '16px 18px',
            border: '1px solid var(--border)',
            borderRadius: 8,
            background: 'var(--surface1)',
          }}>
            <div>
              <div style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 10,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: 'var(--green)',
                marginBottom: 6,
              }}>
                {cycleCountdown.mode === 'start'
                  ? t('points.home.tournamentCountdown.startsEyebrow')
                  : t('points.home.tournamentCountdown.closesEyebrow')}
              </div>
              <div style={{
                fontFamily: 'var(--font-display)',
                fontSize: isMobile ? 20 : 24,
                lineHeight: 1.05,
                color: 'var(--text-primary)',
              }}>
                {displayCycle?.label || t('points.home.tournamentCountdown.title')}
              </div>
            </div>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(54px, 1fr))',
              gap: 8,
              minWidth: isMobile ? 0 : 296,
            }}>
              {[
                [cycleCountdown.parts.days, t('points.home.tournamentCountdown.days')],
                [cycleCountdown.parts.hours, t('points.home.tournamentCountdown.hours')],
                [cycleCountdown.parts.minutes, t('points.home.tournamentCountdown.minutes')],
                [cycleCountdown.parts.seconds, t('points.home.tournamentCountdown.seconds')],
              ].map(([value, label]) => (
                <div key={label} style={{
                  minHeight: 56,
                  display: 'grid',
                  placeItems: 'center',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  background: 'var(--surface0)',
                  padding: '8px 4px',
                }}>
                  <div style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 20,
                    color: 'var(--text-primary)',
                    lineHeight: 1,
                  }}>
                    {String(value).padStart(2, '0')}
                  </div>
                  <div style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 9,
                    color: 'var(--text-muted)',
                    textTransform: 'uppercase',
                    marginTop: 5,
                  }}>
                    {label}
                  </div>
                </div>
              ))}
            </div>
            <Link
              to="/torneo"
              className="filter-btn active"
              style={{
                justifySelf: isMobile ? 'stretch' : 'end',
                textAlign: 'center',
                textDecoration: 'none',
                padding: '10px 14px',
              }}
            >
              {t('points.home.tournamentCountdown.cta')}
            </Link>
          </div>
        </section>
      )}

      {/* ── Markets grid ──────────────────────────────────── */}
      <section id="market" style={{ padding: '36px 48px 60px', maxWidth: 1280, margin: '0 auto' }}>
        {((!loading && !error) || showResults) && (
          <div style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 16,
          }}>
            <button
              type="button"
              className={`filter-btn${trendingView === 'markets' && !comboOpen ? ' active' : ''}`}
              onClick={() => setTrendingView('markets')}
              style={{ fontSize: 11 }}
            >
              Mercados
            </button>
            {!onchain && !storefront && <button
              type="button"
              className={`filter-btn${comboOpen ? ' active' : ''}`}
              onClick={() => setComboOpen(true)}
              style={{ fontSize: 11 }}
            >
              Combinada
            </button>}
            {mapEnabled && <button
              type="button"
              className={`filter-btn${trendingView === 'map' && !comboOpen ? ' active' : ''}`}
              onClick={() => setTrendingView('map')}
              style={{ fontSize: 11 }}
            >
              Mapa
            </button>}
          </div>
        )}
        {!onchain && !storefront && <CombinadaMarketPickerDrawer
          open={comboOpen}
          onClose={() => setComboOpen(false)}
          legs={parlaySlip}
          stake={parlayStake}
          state={parlayState}
          rules={PARLAY_RULES_FALLBACK}
          lang={lang}
          authenticated={authenticated}
          onStakeChange={(value) => {
            setParlayStake(value);
            setParlayState(prev => ({ ...prev, error: null, message: null, quote: null }));
          }}
          onQuote={handleQuoteParlay}
          onSubmit={handleCreateParlay}
          onRemove={handleRemoveParlayLeg}
          onClear={handleClearParlaySlip}
          onOpenLogin={onOpenLogin}
          onAddLeg={handleAddParlayLeg}
        />}
        {gridLoading && <MarketGridSkeleton count={6} />}
        {gridError && (
          <div style={{
            textAlign: 'center',
            padding: 40,
            fontFamily: 'var(--font-mono)',
            fontSize: 13,
            color: 'var(--danger)',
            whiteSpace: 'pre-wrap',
          }}>
            {t('points.home.loadError')}
          </div>
        )}
        {trendingView === 'markets' && <PointsMarketSort />}
        {storefront && <WormCatalogUpdate lang={lang} timestamps={showingMap
          ? [weatherObservedAt] : [wormCatalog.observedAt, curateWorm ? featuredWorm?.observedAt : null]} />}
        {!gridLoading && !gridError && !showResults && (
          <div style={{
            textAlign: 'center',
            padding: 60,
            fontFamily: 'var(--font-mono)',
            fontSize: 13,
            color: 'var(--text-muted)',
          }}>
            {searchQuery
              ? t('points.home.emptySearch', { q: searchQuery })
              : t('points.home.empty')}
          </div>
        )}
        {showResults && (
          trendingView === 'map' ? (
            <NewsMapView
              items={mapNewsItems}
              markets={homeMapMarkets}
              activeRegion={mapRegion}
              onRegionChange={setMapRegion}
            />
          ) : (
            <div className="markets-grid">
              {browseCards.map(m => m.weatherCity
                ? <WormWeatherCityCard key={m.id} market={m} />
                : m.wormEventId
                  ? <WormEventCard key={m.id} market={m} />
                  : <PointsMarketCard key={m.id} market={m} userPosition={m.source === 'worm' ? undefined : positionByMarket[m.id]} />
              )}
            </div>
          )
        )}
        {trendingView === 'markets' && (
          <WormCatalogPager key={searchParams.toString()} catalogs={[wormCatalog]} />
        )}
      </section>

      {/* ── How it works ──────────────────────────────────── */}
      {!onchain && !storefront && <section id="how-it-works" className="points-home-info">
        <div className="section-header">
          <div className="section-title">{t('points.how.title')}</div>
        </div>

        <div className="steps-grid">
          {[
            { n: '01', tKey: 'points.how.step1.t', dKey: 'points.how.step1.d' },
            { n: '02', tKey: 'points.how.step2.t', dKey: 'points.how.step2.d' },
            { n: '03', tKey: 'points.how.step3.t', dKey: 'points.how.step3.d' },
          ].map(s => (
            <div key={s.n} className="step">
              <div className="step-num">{s.n}</div>
              <div className="step-title">{t(s.tKey)}</div>
              <p className="step-desc">{t(s.dKey)}</p>
            </div>
          ))}
        </div>
      </section>}

      {/* ── Partners ───────────────────────────────────────────
          Sits below "Cómo funciona" as the last section on home.
          Meant to build credibility — Turnkey powers the embedded
          wallet infra, Bitso is the LATAM exchange of reference, and
          MXNB is the peso-pegged stablecoin we'll eventually use for
          on-chain settlement. Logos are text badges for now to keep
          the build self-contained — can swap in SVG art later. */}
      {!storefront && (!onchain || showDyneroxPartner) && <section id="partners" className="points-home-info">
        <div className="section-header">
          <div className="section-title">{t('points.home.partners.title')}</div>
        </div>

        <div className={`points-partners-grid${showDyneroxPartner ? ' points-partners-grid--five' : ''}`}>
          {[
            { name: 'Turnkey',   href: 'https://turnkey.com', role: t('points.home.partners.turnkey.role'),   description: t('points.home.partners.turnkey.desc') },
            { name: 'Bitso',     href: 'https://bitso.com',   role: t('points.home.partners.bitso.role'),     description: t('points.home.partners.bitso.desc') },
            { name: 'MXNB',      href: 'https://mxnb.mx',     role: t('points.home.partners.mxnb.role'),      description: t('points.home.partners.mxnb.desc') },
            { name: 'Chainlink', href: 'https://chain.link',  role: t('points.home.partners.chainlink.role'), description: t('points.home.partners.chainlink.desc') },
            ...(showDyneroxPartner ? [{
              name: 'Dynerox', href: 'https://dynerox.com/',
              role: t('points.home.partners.dynerox.role'), description: t('points.home.partners.dynerox.desc'),
            }] : []),
          ].map(p => (
            <a
              key={p.name}
              href={p.href}
              target="_blank"
              rel="noopener noreferrer"
              className="points-partner"
            >
              <div className="points-partner-name">
                {p.name}
              </div>
              <div className="points-partner-role">
                {p.role}
              </div>
              <p className="points-partner-desc">
                {p.description}
              </p>
            </a>
          ))}
        </div>
      </section>}
    </>
  );
}

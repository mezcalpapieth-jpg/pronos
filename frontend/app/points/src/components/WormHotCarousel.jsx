import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useIsMobile } from '@app/lib/useIsMobile.js';
import { wormEventPath, wormMarketPath } from '@app/lib/wormRoutes.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { wormLastTradeReference } from '../lib/wormMarketDisplay.js';
import WormEventChart, { loadWormHistory, topWormMarketsByVolume, WORM_EVENT_LINE_COLORS } from './WormEventChart.jsx';
import { wormBinaryProbability } from '../lib/wormProbability.js';
import './WormHotCarousel.css';

// "En tendencia": the eight Worm events with the most traded notional in the last hour.
// Worm has no per-hour volume endpoint, so the ranking reads each candidate's 1h history
// (5m candles) and sums volume × close. Candidates come from the home catalog in its
// trending order, which is also the tiebreak and the fallback while history loads.
const SLIDE_MS = 8000;
const SLIDES = 8;
// Worm reads share a small per-minute budget: rank by each candidate's leading contract,
// using the same 24h history the slide chart reads, so the server cache serves both.
const CANDIDATE_EVENTS = 16;
const MARKETS_PER_EVENT = 1;
const CONCURRENCY = 2;

export function groupWormEvents(markets) {
  const events = new Map();
  for (const market of markets) {
    if (!market?.id || market.state === 'resolved') continue;
    const key = market.eventId || market.id;
    if (!events.has(key)) events.set(key, { key, eventId: market.eventId ?? null, markets: [] });
    events.get(key).markets.push(market);
  }
  return [...events.values()];
}

// Hour and day notional plus how far the price moved (in points) over the day.
export function wormHotMetrics(history) {
  const candles = Array.isArray(history?.candles) ? history.candles : [];
  const now = Date.now() / 1000;
  let hour = 0;
  let day = 0;
  let low = Infinity;
  let high = -Infinity;
  for (const candle of candles) {
    const price = candle.isYes === false ? 1 - candle.close : candle.close;
    if (!Number.isFinite(price)) continue;
    const notional = (Number(candle.volumeShares) || 0) * price;
    day += notional;
    if (candle.t >= now - 3600 - 1800) hour += notional;
    low = Math.min(low, price);
    high = Math.max(high, price);
  }
  return { hour, day, move: Number.isFinite(high - low) ? (high - low) * 100 : 0 };
}

// Mix of activity and movement: average rank on last-hour volume, 24h volume and
// 24h price range, so a busy market and a fast-moving one both get a slot.
export function rankWormHotEvents(events) {
  const rankOf = key => {
    const sorted = [...events].sort((a, b) => b[key] - a[key]);
    return new Map(sorted.map((event, index) => [event.key, events.length > 1 ? index / (events.length - 1) : 0]));
  };
  const hour = rankOf('hourVolume');
  const day = rankOf('dayVolume');
  const move = rankOf('move');
  return [...events].sort((a, b) => {
    const score = event => 0.35 * hour.get(event.key) + 0.25 * day.get(event.key) + 0.4 * move.get(event.key);
    return score(a) - score(b) || a.index - b.index;
  });
}

export function lastHourNotional(history) {
  const candles = Array.isArray(history?.candles) ? history.candles : [];
  const since = Date.now() / 1000 - 3600;
  return candles.reduce((sum, candle) => {
    if (!(candle.t >= since - 1800)) return sum;
    const price = candle.isYes === false ? 1 - candle.close : candle.close;
    return sum + (Number(candle.volumeShares) || 0) * (Number.isFinite(price) ? price : 0);
  }, 0);
}

async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      try { results[index] = await task(items[index]); } catch { results[index] = null; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export default function WormHotCarousel({ markets, lang }) {
  const en = lang === 'en';
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const candidates = useMemo(() => groupWormEvents(markets ?? []).slice(0, CANDIDATE_EVENTS), [markets]);
  const candidateKey = candidates.map(event => event.key).join('|');
  const [hourly, setHourly] = useState(null);

  useEffect(() => {
    if (!candidates.length) return undefined;
    const controller = new AbortController();
    const ids = candidates.flatMap(event => event.markets.slice(0, MARKETS_PER_EVENT).map(market => market.id));
    mapLimited(ids, CONCURRENCY, id => loadWormHistory(id, '24h', controller.signal))
      .then(histories => {
        if (controller.signal.aborted) return;
        const metrics = new Map(ids.map((id, index) => [id, wormHotMetrics(histories[index])]));
        setHourly({ key: candidateKey, metrics });
      });
    return () => controller.abort();
    // candidateKey captures the candidate set; the array identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateKey]);

  const current = hourly?.key === candidateKey ? hourly : null;
  const slides = useMemo(() => {
    const rows = candidates.map((event, index) => {
      const sum = key => event.markets.reduce((total, market) => total + (current?.metrics.get(market.id)?.[key] ?? 0), 0);
      const move = Math.max(0, ...event.markets.map(market => current?.metrics.get(market.id)?.move ?? 0));
      return { ...event, index, hourVolume: sum('hour'), dayVolume: sum('day'), move };
    });
    if (!current) return rows.slice(0, SLIDES);
    // Quiet events (no trades and a flat price all day) only fill in when there are too few active ones.
    const active = rows.filter(row => row.dayVolume > 0 || row.move >= 0.5);
    const quiet = rows.filter(row => !active.includes(row));
    return [...rankWormHotEvents(active), ...quiet].slice(0, SLIDES);
  }, [candidates, current]);

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef(null);
  const count = slides.length;
  // The home list carries one contract per event; the visible slide loads the whole event
  // so the card shows the event's title and its leading options, Polymarket style.
  const [fullEvents, setFullEvents] = useState(() => new Map());
  const activeEventId = slides[index]?.eventId;
  const activeEventKey = `${lang}:${activeEventId}`;
  useEffect(() => {
    if (!activeEventId || fullEvents.has(activeEventKey)) return undefined;
    const controller = new AbortController();
    wormClient.event(activeEventId, { lang, signal: controller.signal })
      .then(detail => {
        if (!controller.signal.aborted) setFullEvents(map => new Map(map).set(activeEventKey, detail));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [activeEventId, activeEventKey, fullEvents, lang]);
  const go = next => setIndex(((next % count) + count) % count);
  useEffect(() => { if (index >= count) setIndex(0); }, [count, index]);
  useEffect(() => {
    if (paused || count < 2) return undefined;
    const timer = window.setTimeout(() => setIndex(current => (current + 1) % count), SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [paused, count, index]);

  if (!count) return null;
  const pathFor = event => (event.eventId ? wormEventPath(event.eventId) : wormMarketPath(event.markets[0].id));
  // Leading options first: order an event's contracts by their current chance.
  const chances = markets => new Map(markets.map(market => [market.id, wormLastTradeReference(market, 'yes')?.price ?? -1]));

  return (
    <section
      className="points-activity worm-hot"
      aria-roledescription="carousel"
      aria-label={en ? 'Trending markets' : 'Mercados en tendencia'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      style={{ padding: isMobile ? '24px 16px 8px' : '32px 48px 8px' }}
    >
      <div className="worm-hot-head">
        <div>
          <div className="section-eyebrow" style={{ marginBottom: 4 }}>
            {en ? 'Volume and movement' : 'Volumen y movimiento'}
          </div>
          <div className="worm-hot-title" style={{ fontSize: isMobile ? 26 : 32 }}>
            {en ? 'Trending' : 'En tendencia'}
          </div>
        </div>
        <div className="worm-hot-nav">
          <span className="worm-hot-count">
            {String(index + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
          </span>
          <button type="button" className="worm-hot-arrow" aria-label={en ? 'Previous' : 'Anterior'} onClick={() => go(index - 1)}>
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <button type="button" className="worm-hot-arrow" aria-label={en ? 'Next' : 'Siguiente'} onClick={() => go(index + 1)}>
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </div>
      </div>

      <div
        className="points-activity-viewport"
        onTouchStart={e => { touchStartX.current = e.touches[0].clientX; setPaused(true); }}
        onTouchEnd={e => {
          const start = touchStartX.current;
          touchStartX.current = null;
          setPaused(false);
          if (start === null) return;
          const dx = e.changedTouches[0].clientX - start;
          if (Math.abs(dx) > 45) go(index + (dx < 0 ? 1 : -1));
        }}
      >
        <div className="points-activity-stack">
          {slides.map((event, i) => {
            const isActive = i === index;
            const full = fullEvents.get(`${lang}:${event.eventId}`);
            const openMarkets = full?.markets?.filter(market => market.state !== 'resolved');
            const eventMarkets = openMarkets?.length ? openMarkets : event.markets;
            const order = chances(eventMarkets);
            const lead = localizeWormMarket(event.markets[0], lang);
            const title = (lang === 'es' ? full?.localizedTitle : null) || full?.title || lead.eventTitle || lead.title;
            const logo = event.markets[0].eventThumbnail || event.markets[0].eventLogo || event.markets[0].logo;
            const path = pathFor(event);
            return (
              <div
                key={event.key}
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} / ${count}`}
                aria-hidden={!isActive}
                inert={isActive ? undefined : ''}
                className="points-activity-slide"
              >
                <article className="worm-hot-slide" data-worm-hot-slide={event.key}>
                  <button type="button" className="worm-hot-identity" tabIndex={isActive ? 0 : -1} onClick={() => navigate(path)}>
                    {logo && <img src={logo} alt="" loading="lazy" />}
                    <span className="worm-hot-rank">#{i + 1}</span>
                    <h3>{title}</h3>
                  </button>
                  <ul className="worm-hot-options">
                    {topWormMarketsByVolume(eventMarkets, order).map((market, index) => {
                      const probability = wormBinaryProbability(null, market);
                      return (
                        <li key={market.id}>
                          <span className="worm-event-chart-dot" style={{ background: WORM_EVENT_LINE_COLORS[index] }} />
                          <span>{localizeWormMarket(market, lang).title}</span>
                          <strong>{probability ? `${Math.round(probability.yes * 100)}%` : '—'}</strong>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="worm-hot-chart">
                    {/* Only the visible slide loads history, so eight charts never fetch at once. */}
                    {isActive && (
                      <WormEventChart
                        markets={eventMarkets}
                        volumes={order}
                        lang={lang}
                        height={isMobile ? 180 : 220}
                        initialRange="24h"
                        showRanges={false}
                        fitDomain
                        seed={event.key}
                      />
                    )}
                  </div>
                  <footer className="worm-hot-footer">
                    <span>
                      {event.dayVolume > 0 && <>{en ? 'Vol 24h' : 'Vol 24 h'} <strong>${money.format(event.dayVolume)}</strong>{' · '}</>}
                      {event.hourVolume > 0 && <>{en ? '1h' : '1 h'} <strong>${money.format(event.hourVolume)}</strong>{' · '}</>}
                      {event.move >= 1 && <>{en ? 'Moved' : 'Movió'} <strong>{Math.round(event.move)} pts</strong>{' · '}</>}
                      {eventMarkets.length} {en ? (eventMarkets.length === 1 ? 'market' : 'markets') : (eventMarkets.length === 1 ? 'mercado' : 'mercados')}
                    </span>
                    <button type="button" className="points-activity-open" tabIndex={isActive ? 0 : -1} onClick={() => navigate(path)}>
                      {en ? 'Open' : 'Abrir'} <ArrowRight aria-hidden="true" size={14} />
                    </button>
                  </footer>
                </article>
              </div>
            );
          })}
        </div>
      </div>

      <div className="worm-hot-dots">
        {slides.map((event, i) => (
          <button
            key={event.key}
            type="button"
            aria-label={`${en ? 'Go to' : 'Ir a'} ${i + 1}`}
            aria-current={i === index}
            onClick={() => go(i)}
            className={i === index ? 'is-active' : undefined}
          />
        ))}
      </div>
    </section>
  );
}

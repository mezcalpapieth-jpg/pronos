import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useIsMobile } from '@app/lib/useIsMobile.js';
import { wormEventPath, wormMarketPath } from '@app/lib/wormRoutes.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import WormEventChart from './WormEventChart.jsx';
import './WormHotCarousel.css';

// "En tendencia": the eight Worm events with the most traded notional in the last hour.
// Worm has no per-hour volume endpoint, so the ranking reads each candidate's 1h history
// (5m candles) and sums volume × close. Candidates come from the home catalog in its
// trending order, which is also the tiebreak and the fallback while history loads.
const SLIDE_MS = 8000;
const SLIDES = 8;
const CANDIDATE_EVENTS = 16;
const MARKETS_PER_EVENT = 3;
const CONCURRENCY = 6;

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

export function lastHourNotional(history) {
  const candles = Array.isArray(history?.candles) ? history.candles : [];
  const since = Date.now() / 1000 - 3600;
  return candles.reduce((sum, candle) => {
    if (!(candle.t >= since - 300)) return sum;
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
    mapLimited(ids, CONCURRENCY, id => wormClient.history(id, { range: '1h', includeWindow: true, signal: controller.signal }))
      .then(histories => {
        if (controller.signal.aborted) return;
        const volumes = new Map(ids.map((id, index) => [id, lastHourNotional(histories[index])]));
        setHourly({ key: candidateKey, volumes });
      });
    return () => controller.abort();
    // candidateKey captures the candidate set; the array identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateKey]);

  const volumes = hourly?.key === candidateKey ? hourly.volumes : null;
  const slides = useMemo(() => candidates
    .map((event, index) => ({
      ...event,
      index,
      hourVolume: volumes ? event.markets.reduce((sum, market) => sum + (volumes.get(market.id) ?? 0), 0) : 0,
    }))
    .sort((a, b) => b.hourVolume - a.hourVolume || a.index - b.index)
    .slice(0, SLIDES), [candidates, volumes]);

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef(null);
  const count = slides.length;
  const go = next => setIndex(((next % count) + count) % count);
  useEffect(() => { if (index >= count) setIndex(0); }, [count, index]);
  useEffect(() => {
    if (paused || count < 2) return undefined;
    const timer = window.setTimeout(() => setIndex(current => (current + 1) % count), SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [paused, count, index]);

  if (!count) return null;
  const pathFor = event => (event.eventId && event.markets.length > 1
    ? wormEventPath(event.eventId) : wormMarketPath(event.markets[0].id));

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
            {en ? 'Most volume · last hour' : 'Más volumen · última hora'}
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
            const lead = localizeWormMarket(event.markets[0], lang);
            const title = (event.markets.length > 1 ? lead.eventTitle : lead.title) || lead.title;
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
                  <div className="worm-hot-chart">
                    {/* Only the visible slide loads history, so eight charts never fetch at once. */}
                    {isActive && (
                      <WormEventChart
                        markets={event.markets}
                        volumes={volumes}
                        lang={lang}
                        height={isMobile ? 180 : 220}
                        initialRange="24h"
                        showRanges={false}
                        seed={event.key}
                      />
                    )}
                  </div>
                  <footer className="worm-hot-footer">
                    <span>
                      {en ? 'Vol 1h' : 'Vol 1 h'} <strong>${money.format(event.hourVolume)}</strong>
                      {' · '}{event.markets.length} {en ? (event.markets.length === 1 ? 'market' : 'markets') : (event.markets.length === 1 ? 'mercado' : 'mercados')}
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

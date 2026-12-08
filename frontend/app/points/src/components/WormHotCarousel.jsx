import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useIsMobile } from '@app/lib/useIsMobile.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { wormHotChartMarkets } from '../lib/wormHotSlides.js';
import WormEventChart from './WormEventChart.jsx';
import WormMarketArtwork from './WormMarketArtwork.jsx';
import './WormHotCarousel.css';

export default function WormHotCarousel({ slides, lang }) {
  const en = lang === 'en';
  const mobile = useIsMobile();
  const [selected, setSelected] = useState(null);
  const [details, setDetails] = useState(() => new Map());
  const touchStart = useRef(null);
  const index = Math.max(0, slides.findIndex(slide => slide.key === selected));
  const active = slides[index];
  const eventId = active?.eventId;
  const detailKey = eventId ? `${lang}:${eventId}` : null;
  const detail = details.get(detailKey);
  const waitingForParent = Boolean(eventId && detail === undefined);
  const markets = useMemo(() => (
    active && !waitingForParent ? wormHotChartMarkets(active, detail) : []
  ), [active, detail, waitingForParent]);

  useEffect(() => {
    if (!eventId || details.has(detailKey)) return undefined;
    const controller = new AbortController();
    const publish = value => {
      if (!controller.signal.aborted) setDetails(previous => new Map(previous).set(detailKey, value));
    };
    wormClient.event(eventId, { lang, signal: controller.signal }).then(publish, () => publish(null));
    return () => controller.abort();
  }, [eventId, detailKey, details, lang]);

  if (!active) return null;
  const count = slides.length;
  const go = next => setSelected(slides[(next + count) % count].key);
  const title = detail?.localizedTitle || active.title;
  const viewLabel = eventId ? (en ? 'View event' : 'Ver evento') : (en ? 'View market' : 'Ver mercado');

  return (
    <section className="worm-hot points-activity"
      aria-roledescription={en ? 'carousel' : 'carrusel'} aria-labelledby="worm-hot-title">
      <header className="worm-hot-head">
        <h2 id="worm-hot-title">{en ? 'Trending' : 'En tendencia'}</h2>
        {count > 1 && <div className="worm-hot-nav">
          <span className="worm-hot-count" aria-live="polite">{index + 1} / {count}</span>
          <button type="button" className="worm-hot-arrow" aria-label={en ? 'Previous' : 'Anterior'} onClick={() => go(index - 1)}>
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <button type="button" className="worm-hot-arrow" aria-label={en ? 'Next' : 'Siguiente'} onClick={() => go(index + 1)}>
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </div>}
      </header>
      <article className="worm-hot-slide points-activity-viewport" data-worm-hot-slide={active.key}
        onTouchStart={event => {
          touchStart.current = event.touches.length === 1 ? event.touches[0].clientX : null;
        }}
        onTouchCancel={() => { touchStart.current = null; }}
        onTouchEnd={event => {
          const start = touchStart.current;
          touchStart.current = null;
          if (start == null || count < 2) return;
          const movement = event.changedTouches[0].clientX - start;
          if (Math.abs(movement) > 45) go(index + (movement < 0 ? 1 : -1));
        }}>
        <Link className="worm-hot-identity" to={active.path} state={{ from: '/' }}>
          <WormMarketArtwork key={active.key} market={active.artwork} lang={lang} />
          <h3>{title}</h3>
        </Link>
        {markets.length > 0 ? (
          <WormEventChart key={active.key} markets={markets} lang={lang} height={mobile ? 180 : 220}
            initialRange="24h" showRanges={false} fitDomain />
        ) : (
          <p className="worm-hot-status" role="status">{waitingForParent
            ? (en ? 'Loading odds history…' : 'Cargando historial…')
            : (en ? 'No price history for this period.' : 'Sin historial de precios para este periodo.')}</p>
        )}
        <footer className="worm-hot-footer">
          <Link className="points-activity-open" to={active.path} state={{ from: '/' }}>
            {viewLabel} <ArrowRight aria-hidden="true" size={14} />
          </Link>
        </footer>
      </article>
      {count > 1 && <div className="worm-hot-dots">
        {slides.map((slide, position) => (
          <button key={slide.key} type="button" aria-label={`${en ? 'Go to' : 'Ir a'} ${slide.title}`}
            aria-current={position === index ? 'true' : undefined} onClick={() => go(position)} />
        ))}
      </div>}
    </section>
  );
}

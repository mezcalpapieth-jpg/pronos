import React, { useEffect, useMemo, useState } from 'react';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import PointsTicker from '../components/PointsTicker.jsx';
import { wormClient } from '../lib/useWormCatalog.js';
import './PointsWormStream.css';

const STALE_AFTER_MS = 180_000;
const FEED_POLL_MS = 60_000;
const ON_AIR_POLL_MS = 10_000;
const FRESHNESS_CHECK_MS = 2_000;
const HISTORY_GAP_SECONDS = 3_600;

const percent = new Intl.NumberFormat('es-MX', { style: 'percent', maximumFractionDigits: 2 });
const points = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const usdc = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });
const venueNames = {
  worm: 'Worm',
  polymarket: 'Polymarket',
  kalshi: 'Kalshi',
  hyperliquid: 'Hyperliquid',
  betdex: 'BetDEX',
};

function useStreamFeed() {
  const [feed, setFeed] = useState(null);
  const [onAir, setOnAir] = useState(null);
  const [pending, setPending] = useState(true);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;

    function poll(read, apply, interval, settled) {
      let timeout;
      async function refresh() {
        try {
          const value = await read();
          if (!signal.aborted) apply(value);
        } catch {
          // A temporary outage can keep the last reading until its timestamp expires.
        } finally {
          if (!signal.aborted) {
            settled?.();
            timeout = window.setTimeout(refresh, interval);
          }
        }
      }
      refresh();
      return () => window.clearTimeout(timeout);
    }

    const stopFeed = poll(() => wormClient.stream({ signal }), setFeed, FEED_POLL_MS, () => setPending(false));
    const stopOnAir = poll(
      () => wormClient.stream({ only: 'onair', signal }),
      data => setOnAir(data.onAir),
      ON_AIR_POLL_MS,
    );
    const clock = window.setInterval(() => setNow(Date.now()), FRESHNESS_CHECK_MS);
    return () => {
      request.abort();
      stopFeed();
      stopOnAir();
      window.clearInterval(clock);
    };
  }, []);

  return { feed, onAir: onAir ?? feed?.onAir, now, pending };
}

function marketReading(snapshot, now) {
  const observedAt = Date.parse(snapshot?.observedAt);
  if (!Number.isFinite(observedAt) || now - observedAt > STALE_AFTER_MS) {
    return { fresh: false, midpoint: null, status: 'Sin datos' };
  }
  if (snapshot.state !== 'open') return { fresh: true, midpoint: null, status: 'Mercado cerrado' };
  if (snapshot.price?.quality !== 'ok' || !Number.isFinite(snapshot.price.mid)) {
    return { fresh: true, midpoint: null, status: 'Sin liquidez suficiente' };
  }
  return {
    fresh: true,
    midpoint: snapshot.price.mid,
    status: snapshot.liquidity?.sufficient ? '' : 'Poca liquidez',
  };
}

const formatPoints = value => Number.isFinite(value) ? `${points.format(value)} p. p.` : 'Sin datos';
const formatDepth = value => Number.isFinite(value) ? `${usdc.format(value)} USDC` : 'Sin datos';

function StreamMarket({ entry, reading, pending }) {
  const snapshot = reading.fresh ? entry?.snapshot : null;
  const history = snapshot?.sparkline;
  const series = useMemo(() => history?.length >= 2 ? [{
    key: 'yes', label: 'Sí · Cierre', color: 'var(--green)', data: history,
  }] : [], [history]);
  const venue = venueNames[snapshot?.venue];
  const { midpoint, status } = reading;
  const liquidity = snapshot?.liquidity;
  const bookLabel = liquidity?.scope === 'primary_venue' && venue
    ? `Libro principal de ${venue} · Fuente Worm`
    : 'Libro de Worm';
  const movement = midpoint === null ? null : snapshot?.movement;
  return (
    <article className="worm-stream-market" aria-labelledby="worm-stream-market-title" data-market-id={entry?.marketId} data-fresh={reading.fresh}>
      <div className="worm-stream-market-info">
        <p className="worm-stream-eyebrow">Según Pronos</p>
        <h1 id="worm-stream-market-title">{entry?.label ?? 'Mercados'}</h1>
        {midpoint !== null && (
          <div className="worm-stream-quote">
            <strong>{percent.format(midpoint)}</strong>
            <span>Precio medio · Sí</span>
          </div>
        )}
        {status && <p className="worm-stream-status">{pending ? 'Cargando mercados' : status}</p>}
        {snapshot && (
          <>
            <dl className="worm-stream-stats">
              <div><dt>Cambio 24 h</dt><dd>{formatPoints(movement?.change24hPoints)}</dd></div>
              <div><dt>Cambio 7 días</dt><dd>{formatPoints(movement?.change7dPoints)}</dd></div>
              {liquidity && (
                <div className="worm-stream-depth">
                  <dt>Liquidez ±{liquidity.bandPoints} p. p.</dt>
                  <dd>{formatDepth(liquidity.bidUsdc)} en compra<br />{formatDepth(liquidity.askUsdc)} en venta</dd>
                  {liquidity.depthLimited && <dd className="worm-stream-muted">Profundidad parcial</dd>}
                </div>
              )}
            </dl>
            <p className="worm-stream-attribution">{bookLabel}</p>
          </>
        )}
      </div>
      {snapshot && (
        <div className="worm-stream-chart">
          <h2>Historial de 7 días</h2>
          {series.length > 0 ? (
            <MultiSparkline
              series={series}
              height={120}
              showActivity={false}
              maxGapSeconds={HISTORY_GAP_SECONDS}
              domainMin={0}
              domainMax={100}
              timeZone="America/Mexico_City"
            />
          ) : <p className="worm-stream-muted">Historial insuficiente</p>}
        </div>
      )}
    </article>
  );
}

function StreamBoard({ markets }) {
  const rankings = markets
    .filter(({ snapshot, reading }) => reading.midpoint !== null
      && snapshot.liquidity?.sufficient && Number.isFinite(snapshot.movement?.change7dPoints))
    .map(({ marketId, label, snapshot }) => ({ marketId, label, change: snapshot.movement.change7dPoints }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 5);
  if (!rankings.length) return null;

  return (
    <aside className="worm-stream-board" aria-labelledby="worm-stream-board-title">
      <h2 id="worm-stream-board-title">El Tablero</h2>
      <p className="worm-stream-muted">Mayor movimiento en 7 días</p>
      <ol>
        {rankings.map(({ marketId, label, change }) => (
          <li key={marketId}>
            <span>{label}</span>
            <strong className={change < 0 ? 'worm-stream-down' : 'worm-stream-up'}>{formatPoints(change)}</strong>
          </li>
        ))}
      </ol>
    </aside>
  );
}

export default function PointsWormStream() {
  const { feed, onAir, now, pending } = useStreamFeed();
  const markets = (feed?.markets ?? []).map(entry => ({ ...entry, reading: marketReading(entry.snapshot, now) }));
  const current = markets.find(entry => entry.marketId === onAir?.marketId);
  const currentReading = current?.reading ?? marketReading(null, now);
  const ticker = markets.map(({ label, reading }) => ({
    label,
    val: reading.midpoint === null ? reading.status
      : [percent.format(reading.midpoint), reading.status].filter(Boolean).join(' · '),
    green: reading.midpoint !== null,
  }));
  // Keep each half of the 1920px ticker filled even if some markets fail.
  const sequence = ticker.length ? Array.from({ length: Math.ceil(6 / ticker.length) }, () => ticker).flat() : [];
  const track = [...sequence, ...sequence];
  const badge = currentReading.fresh ? 'Worm' : 'Sin datos';

  return (
    <main className="worm-stream-overlay" aria-label="Según Pronos" data-fresh={currentReading.fresh}>
      <div className="worm-stream-panels">
        <StreamMarket key={current?.marketId} entry={current} reading={currentReading} pending={pending} />
        <StreamBoard markets={markets} />
      </div>
      <PointsTicker items={track} badge={badge} />
    </main>
  );
}

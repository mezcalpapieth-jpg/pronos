import React, { useEffect, useMemo, useState } from 'react';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import { WORM_HISTORY_RANGES } from '../../../../shared/worm-history.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormLastTradeReference } from '../lib/wormMarketDisplay.js';
import { Tabs } from '../ui/index.jsx';
import WormTradeTicker from './WormTradeTicker.jsx';
import './WormEventChart.css';

// One line per contract, Polymarket style: the event's highest-volume contracts.
export const WORM_EVENT_LINE_COLORS = ['#2E7CF6', '#5DA9F6', '#F5C518', '#F97316'];
const CHART_TIME_ZONE = 'America/Mexico_City';

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

// Worm reads share a per-minute budget. A rate-limited chart waits and asks again
// instead of showing an empty chart.
export async function loadWormHistory(id, range, signal, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await wormClient.history(id, { range, includeWindow: true, signal });
    } catch (error) {
      const limited = ['worm_rate_limited', 'worm_read_pending', 'worm_store_unavailable'].includes(error?.code);
      if (!limited || attempt >= attempts || signal.aborted) throw error;
      await sleep(Math.min(Math.max(error.retryAfterMs ?? 3000, 1000), 20_000), signal);
    }
  }
}

export function topWormMarketsByVolume(markets, volumes, limit = 4) {
  const open = markets.filter(market => market.state !== 'resolved');
  const pool = open.length ? open : markets;
  return pool
    .map((market, index) => ({ market, index, volume: volumes?.get(market.id) ?? -1 }))
    .sort((a, b) => b.volume - a.volume || a.index - b.index)
    .slice(0, limit)
    .map(entry => entry.market);
}

export default function WormEventChart({ markets, volumes, lang, height = 240, initialRange = '7d', showRanges = true, seed = '', fitDomain = false }) {
  const en = lang === 'en';
  const [range, setRange] = useState(initialRange);
  const top = useMemo(() => topWormMarketsByVolume(markets, volumes), [markets, volumes]);
  const ids = top.map(market => market.id).join(',');
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!ids) return undefined;
    const controller = new AbortController();
    const list = ids.split(',');
    const histories = list.map(() => ({ status: 'pending' }));
    const publish = () => { if (!controller.signal.aborted) setResult({ key: ids + range, histories: [...histories] }); };
    list.forEach((id, index) => {
      loadWormHistory(id, range, controller.signal).then(value => {
        histories[index] = { status: 'fulfilled', value };
      }, reason => {
        histories[index] = { status: 'rejected', reason };
      }).finally(publish);
    });
    return () => controller.abort();
  }, [ids, range]);

  const active = result?.key === ids + range ? result : null;
  const settled = active?.histories.every(entry => entry.status !== 'pending');
  const intervalSeconds = WORM_HISTORY_RANGES[range].intervalSeconds;
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 1 });
  const span = WORM_HISTORY_RANGES[range];
  const nowSeconds = Math.floor(Date.now() / 1000);
  const loaded = active?.histories.find(entry => entry.status === 'fulfilled')?.value;
  const frame = loaded ?? { startTime: nowSeconds - span.seconds, endTime: nowSeconds };
  const legend = top.map((market, index) => {
    const entry = active?.histories[index];
    const history = entry?.status === 'fulfilled' ? entry.value : null;
    const yes = history?.series.find(line => line.key === 'yes');
    let data = (yes?.data ?? []).map(point => ({ ...point, t: point.t + intervalSeconds }))
      .filter(point => point.t <= frame.endTime);
    const reference = wormLastTradeReference(market, 'yes');
    const current = data.length ? data.at(-1).p : reference ? reference.price * 100 : null;
    // Worm only emits a candle when the market trades, so carry the last price to the right edge
    // (and draw a flat line for a quiet market) rather than leaving the chart empty.
    if (entry && entry.status !== 'pending' && current != null) {
      if (!data.length) data = [{ t: frame.startTime, p: current }];
      if (data.at(-1).t < frame.endTime) data = [...data, { t: frame.endTime, p: data.at(-1).p }];
    }
    return { key: market.id, label: localizeWormMarket(market, lang).title, color: WORM_EVENT_LINE_COLORS[index], data, current };
  });
  const lines = legend.filter(line => line.data.length > 1);
  // The carousel zooms the axis to the data so small moves are visible; pages keep 0–100.
  let domainMin = 0;
  let domainMax = 100;
  if (fitDomain && lines.length) {
    const values = lines.flatMap(line => line.data.map(point => point.p));
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = Math.max(2, (high - low) * 0.15);
    domainMin = Math.max(0, Math.floor(low - pad));
    domainMax = Math.min(100, Math.ceil(high + pad));
  }

  return (
    <div className="worm-event-chart" aria-busy={!settled}>
      {legend.length > 0 && (
        <ul className="worm-event-chart-legend">
          {legend.map(line => (
            <li key={line.key}>
              <span className="worm-event-chart-dot" style={{ background: line.color }} />
              <span>{line.label}</span>
              <strong>{line.current == null ? '—' : percent.format(line.current / 100)}</strong>
            </li>
          ))}
        </ul>
      )}
      <div className="worm-event-chart-plot" style={{ minHeight: height }}>
        {lines.length > 0 ? <>
          <WormTradeTicker series={lines} seed={seed || ids} />
          <MultiSparkline
            series={lines.map(({ key, label, color, data }) => ({ key, label, color, data }))}
            height={height} strokeWidth={1.5} domainMin={domainMin} domainMax={domainMax}
            showActivity={false} showLegend={false} formatValue={value => percent.format(value / 100)}
            inspectionLabel={en ? 'Odds history. Use the arrow keys to inspect prices.' : 'Historial de probabilidades. Usa las flechas para consultar los precios.'}
            timeZone={CHART_TIME_ZONE} timeMin={frame.startTime} timeMax={frame.endTime}
          />
        </> : (
          <p className="worm-event-chart-status" role="status">
            {!settled ? (en ? 'Loading odds history…' : 'Cargando historial…')
              : (en ? 'No price history for this period.' : 'Sin historial de precios para este periodo.')}
          </p>
        )}
      </div>
      {showRanges && <div className="worm-event-chart-footer">
        <Tabs label={en ? 'Time range' : 'Periodo'} value={range} onChange={setRange}
          options={Object.entries(WORM_HISTORY_RANGES).map(([value, { label }]) => ({ value, label: en ? label.en : label.es }))} />
      </div>}
    </div>
  );
}

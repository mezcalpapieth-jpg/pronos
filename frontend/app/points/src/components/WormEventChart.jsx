import React, { useEffect, useMemo, useState } from 'react';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import { WORM_HISTORY_RANGES } from '../../../../shared/worm-history.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { wormLastTradeReference } from '../lib/wormCardQuoteDisplay.js';
import { loadWormHistory, wormCandleCloses } from '../lib/wormChartHistory.js';
import { wormOutcomeOptions } from '../lib/wormOutcomePreview.js';
import { Tabs } from '../ui/index.jsx';
import './WormEventChart.css';

export const WORM_EVENT_LINE_COLORS = ['#2E7CF6', '#B179F2', '#F5C518', '#F97316'];

export function topWormMarketsByVolume(markets, volumes, limit = 4) {
  const open = markets.filter(market => market.state === 'open');
  return [...(open.length ? open : markets)]
    .sort((a, b) => (volumes?.get(b.id) ?? -1) - (volumes?.get(a.id) ?? -1))
    .slice(0, limit);
}

export default function WormEventChart({ markets, volumes, lang, height = 240, initialRange = '7d', showRanges = true, fitDomain = false }) {
  const en = lang === 'en';
  const [range, setRange] = useState(initialRange);
  const [result, setResult] = useState(null);
  const top = useMemo(() => topWormMarketsByVolume(markets, volumes), [markets, volumes]);
  const ids = top.map(market => market.id).sort().join(',');
  const key = `${range}:${ids}`;

  useEffect(() => {
    if (!ids) return undefined;
    const controller = new AbortController();
    const histories = new Map();
    async function read(id) {
      try {
        const history = await loadWormHistory(id, range, controller.signal);
        histories.set(id, { history });
      } catch {
        histories.set(id, { failed: true });
      }
      if (!controller.signal.aborted) setResult({ key, histories: new Map(histories) });
    }
    ids.split(',').forEach(read);
    return () => controller.abort();
  }, [ids, key, range]);

  const histories = result?.key === key ? result.histories : null;
  const busy = top.length > (histories?.size ?? 0);
  const failed = [...(histories?.values() ?? [])].some(entry => entry.failed);
  const endTime = Math.max(0, ...[...(histories?.values() ?? [])].map(entry => entry.history?.endTime ?? 0));
  const startTime = endTime - WORM_HISTORY_RANGES[range].seconds;
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 1 });
  const formatPrice = value => percent.format(value / 100);
  const legend = top.map((market, index) => {
    const history = histories?.get(market.id)?.history;
    const closes = wormCandleCloses(history, 'yes', range);
    const reference = wormLastTradeReference(market.lastTradePrice, 'yes');
    // Keep an observed prior close at the edge when cached windows differ.
    const previous = closes.findLast(point => point.t <= startTime);
    const data = closes.filter(point => point.t > startTime);
    if (previous) data.unshift({ ...previous, t: startTime });
    const localized = localizeWormMarket(market, lang);
    const [yes] = wormOutcomeOptions(localized, lang);
    return {
      key: market.id, label: yes.named ? `${localized.title} · ${yes.label}` : localized.title,
      color: WORM_EVENT_LINE_COLORS[index], data,
      current: closes.at(-1)?.p ?? (reference ? reference.price * 100 : null),
    };
  });
  const lines = legend.filter(line => line.data.length > 0);
  const values = fitDomain ? lines.flatMap(line => line.data.map(point => point.p)) : [];
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 100;
  const pad = Math.max(2, (high - low) * 0.15);

  return (
    <div className="worm-event-chart" aria-busy={busy}>
      <ul className="worm-event-chart-legend">
        {legend.map(line => (
          <li key={line.key}>
            <span className="worm-event-chart-dot" style={{ background: line.color }} />
            <span>{line.label}</span>
            <strong>{line.current == null ? '—' : formatPrice(line.current)}</strong>
          </li>
        ))}
      </ul>
      <div className="worm-event-chart-plot" style={{ minHeight: height }}>
        {lines.length > 0 ? (
          <MultiSparkline series={lines} height={height} strokeWidth={1.5}
            domainMin={Math.max(0, Math.floor(low - pad))} domainMax={Math.min(100, Math.ceil(high + pad))}
            showActivity={false} showLegend={false} formatValue={formatPrice}
            inspectionLabel={en ? 'Odds history. Use the arrow keys to inspect prices.' : 'Historial de probabilidades. Usa las flechas para consultar los precios.'}
            timeZone="America/Mexico_City" timeMin={startTime} timeMax={endTime} />
        ) : (
          <p className="worm-event-chart-status" role="status">
            {busy ? (en ? 'Loading odds history…' : 'Cargando historial…')
              : failed ? (en ? 'Worm history is temporarily unavailable.' : 'El historial de Worm no está disponible por ahora.')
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

import React, { useEffect, useMemo, useState } from 'react';
import MultiSparkline from '@app/components/MultiSparkline.jsx';
import { WORM_HISTORY_RANGES } from '../../../../shared/worm-history.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { localizeWormMarket } from '../lib/wormDiscovery.js';
import { Tabs } from '../ui/index.jsx';
import WormTradeTicker from './WormTradeTicker.jsx';
import './WormEventChart.css';

// One line per contract, Polymarket style: the event's highest-volume contracts.
export const WORM_EVENT_LINE_COLORS = ['#2E7CF6', '#5DA9F6', '#F5C518', '#F97316'];
const CHART_TIME_ZONE = 'America/Mexico_City';

export function topWormMarketsByVolume(markets, volumes, limit = 4) {
  const open = markets.filter(market => market.state !== 'resolved');
  const pool = open.length ? open : markets;
  return pool
    .map((market, index) => ({ market, index, volume: volumes?.get(market.id) ?? -1 }))
    .sort((a, b) => b.volume - a.volume || a.index - b.index)
    .slice(0, limit)
    .map(entry => entry.market);
}

export default function WormEventChart({ markets, volumes, lang, height = 240, initialRange = '7d', showRanges = true, seed = '' }) {
  const en = lang === 'en';
  const [range, setRange] = useState(initialRange);
  const top = useMemo(() => topWormMarketsByVolume(markets, volumes), [markets, volumes]);
  const ids = top.map(market => market.id).join(',');
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!ids) return undefined;
    const controller = new AbortController();
    Promise.allSettled(ids.split(',').map(id => wormClient.history(id, { range, includeWindow: true, signal: controller.signal })))
      .then(histories => {
        if (!controller.signal.aborted) setResult({ key: ids + range, histories });
      });
    return () => controller.abort();
  }, [ids, range]);

  const active = result?.key === ids + range ? result : null;
  const intervalSeconds = WORM_HISTORY_RANGES[range].intervalSeconds;
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 1 });
  const lines = active ? top.map((market, index) => {
    const history = active.histories[index]?.status === 'fulfilled' ? active.histories[index].value : null;
    const yes = history?.series.find(line => line.key === 'yes');
    const data = (yes?.data ?? []).map(point => ({ ...point, t: point.t + intervalSeconds }));
    return { key: market.id, label: localizeWormMarket(market, lang).title, color: WORM_EVENT_LINE_COLORS[index], data, history };
  }).filter(line => line.data.length > 0) : [];
  const frame = lines[0]?.history;

  return (
    <div className="worm-event-chart" aria-busy={!active}>
      {lines.length > 0 && (
        <ul className="worm-event-chart-legend">
          {lines.map(line => (
            <li key={line.key}>
              <span className="worm-event-chart-dot" style={{ background: line.color }} />
              <span>{line.label}</span>
              <strong>{percent.format(line.data.at(-1).p / 100)}</strong>
            </li>
          ))}
        </ul>
      )}
      <div className="worm-event-chart-plot" style={{ minHeight: height }}>
        {lines.length > 0 ? <>
          <WormTradeTicker series={lines} seed={seed || ids} />
          <MultiSparkline
            series={lines.map(({ key, label, color, data }) => ({ key, label, color, data }))}
            height={height} strokeWidth={1.5} domainMin={0} domainMax={100}
            showActivity={false} showLegend={false} formatValue={value => percent.format(value / 100)}
            inspectionLabel={en ? 'Odds history. Use the arrow keys to inspect prices.' : 'Historial de probabilidades. Usa las flechas para consultar los precios.'}
            timeZone={CHART_TIME_ZONE} timeMin={frame.startTime} timeMax={frame.endTime}
          />
        </> : (
          <p className="worm-event-chart-status" role="status">
            {!active ? (en ? 'Loading odds history…' : 'Cargando historial…')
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

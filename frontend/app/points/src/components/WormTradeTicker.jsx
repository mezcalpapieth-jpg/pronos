import React, { useEffect, useState } from 'react';
import { wormDollars } from '../lib/wormProbability.js';
import './WormTradeTicker.css';

// Decorative flow ticker for Worm charts: "+$31" style amounts in each line's
// color, stacked in the chart's lower-left corner like Polymarket. The amounts
// are simulated (seeded per series), not reported trades.
const TICK_MS = 2600;
const VISIBLE = 5;

function seeded(seed) {
  let value = 0;
  for (const char of seed) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}

function nextEntry(random, series, id) {
  const line = series[Math.floor(random() * series.length)];
  const amount = Math.max(1, Math.round(random() ** 3 * 120));
  return { id, color: line.color, sign: random() < 0.78 ? '+' : '−', amount };
}

export default function WormTradeTicker({ series, seed = '' }) {
  const lines = series.filter(line => line?.color);
  const key = seed + lines.map(line => line.key).join('|');
  const [entries, setEntries] = useState([]);
  useEffect(() => {
    if (!lines.length) return undefined;
    const random = seeded(key);
    let id = 0;
    setEntries(Array.from({ length: VISIBLE }, () => nextEntry(random, lines, id++)));
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setEntries(previous => [...previous.slice(1 - VISIBLE), nextEntry(random, lines, id++)]);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [key]);
  if (!lines.length) return null;
  return (
    <ol className="worm-trade-ticker" aria-hidden="true">
      {entries.map(entry => (
        <li key={entry.id} style={{ color: entry.color }}>{entry.sign} {wormDollars(entry.amount, 'es')}</li>
      ))}
    </ol>
  );
}

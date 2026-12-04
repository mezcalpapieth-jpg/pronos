import React, { useMemo, useState, useId, useRef, useLayoutEffect } from 'react';
import { priceDomain } from './Sparkline.jsx';

/**
 * Multi-outcome price chart: every outcome drawn on ONE shared axis,
 * the way Polymarket draws them. Stacking one small chart per outcome
 * (what this replaces) made comparison impossible — a 20% line and a
 * 95% line looked identical because each row had its own baseline.
 *
 * - One y domain and one time axis for all series
 * - Legend on top carries the current value per outcome; on hover it
 *   switches to the hovered value, so no giant multi-row tooltip
 * - Step-after segments: the price holds until the next trade, then jumps
 * - Real trade activity from every outcome merged into one volume band
 * - Series with no history yet render as a dim flat line at their
 *   current price instead of vanishing
 *
 * @param {{key?:string,label:string,color:string,data:{t:number,p:number}[],targetPct:number,strokeDasharray?:string}[]} series
 * @param {{t:number,count?:number,volume?:number,buyVolume?:number,sellVolume?:number}[][]} activity
 *        One activity array per series; merged into a single band.
 * @param {{t:number,seriesKey?:string,outcomeIndex?:number,label:string}[]} annotations
 *        Timed events pinned to the line's held value at that instant.
 */

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function timestampParts(unixSeconds, formatter) {
  const date = new Date(unixSeconds * 1000);
  if (formatter) return Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return {
    day: date.getDate(),
    month: date.getMonth() + 1,
    hour: String(date.getHours()).padStart(2, '0'),
    minute: String(date.getMinutes()).padStart(2, '0'),
    second: String(date.getSeconds()).padStart(2, '0'),
  };
}

function formatTimestamp(unixSeconds, formatter) {
  if (!unixSeconds) return '';
  const { day, month, hour, minute } = timestampParts(unixSeconds, formatter);
  return `${day} ${MONTHS_SHORT[month - 1]}, ${hour}:${minute}`;
}

function formatAxisTick(unixSeconds, mode, formatter) {
  const { day, month, hour, minute, second } = timestampParts(unixSeconds, formatter);
  if (mode === 'clock') return `${hour}:${minute}`;
  if (mode === 'clockSec') return `${hour}:${minute}:${second}`;
  const date = `${day} ${MONTHS_SHORT[month - 1]}`;
  return mode === 'datetime' ? `${date} ${hour}h` : date;
}

const TICK_STEPS = [1, 2, 5, 10, 20, 25, 50];

function axisTicks(min, max, target = 4) {
  const span = Math.max(1e-6, max - min);
  const step = TICK_STEPS.find(s => span / s <= target + 1) || 50;
  const first = Math.ceil(min / step) * step;
  const out = [];
  for (let v = first; v <= max + 1e-6; v += step) out.push(Math.round(v));
  return out.length >= 2 ? out : [Math.round(min), Math.round(max)];
}

const clampPct = (v) => Math.max(0, Math.min(100, v));
const formatWholePercent = (value) => `${Math.round(value)}%`;

// Last point at or before `time` — the price the market was actually
// showing then, since a series holds flat between trades.
function valueAt(points, time) {
  if (!points.length || time < points[0].t) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (points[mid].t <= time) lo = mid; else hi = mid - 1;
  }
  return points[lo].p;
}

export default function MultiSparkline({
  series = [],
  activity = [],
  height = 240,
  width = 320,
  strokeWidth = 1.5,
  showActivity = true,
  emptyLabel = 'Sin actividad todavía',
  emptySubLabel = 'El precio se moverá con el primer trade.',
  showEmptyState = true,
  showLegend = true,
  showEndValue = false,
  formatValue = formatWholePercent,
  inspectionLabel,
  legendNote = null,
  annotations = [],
  domainMin,
  domainMax,
  timeMin,
  timeMax,
  timeZone,
  xMode = 'time',
  jumpShape = 'step',
  maxGapSeconds,
  connectGaps = false,
  style = {},
}) {
  const uid = useId().replace(/:/g, '');
  const [hoveredTime, setHoveredTime] = useState(null);
  const plotRef = useRef(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const timeFormatter = useMemo(() => timeZone ? new Intl.DateTimeFormat('es-MX', {
    timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }) : null, [timeZone]);

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el) return undefined;
    const apply = () => {
      const next = el.getBoundingClientRect().width;
      if (next > 0) setMeasuredWidth(next);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Only timestamped snapshots can share an axis; anything without a
  // time has no place on it.
  const lines = useMemo(() => series.map((s, i) => {
    const raw = Array.isArray(s?.data) ? s.data : [];
    const sorted = raw
      .map((pt) => {
        if (!pt || typeof pt !== 'object') return null;
        const p = Number(pt.p);
        const t = Number(pt.t);
        if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return null;
        return { t, p: clampPct(p) };
      })
      .filter(Boolean)
      .sort((a, b) => a.t - b.t);
    // Snapshots sharing a timestamp collapse to the last one — on a
    // step-after chart, earlier same-instant values render as a
    // zero-width spike instead of a hold, since they share an x
    // coordinate with the value that immediately supersedes them.
    const points = sorted.filter((pt, i) => i === sorted.length - 1 || sorted[i + 1].t !== pt.t);
    const hasTarget = Number.isFinite(Number(s?.targetPct));
    const target = hasTarget ? clampPct(Number(s.targetPct)) : 50;
    return {
      key: s?.key ?? `s${i}`,
      label: s?.label ?? '',
      color: s?.color || 'var(--yes)',
      strokeDasharray: s?.strokeDasharray,
      points,
      target,
      hasHistory: points.length > 0,
      // The legend's resting number is the live price, not the last
      // snapshot — otherwise it would disagree with the outcome list
      // right next to it whenever a trade lands between snapshots.
      restingValue: hasTarget
        ? target
        : (points.length ? points[points.length - 1].p : target),
    };
  }), [series]);

  const hasRealHistory = lines.some(l => l.hasHistory);
  const useMovementAxis = xMode === 'movement';

  // An explicit window wins over the auto-fit, the same way domainMin/Max
  // do for the y axis. Fitting the axis to the data is wrong whenever the
  // series start at different times: a leg whose only snapshot is 12h old
  // drags the axis back that far, and the burst of trades from the last
  // two minutes collapses into a one-pixel needle at the right edge. The
  // detail page pins the range the user actually picked (4H/24H/…), so
  // "24H" spans 24 hours no matter how sparse the snapshots are.
  const timeBounds = useMemo(() => {
    if (useMovementAxis) return null;
    if (Number.isFinite(timeMin) && Number.isFinite(timeMax) && timeMax > timeMin) {
      return { min: timeMin, max: timeMax };
    }
    const times = lines.flatMap(l => l.points.map(p => p.t));
    if (times.length === 0) {
      const now = Math.floor(Date.now() / 1000);
      return { min: now - 3600, max: now };
    }
    const min = Math.min(...times);
    const max = Math.max(...times);
    return max > min ? { min, max } : { min: min - 60, max };
  }, [lines, useMovementAxis, timeMin, timeMax]);

  const padX = 3;
  const padY = 4;
  const chartWidth = measuredWidth > 0 ? measuredWidth : Math.max(20, width);
  const yAxisGutter = showEndValue ? 60 : Math.min(38, Math.max(30, chartWidth * 0.06));
  const xAxisHeight = useMovementAxis ? 0 : 18;
  const plotRight = Math.max(20, chartWidth - yAxisGutter);
  const plotBottom = Math.max(16, height - xAxisHeight);
  const w = Math.max(20, plotRight - padX * 2);
  const h = Math.max(10, plotBottom - padY * 2);

  // One domain across every line — that is the whole point of putting
  // them on the same axis. Series without history still count, so a
  // flat 7% line doesn't fall outside the window.
  //
  // An explicit domain wins over the auto-fit. The detail page pins 0–100
  // so a 3-point move reads as the small move it is, instead of the
  // auto-fit zooming in until it fills the card and looks dramatic.
  const domain = useMemo(() => {
    if (Number.isFinite(domainMin) && Number.isFinite(domainMax) && domainMax > domainMin) {
      return { min: domainMin, max: domainMax };
    }
    const values = lines.flatMap(l => (l.hasHistory ? l.points.map(p => p.p) : [l.target]));
    return values.length >= 2 ? priceDomain(values) : { min: 0, max: 100 };
  }, [lines, domainMin, domainMax]);

  const yForValue = (v) => {
    const range = Math.max(1e-6, domain.max - domain.min);
    const clamped = Math.max(domain.min, Math.min(domain.max, v));
    return padY + h - ((clamped - domain.min) / range) * h;
  };

  const xForTime = (t) => {
    if (!timeBounds) return padX + w;
    const span = Math.max(1, timeBounds.max - timeBounds.min);
    const clamped = Math.max(timeBounds.min, Math.min(timeBounds.max, Number(t)));
    return padX + ((clamped - timeBounds.min) / span) * w;
  };

  const timeForX = (x) => {
    if (!timeBounds) return 0;
    const span = timeBounds.max - timeBounds.min;
    const ratio = Math.max(0, Math.min(1, (x - padX) / Math.max(1, w)));
    return timeBounds.min + ratio * span;
  };

  const xForMovementIndex = (index, count) => {
    const denom = Math.max(1, count - 1);
    return padX + (Math.max(0, index) / denom) * w;
  };

  const yTicks = useMemo(() => axisTicks(domain.min, domain.max), [domain]);

  const xTicks = useMemo(() => {
    if (useMovementAxis || !timeBounds) return [];
    const span = timeBounds.max - timeBounds.min;
    const count = chartWidth < 420 ? 3 : 5;
    const times = [];
    for (let i = 0; i < count; i++) times.push(timeBounds.min + (span * i) / (count - 1));
    const build = (mode) => times.map(t => ({ t, labelText: formatAxisTick(t, mode, timeFormatter) }));
    const modes = span <= 48 * 3600 ? ['clock', 'clockSec'] : ['date', 'datetime'];
    for (const mode of modes) {
      const built = build(mode);
      if (!built.some((tick, i) => i > 0 && tick.labelText === built[i - 1].labelText)) return built;
    }
    return build(modes[modes.length - 1]);
  }, [timeBounds, chartWidth, useMovementAxis, timeFormatter]);

  // Step-after, then held flat to the right edge: the last trade's price
  // is still the price now, so every line ends in the same column.
  const linePath = (coords) => {
    if (coords.length < 2) return '';
    let d = `M${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}`;
    for (let i = 1; i < coords.length; i++) {
      if (jumpShape === 'soft-step') {
        const rampX = coords[i - 1].x + (coords[i].x - coords[i - 1].x) * 0.72;
        d += ` L${rampX.toFixed(2)},${coords[i - 1].y.toFixed(2)}`;
      } else if (!useMovementAxis) {
        d += ` L${coords[i].x.toFixed(2)},${coords[i - 1].y.toFixed(2)}`;
      }
      d += ` L${coords[i].x.toFixed(2)},${coords[i].y.toFixed(2)}`;
    }
    return d;
  };

  const pathFor = (line) => {
    if (useMovementAxis) {
      const source = line.hasHistory ? line.points : [{ p: line.target }, { p: line.target }];
      const pts = source.length >= 2 ? source : [source[0], source[0]];
      const coords = pts.map((pt, i) => ({
        x: xForMovementIndex(i, pts.length),
        y: yForValue(pt.p),
      }));
      return { d: linePath(coords), end: coords[coords.length - 1] };
    }

    const pts = line.hasHistory
      ? line.points
      : [{ t: timeBounds.min, p: line.target }, { t: timeBounds.max, p: line.target }];
    const coords = pts.map(pt => ({ x: xForTime(pt.t), y: yForValue(pt.p) }));
    const last = coords[coords.length - 1];
    if (line.hasHistory && Number.isFinite(maxGapSeconds)) {
      const segments = [[coords[0]]];
      const bridges = [];
      for (let i = 1; i < coords.length; i++) {
        if (pts[i].t - pts[i - 1].t > maxGapSeconds) {
          if (connectGaps) bridges.push(linePath([coords[i - 1], coords[i]]));
          segments.push([]);
        }
        segments.at(-1).push(coords[i]);
      }
      return {
        d: segments.map(linePath).filter(Boolean).join(' '),
        gapPath: bridges.join(' '),
        end: last,
        markers: segments.filter(segment => segment.length === 1).map(([point]) => point),
      };
    }
    const edgeX = padX + w;
    if (last.x < edgeX - 0.5) coords.push({ x: edgeX, y: last.y });
    if (coords.length < 2) return { d: '', end: last };
    return { d: linePath(coords), end: coords[coords.length - 1] };
  };

  const drawn = lines.map(line => ({ line, ...pathFor(line) }));
  const endValue = showEndValue && drawn.length === 1 && drawn[0].line.hasHistory ? drawn[0] : null;
  const visibleYTicks = yTicks.filter(tick => yForValue(tick) < plotBottom - padY - 6);

  const eventAnnotations = useMemo(() => {
    if (useMovementAxis || !timeBounds || !Array.isArray(annotations)) return [];
    return annotations
      .map((event, i) => {
        const t = Number(event?.t);
        if (!Number.isFinite(t) || t < timeBounds.min || t > timeBounds.max) return null;
        const seriesKey = event?.seriesKey != null
          ? String(event.seriesKey)
          : (Number.isInteger(event?.outcomeIndex) ? `opt-${event.outcomeIndex}` : null);
        const drawnLine = drawn.find(({ line }) => String(line.key) === seriesKey);
        if (!drawnLine?.line?.hasHistory) return null;
        const value = valueAt(drawnLine.line.points, t);
        if (value == null) return null;
        const label = String(event?.label || '').trim();
        if (!label) return null;
        const x = xForTime(t);
        const y = yForValue(value);
        const width = Math.min(58, Math.max(26, label.length * 5.8 + 14));
        const labelX = Math.max(padX + 2, Math.min(plotRight - width - 2, x - width / 2));
        const labelY = Math.max(2, y - 22 - ((i % 2) * 11));
        return {
          key: event?.key || `${seriesKey}-${t}-${i}`,
          label,
          color: drawnLine.line.color,
          x,
          y,
          labelX,
          labelY,
          width,
        };
      })
      .filter(Boolean)
      .slice(0, 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotations, drawn, timeBounds, useMovementAxis]);

  // Every outcome's trades belong to the same market, so one merged
  // volume band reads better than four overlapping ones.
  const activityPoints = useMemo(() => {
    const buckets = new Map();
    const lists = Array.isArray(activity) ? activity : [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const pt of list) {
        const t = Number(pt?.t);
        if (!Number.isFinite(t) || t <= 0) continue;
        const prev = buckets.get(t) || { t, count: 0, volume: 0, buyVolume: 0, sellVolume: 0 };
        prev.count += Math.max(0, Number(pt?.count) || 0);
        prev.volume += Math.max(0, Number(pt?.volume) || 0);
        prev.buyVolume += Math.max(0, Number(pt?.buyVolume) || 0);
        prev.sellVolume += Math.max(0, Number(pt?.sellVolume) || 0);
        buckets.set(t, prev);
      }
    }
    return [...buckets.values()].sort((a, b) => a.t - b.t);
  }, [activity]);

  const hasActivity = activityPoints.length > 0;
  const maxActivity = Math.max(1, ...activityPoints.map(pt => (pt.volume > 0 ? pt.volume : pt.count)));
  const activityBandHeight = showActivity && hasActivity
    ? Math.max(12, Math.min(28, plotBottom * 0.2))
    : 0;
  const activityBarWidth = Math.max(
    1.5,
    Math.min(7, w / Math.max(12, activityPoints.length * 1.35)),
  );

  // Hover snaps to a real snapshot time so the readout is a price that
  // actually printed, not an interpolation.
  const snapTimes = useMemo(() => {
    const set = new Set(lines.flatMap(l => l.points.map(p => p.t)));
    if (set.size === 0) return [];
    return [...set].sort((a, b) => a - b);
  }, [lines]);

  function inspectPointer(e) {
    if (useMovementAxis) return;
    if (snapTimes.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartWidth;
    const t = timeForX(relX);
    let best = snapTimes[0];
    let bestDistance = Infinity;
    for (const candidate of snapTimes) {
      const distance = Math.abs(candidate - t);
      if (distance < bestDistance) { bestDistance = distance; best = candidate; }
    }
    setHoveredTime(best);
  }

  const canInspect = Boolean(inspectionLabel && !useMovementAxis && snapTimes.length);

  function inspectKey(event) {
    const last = snapTimes.length - 1;
    const current = snapTimes.indexOf(hoveredTime);
    let next;
    switch (event.key) {
      case 'ArrowLeft': next = current < 0 ? last : Math.max(0, current - 1); break;
      case 'ArrowRight': next = Math.min(last, current + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      case 'Escape': setHoveredTime(null); return;
      default: return;
    }
    event.preventDefault();
    setHoveredTime(snapTimes[next]);
  }

  const hoverX = hoveredTime != null ? xForTime(hoveredTime) : null;
  const hoverReadouts = hoveredTime != null
    ? drawn.map(({ line }) => (line.hasHistory ? valueAt(line.points, hoveredTime) : line.target))
    : null;
  const tooltipLeftPct = hoverX != null
    ? Math.max(14, Math.min(86, (hoverX / chartWidth) * 100))
    : 0;

  // Hover pills sit at each line's exact y, so two lines within a few
  // points of each other (or tied outright) fully overlap and silently
  // hide one label. Spread them apart top-to-bottom, keeping value order,
  // while the dot on the line itself stays put at the true reading.
  const HOVER_LABEL_MIN_GAP = 20;
  const hoverLabelY = useMemo(() => {
    if (!hoverReadouts) return null;
    const entries = hoverReadouts
      .map((v, i) => (v == null ? null : { i, y: yForValue(v) }))
      .filter(Boolean)
      .sort((a, b) => a.y - b.y);
    for (let k = 1; k < entries.length; k++) {
      const minY = entries[k - 1].y + HOVER_LABEL_MIN_GAP;
      if (entries[k].y < minY) entries[k].y = minY;
    }
    const out = {};
    for (const e of entries) out[e.i] = e.y;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoveredTime]);

  return (
    <div style={{ width: '100%', ...style }}>
      {/* Legend — the only place each line is named, since on a shared
          axis a left-hand row label would point at nothing. */}
      {showLegend && <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px 16px',
        marginBottom: 12,
      }}>
        {drawn.map(({ line }, i) => {
          const shown = hoverReadouts && hoverReadouts[i] != null
            ? hoverReadouts[i]
            : line.restingValue;
          return (
            <span
              key={line.key}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                color: 'var(--text-secondary)',
                minWidth: 0,
              }}
            >
              <span style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: line.color,
                flexShrink: 0,
              }} />
              <span style={{
                maxWidth: 140,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
                {line.label}
              </span>
              <strong style={{
                color: line.color,
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 700,
              }}>
                {formatValue(shown)}
              </strong>
            </span>
          );
        })}
        {legendNote}
      </div>}

      <div
        ref={plotRef}
        style={{ position: 'relative', width: '100%', height, touchAction: canInspect ? 'pan-y' : undefined }}
        role={canInspect ? 'group' : undefined}
        aria-label={canInspect ? inspectionLabel : undefined}
        tabIndex={canInspect ? 0 : undefined}
        onKeyDown={canInspect ? inspectKey : undefined}
        onBlur={canInspect ? () => setHoveredTime(null) : undefined}
        onPointerDown={canInspect ? inspectPointer : undefined}
        onPointerMove={canInspect ? inspectPointer : undefined}
        onPointerLeave={canInspect ? event => {
          if (event.pointerType !== 'touch') setHoveredTime(null);
        } : undefined}
        onPointerCancel={canInspect ? () => setHoveredTime(null) : undefined}
        onMouseMove={canInspect ? undefined : inspectPointer}
        onMouseLeave={canInspect ? undefined : () => setHoveredTime(null)}
      >
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${chartWidth} ${height}`}
          style={{ display: 'block', overflow: 'visible' }}
        >
          {visibleYTicks.map((tick) => (
            <line
              key={`grid-${uid}-${tick}`}
              x1={padX}
              y1={yForValue(tick)}
              x2={plotRight}
              y2={yForValue(tick)}
              stroke="var(--text-muted)"
              strokeWidth={1}
              strokeDasharray="2,4"
              opacity={0.35}
            />
          ))}

          {showActivity && hasActivity && (
            <g opacity="0.9">
              {activityPoints.map((pt, i) => {
                const metric = pt.volume > 0 ? pt.volume : pt.count;
                const barHeight = Math.max(2, (metric / maxActivity) * activityBandHeight);
                const x = (useMovementAxis
                  ? xForMovementIndex(i, activityPoints.length)
                  : xForTime(pt.t)) - activityBarWidth / 2;
                const sellHeavy = pt.sellVolume > pt.buyVolume;
                return (
                  <rect
                    key={`${pt.t}-${i}`}
                    x={Math.max(0, Math.min(plotRight - activityBarWidth, x))}
                    y={plotBottom - padY - barHeight}
                    width={activityBarWidth}
                    height={barHeight}
                    rx={0.8}
                    fill={sellHeavy ? 'var(--danger, #ff3b3b)' : 'var(--text-muted)'}
                    opacity={0.22}
                  />
                );
              })}
            </g>
          )}

          {drawn.map(({ line, gapPath }) => gapPath && (
            <path
              key={`gap-${line.key}`}
              data-gap-series={line.key}
              d={gapPath}
              fill="none"
              stroke={line.color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              opacity={0.45}
            />
          ))}

          {drawn.map(({ line, d }) => (
            <path
              key={`line-${line.key}`}
              data-series={line.key}
              d={d}
              fill="none"
              stroke={line.color}
              strokeWidth={strokeWidth}
              strokeDasharray={line.strokeDasharray}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              opacity={line.hasHistory ? 1 : 0.35}
            />
          ))}

          {drawn.flatMap(({ line, markers = [] }) => markers.map(({ x, y }, index) => (
            <circle key={`sample-${line.key}-${index}`} cx={x} cy={y} r={2.5} fill={line.color} />
          )))}

          {eventAnnotations.map((event) => (
            <g key={`event-${event.key}`} pointerEvents="none">
              <line
                x1={event.x}
                y1={event.y - 1}
                x2={event.x}
                y2={event.labelY + 17}
                stroke={event.color}
                strokeWidth={0.6}
                strokeDasharray="1.5,3"
                opacity={0.35}
              />
              <circle
                cx={event.x}
                cy={event.y}
                r={3}
                fill={event.color}
                stroke="var(--surface1)"
                strokeWidth={1.4}
              />
              <rect
                x={event.labelX}
                y={event.labelY}
                width={event.width}
                height={16}
                rx={3}
                fill="var(--surface2)"
                stroke={event.color}
                strokeWidth={0.8}
                opacity={0.92}
              />
              <text
                x={event.labelX + event.width / 2}
                y={event.labelY + 11}
                fill="var(--text-primary)"
                fontFamily="var(--font-mono)"
                fontSize="8"
                fontWeight="700"
                textAnchor="middle"
              >
                {event.label}
              </text>
            </g>
          ))}

          {hoverX != null && (
            <line
              x1={hoverX} y1={0}
              x2={hoverX} y2={plotBottom}
              stroke="var(--text-muted)"
              strokeWidth={0.7}
              strokeDasharray="3,3"
              opacity={0.5}
            />
          )}

          {hoverX != null && drawn.map(({ line }, i) => {
            const v = hoverReadouts?.[i];
            if (v == null) return null;
            return (
              <circle
                key={`hover-${line.key}`}
                cx={hoverX}
                cy={yForValue(v)}
                r={3.5}
                fill={line.color}
                stroke="#fff"
                strokeWidth={1.5}
              />
            );
          })}
        </svg>

        {/* End dots as HTML so they stay perfectly circular */}
        {hoveredTime === null && drawn.map(({ line, end }) => (
          <div
            key={`end-${line.key}`}
            style={{
              position: 'absolute',
              left: `${(end.x / chartWidth) * 100}%`,
              top: `${(end.y / height) * 100}%`,
              transform: 'translate(-50%, -50%)',
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: line.color,
              pointerEvents: 'none',
              zIndex: 2,
            }}
          />
        ))}

        {/* Per-line hover pills — name + value pinned to each line at the
            hovered instant, the way Polymarket tags every series instead
            of only naming them in the legend above the chart. */}
        {hoverX != null && drawn.map(({ line }, i) => {
          const v = hoverReadouts?.[i];
          if (v == null) return null;
          const labelY = hoverLabelY?.[i] ?? yForValue(v);
          const anchorLeft = canInspect && hoverX > chartWidth / 2;
          return (
            <div
              key={`hover-label-${line.key}`}
              style={{
                position: 'absolute',
                left: `${(hoverX / chartWidth) * 100}%`,
                top: `${(labelY / height) * 100}%`,
                transform: anchorLeft ? 'translate(calc(-100% - 9px), -50%)' : 'translate(9px, -50%)',
                display: canInspect ? 'block' : 'flex',
                alignItems: 'stretch',
                background: 'var(--surface2)',
                border: '1px solid var(--border)',
                borderLeft: `3px solid ${line.color}`,
                borderRadius: 4,
                padding: '2px 8px 2px 6px',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--text-primary)',
                whiteSpace: 'nowrap',
                maxWidth: canInspect ? '44%' : undefined,
                overflow: canInspect ? 'hidden' : undefined,
                textOverflow: canInspect ? 'ellipsis' : undefined,
                pointerEvents: 'none',
                fontVariantNumeric: 'tabular-nums',
                zIndex: 11,
              }}
            >
              {line.label} {formatValue(v)}
            </div>
          );
        })}

        {visibleYTicks.filter(tick => !endValue || Math.abs(yForValue(tick) - endValue.end.y) >= 17).map((tick) => (
          <span
            key={`ylabel-${tick}`}
            aria-hidden="true"
            style={{
              position: 'absolute',
              right: 0,
              top: yForValue(tick),
              transform: 'translateY(-50%)',
              width: yAxisGutter,
              textAlign: 'right',
              fontFamily: 'var(--font-mono)',
              fontSize: 10.5,
              color: canInspect ? 'var(--text-secondary)' : 'var(--text-muted)',
              opacity: canInspect ? 1 : 0.65,
              pointerEvents: 'none',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {tick}%
          </span>
        ))}

        {endValue && (
          <strong
            data-end-value
            style={{
              position: 'absolute',
              right: 0,
              top: endValue.end.y,
              transform: 'translateY(-50%)',
              padding: '3px 5px',
              borderRadius: 4,
              background: 'var(--surface2)',
              color: endValue.line.color,
              font: '700 14px/1.2 var(--font-mono)',
              fontVariantNumeric: 'tabular-nums',
              pointerEvents: 'none',
            }}
          >
            {formatValue(endValue.line.points.at(-1).p)}
          </strong>
        )}

        {xTicks.map((tick, i) => (
          <span
            key={`xlabel-${tick.t}-${i}`}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${(xForTime(tick.t) / chartWidth) * 100}%`,
              bottom: 0,
              transform: i === 0
                ? 'none'
                : (i === xTicks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)'),
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              color: canInspect ? 'var(--text-secondary)' : 'var(--text-muted)',
              opacity: canInspect ? 1 : 0.6,
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {tick.labelText}
          </span>
        ))}

        {showEmptyState && !hasRealHistory && !hasActivity && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              pointerEvents: 'none',
              textAlign: 'center',
            }}
          >
            <span style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              color: 'var(--text-secondary)',
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
            }}>
              {emptyLabel}
            </span>
            <span style={{
              fontFamily: 'var(--font-body)',
              fontSize: 12,
              color: 'var(--text-muted)',
            }}>
              {emptySubLabel}
            </span>
          </div>
        )}

        {hoveredTime != null && (
          <div
            style={{
              position: 'absolute',
              left: `${tooltipLeftPct}%`,
              top: -6,
              transform: 'translateX(-50%)',
              background: 'var(--surface2)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '4px 10px',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              fontVariantNumeric: 'tabular-nums',
              zIndex: 10,
            }}
          >
            {formatTimestamp(hoveredTime, timeFormatter)}
          </div>
        )}
        {canInspect && (
          <span aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
            {hoverReadouts && [
              formatTimestamp(hoveredTime, timeFormatter),
              ...drawn.map(({ line }, i) => hoverReadouts[i] == null ? '' : `${line.label} ${formatValue(hoverReadouts[i])}`),
            ].filter(Boolean).join(', ')}
          </span>
        )}
      </div>
    </div>
  );
}

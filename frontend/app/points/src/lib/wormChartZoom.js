// Zoom the odds axis so the highest visible price fills most of the chart:
// top = highest / 0.75 rounded up to the next 5 points (9.7% -> 15%, 40% -> 55%), within 5..100.
export function wormChartTop(values) {
  const high = Math.max(0, ...values.filter(Number.isFinite));
  return Math.min(100, Math.max(5, Math.ceil(high / 0.75 / 5) * 5));
}

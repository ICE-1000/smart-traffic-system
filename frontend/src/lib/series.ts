import type { SeriesPoint } from '../types/traffic'

/** Average 1 Hz points into fixed buckets (seconds) for compact charts. */
export function bucketSeries(points: SeriesPoint[], bucketS: number): SeriesPoint[] {
  const out: SeriesPoint[] = []
  let cur: { ts: number; n: number; sums: Record<string, number> } | null = null
  for (const p of points) {
    const b = Math.floor(p.ts / bucketS) * bucketS
    if (!cur || cur.ts !== b) {
      if (cur) out.push(finish(cur))
      cur = { ts: b, n: 0, sums: {} }
    }
    cur.n++
    for (const [k, v] of Object.entries(p)) if (k !== 'ts' && typeof v === 'number') cur.sums[k] = (cur.sums[k] ?? 0) + v
  }
  if (cur) out.push(finish(cur))
  return out
}

function finish(c: { ts: number; n: number; sums: Record<string, number> }): SeriesPoint {
  const row: Record<string, number> = { ts: c.ts }
  for (const [k, v] of Object.entries(c.sums)) row[k] = Math.round((v / c.n) * 10) / 10
  return row as SeriesPoint
}

export const CHART = {
  grid: 'var(--chart-grid)',
  axis: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-tick)', fontSize: 10 },
  tooltip: {
    contentStyle: { background: 'var(--chart-tip-bg)', border: '1px solid var(--chart-tip-border)', borderRadius: 0, fontSize: 11 },
    labelStyle: { color: 'var(--chart-tick)' },
    itemStyle: { padding: 0 },
  },
}

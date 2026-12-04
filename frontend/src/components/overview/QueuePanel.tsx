import { Camera } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useLiveData } from '../../hooks/useLiveData'
import { APPROACH_LABEL, APPROACH_SHORT, clock } from '../../lib/format'
import { bucketSeries, CHART } from '../../lib/series'
import type { Approach } from '../../types/traffic'
import { APPROACHES } from '../../types/traffic'
import { DirectionGauge } from '../DirectionGauge'
import { Panel, SimBadge, Waiting } from '../Panel'
import { CaptureGallery } from './CaptureGallery'

/** "Queue length" panel: total queue length over time + per-approach ring. */
export function QueuePanel({ className = '' }: { className?: string }) {
  const { series, snapshot } = useLiveData()
  const [gallery, setGallery] = useState<Approach | null>(null)
  const camStatus = new Map(snapshot?.cameras.map((c) => [c.approach, c.status]) ?? [])
  const data = useMemo(
    () => bucketSeries(series, 20).map((p) => ({ ts: p.ts, qlen: Math.round(APPROACHES.reduce((s, a) => s + (p[`${a}_qlen`] ?? 0), 0)) })),
    [series],
  )
  const window = series.length ? `${clock(series[0].ts)} – ${clock(series[series.length - 1].ts)}` : ''
  return (
    <>
      <Panel
        className={className}
        actions={
          <>
            {(['north', 'east', 'south', 'west'] as Approach[]).map((a) => {
              const st = camStatus.get(a)
              return (
                <button
                  key={a}
                  className="btn gap-1 px-1.5 py-0.5 text-[11px]"
                  onClick={() => setGallery(a)}
                  title={`${APPROACH_LABEL[a]} camera — view captured images${st ? ` (${st.replace('_', ' ')})` : ''}`}
                >
                  <Camera size={11} className={st === 'online' ? 'text-ok' : 'text-txt-mute'} />
                  {APPROACH_SHORT[a]}
                </button>
              )
            })}
          </>
        }
        title={
          <>
            Queue Length <SimBadge />
          </>
        }
        bodyClassName="flex p-2 gap-1"
      >
        <div className="min-w-0 flex-[1.4]">
          {data.length < 2 ? (
            <Waiting text="Collecting data…" />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 10, right: 4, bottom: 0, left: -14 }}>
                <defs>
                  <linearGradient id="qlenFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6c8dff" stopOpacity={0.7} />
                    <stop offset="100%" stopColor="#6c8dff" stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={CHART.grid} strokeDasharray="2 4" vertical={false} />
                <XAxis dataKey="ts" tickFormatter={clock} tick={CHART.tick} stroke={CHART.axis} minTickGap={24} />
                <YAxis tick={CHART.tick} stroke={CHART.axis} unit=" m" width={56} />
                <Tooltip {...CHART.tooltip} labelFormatter={(v) => clock(Number(v))} formatter={(v) => [`${v} m`, 'Total queue length']} />
                <Area dataKey="qlen" stroke="#8aa4ff" strokeWidth={1.5} fill="url(#qlenFill)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="w-[150px] shrink-0">{snapshot ? <DirectionGauge approaches={snapshot.approaches} window={window} /> : <Waiting text="" />}</div>
      </Panel>
      {gallery && <CaptureGallery approach={gallery} onClose={() => setGallery(null)} />}
    </>
  )
}

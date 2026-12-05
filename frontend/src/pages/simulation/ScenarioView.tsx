import { ArrowRight, Brain, Gauge, Loader2, Pause, Play, RotateCcw, Timer, TrendingDown, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Panel, Waiting } from '../../components/Panel'
import { ScenarioJunction, SPEED_BANDS, type CarRow } from '../../components/simulation/ScenarioJunction'
import { APPROACH_LABEL } from '../../lib/format'
import { CHART } from '../../lib/series'
import { api } from '../../services/api'
import type { Approach } from '../../types/traffic'
import { APPROACHES } from '../../types/traffic'

// ------------------------------------------------------------------ API types
interface ScenarioInfo {
  id: string
  title: string
  summary: string
  watch: string
  duration_s: number
}
type TrafficState = 'free' | 'moderate' | 'congested'
interface RoadNow {
  queued: number
  moving: number
  joining: number
  speed_kmh: number | null
  free_kmh: number | null
  slowing: boolean
  predicted: number
  score: number
  state: TrafficState
  predicted_score: number
  predicted_state: TrafficState
}
interface WorldFrame {
  signal: [Approach, number, Approach | null] // current, stage (0 green, 1 yellow, 2 all-red), target
  veh: Record<Approach, CarRow[]>
  backlog: Record<Approach, number>
}
interface Frame {
  t: number
  smart: WorldFrame & { roads: Record<Approach, RoadNow>; priority: Partial<Record<Approach, number>>; next: Approach | null }
  fixed: WorldFrame & { queued: Record<Approach, number> }
}
interface SimEvent {
  t: number
  kind: string
  approach: Approach | null
  reason: string
}
interface WorldSummary {
  vehicles_through: number
  mean_wait_s: number
  longest_queue: number
  avg_queue: number
  stop_share: number
  per_road: Record<Approach, { through: number; mean_wait_s: number; longest_queue: number }>
}
interface ScenarioResult {
  scenario: ScenarioInfo
  section_m: number
  predict_s: number
  lookahead_s: number
  fixed_green_s: Record<Approach, number>
  timing: { yellow_s: number; clearance_s: number; min_green_s: number; max_green_s: number; starvation_s: number }
  frames: Frame[]
  events: SimEvent[]
  fixed_events: SimEvent[]
  series: { t: number; smart: number; fixed: number }[]
  summary: { smart: WorldSummary; fixed: WorldSummary; less_waiting_pct: number | null; shorter_queue_pct: number | null }
}

const STATE_STYLE: Record<TrafficState, { label: string; cls: string }> = {
  free: { label: 'Free flow', cls: 'text-ok border-ok/40 bg-ok/10' },
  moderate: { label: 'Moderate', cls: 'text-warn border-warn/40 bg-warn/10' },
  congested: { label: 'Congested', cls: 'text-crit border-crit/40 bg-crit/10' },
}
const SPEEDS = [1, 2, 4, 8]
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Colour index per road for one world's signal: 0 green, 1 yellow, 2 red. */
function signalColours(sig: WorldFrame['signal']): Record<Approach, number> {
  const [cur, stage] = sig
  return Object.fromEntries(APPROACHES.map((a) => [a, a === cur && stage < 2 ? stage : 2])) as Record<Approach, number>
}

/** Car positions between two recorded frames, so the animation is smooth. */
function lerpCars(a: Record<Approach, CarRow[]>, b: Record<Approach, CarRow[]> | undefined, f: number): Record<Approach, CarRow[]> {
  if (!b || f <= 0) return a
  const out = {} as Record<Approach, CarRow[]>
  for (const ap of APPROACHES) {
    const next = new Map(b[ap].map((c) => [c[0], c]))
    out[ap] = a[ap].map((c) => {
      const n = next.get(c[0])
      if (!n) return [c[0], c[1] - (c[2] / 3.6) * 10 * f, c[2], c[3]] as CarRow // left the view: keep it moving
      return [c[0], c[1] + (n[1] - c[1]) * f, c[2] + (n[2] - c[2]) * f, c[3]] as CarRow
    })
  }
  return out
}

export function ScenarioView() {
  const [list, setList] = useState<ScenarioInfo[] | null>(null)
  const [sel, setSel] = useState<string>('morning_rush')
  const [res, setRes] = useState<ScenarioResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)

  useEffect(() => {
    api.get<ScenarioInfo[]>('/api/simulation/scenarios').then(setList).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(() => {
    setLoading(true)
    setError(null)
    setPlaying(false)
    api
      .get<ScenarioResult>(`/api/simulation/scenarios/${sel}`)
      .then((r) => {
        setRes(r)
        setT(0)
        setPlaying(true)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [sel])

  // playback clock
  const last = useRef<number | null>(null)
  useEffect(() => {
    if (!playing || !res) {
      last.current = null
      return
    }
    let raf = 0
    const tick = (now: number) => {
      if (last.current !== null) {
        const dt = ((now - last.current) / 1000) * speed
        setT((x) => {
          const end = res.frames.length - 1
          if (x + dt >= end) {
            setPlaying(false)
            return end
          }
          return x + dt
        })
      }
      last.current = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, res])

  const info = res?.scenario ?? list?.find((s) => s.id === sel)

  return (
    <div className="space-y-3">
      {/* ---------------------------------------------------- how it works */}
      <div className="grid gap-2 md:grid-cols-3">
        <Step n={1} icon={<Gauge size={15} />} title="Measure">
          Count the cars <b>queued</b> at each stop line and read the <b>speed</b> of the cars still approaching.
        </Step>
        <Step n={2} icon={<TrendingUp size={15} />} title="Predict">
          A moving car joins the queue when <b>distance ÷ speed</b> runs out. Adding those cars gives the queue expected in{' '}
          {res?.predict_s ?? 30} s, before it actually forms.
        </Step>
        <Step n={3} icon={<Brain size={15} />} title="Decide">
          The road that is <b>most congested now or about to be</b> gets green first, for longer when it is congested. No road waits
          longer than the fairness limit.
        </Step>
      </div>

      {/* ---------------------------------------------------- scenario picker */}
      <Panel title="Choose a traffic scenario" bodyClassName="p-3 space-y-3">
        {!list ? (
          <Waiting text={error ?? 'Loading scenarios…'} />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((s) => (
              <button
                key={s.id}
                onClick={() => setSel(s.id)}
                className={`rounded-md border px-3 py-2 text-left transition-colors ${
                  s.id === sel ? 'border-sky-accent bg-sky-accent/10' : 'border-line-soft hover:border-line hover:bg-ink-800'
                }`}
              >
                <div className="text-[13px] font-semibold text-white">{s.title}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-txt-dim">{s.summary}</div>
              </button>
            ))}
          </div>
        )}
        {info && (
          <p className="rounded-md border border-line-soft bg-ink-850 px-3 py-2 text-[12px] leading-relaxed text-txt">
            <b className="text-white">What to watch: </b>
            {info.watch}
          </p>
        )}
      </Panel>

      {loading || !res ? (
        <div className="panel grid h-[420px] place-items-center text-[12px] text-txt-dim">
          {error ? <span className="text-crit">{error}</span> : <span className="flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Running the scenario…</span>}
        </div>
      ) : (
        <Playback res={res} t={t} setT={setT} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} />
      )}
    </div>
  )
}

function Step({ n, icon, title, children }: { n: number; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="panel flex gap-3 p-3">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-sky-accent/15 text-sky-accent">{icon}</div>
      <div>
        <div className="text-[13px] font-semibold text-white">
          {n}. {title}
        </div>
        <p className="mt-0.5 text-[12px] leading-snug text-txt-dim">{children}</p>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ playback
function Playback(p: {
  res: ScenarioResult
  t: number
  setT: (t: number) => void
  playing: boolean
  setPlaying: (b: boolean) => void
  speed: number
  setSpeed: (s: number) => void
}) {
  const { res, t } = p
  const end = res.frames.length - 1
  const i = Math.min(end, Math.floor(t))
  const f = res.frames[i]
  const nf = res.frames[i + 1]
  const frac = t - i
  const smartCars = useMemo(() => lerpCars(f.smart.veh, nf?.smart.veh, frac), [f, nf, frac])
  const fixedCars = useMemo(() => lerpCars(f.fixed.veh, nf?.fixed.veh, frac), [f, nf, frac])
  const sCol = signalColours(f.smart.signal)
  const fCol = signalColours(f.fixed.signal)
  const roads = f.smart.roads

  // latest smart decision (green start) up to now, and the green elapsed on each side
  const decision = [...res.events].reverse().find((e) => e.t <= t && e.kind === 'phase_start')
  const sGreenSince = decision?.t ?? 0
  const fixedStart = [...res.fixed_events].reverse().find((e) => e.t <= t)
  const sStage = f.smart.signal[1]

  // the road the smart controller would pick next / is serving: rank by priority index
  const ranking = APPROACHES.map((a) => ({ a, idx: f.smart.priority[a] ?? 0 })).sort((x, y) => y.idx - x.idx)
  const maxIdx = Math.max(1, ...ranking.map((r) => r.idx))

  const sQueue = APPROACHES.reduce((n, a) => n + roads[a].queued, 0)
  const fQueue = APPROACHES.reduce((n, a) => n + f.fixed.queued[a], 0)

  return (
    <>
      {/* ---------------------------------------------------- two junctions */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title={
            <>
              <Brain size={14} className="text-sky-accent" /> Smart signals <span className="font-normal text-txt-dim">· this system</span>
            </>
          }
          actions={<span className="num text-[12px] text-txt-dim">{sQueue} queued</span>}
          className="h-[560px]"
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5 text-[12px]">
              <GreenBadge road={f.smart.signal[0]} stage={sStage} />
              <span className="num text-txt-dim">{sStage === 0 ? `${Math.max(0, t - sGreenSince).toFixed(0)} s` : ''}</span>
              {f.smart.signal[2] && sStage > 0 && (
                <span className="flex items-center gap-1 text-warn">
                  <ArrowRight size={12} /> {APPROACH_LABEL[f.smart.signal[2]]} next
                </span>
              )}
              <span className="ml-auto text-[11px] text-txt-mute">green length follows the queue</span>
            </div>
            <div className="min-h-0 flex-1">
              <ScenarioJunction
                section={res.section_m}
                cars={smartCars}
                backlog={f.smart.backlog}
                signal={sCol}
                highlight={sStage === 0 ? f.smart.signal[0] : null}
                labels={Object.fromEntries(APPROACHES.map((a) => [a, `${roads[a].queued} queued → ${roads[a].predicted} in ${res.predict_s}s`])) as Record<Approach, string>}
              />
            </div>
          </div>
        </Panel>
        <Panel
          title={
            <>
              <Timer size={14} className="text-txt-dim" /> Fixed timer <span className="font-normal text-txt-dim">· {res.fixed_green_s.north} s each, in turn</span>
            </>
          }
          actions={<span className="num text-[12px] text-txt-dim">{fQueue} queued</span>}
          className="h-[560px]"
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5 text-[12px]">
              <GreenBadge road={f.fixed.signal[0]} stage={f.fixed.signal[1]} />
              <span className="num text-txt-dim">{f.fixed.signal[1] === 0 && fixedStart ? `${Math.max(0, t - fixedStart.t).toFixed(0)} s` : ''}</span>
              <span className="ml-auto text-[11px] text-txt-mute">same cars, same moments — only the signals differ</span>
            </div>
            <div className="min-h-0 flex-1">
              <ScenarioJunction
                section={res.section_m}
                cars={fixedCars}
                backlog={f.fixed.backlog}
                signal={fCol}
                highlight={f.fixed.signal[1] === 0 ? f.fixed.signal[0] : null}
                labels={Object.fromEntries(APPROACHES.map((a) => [a, `${f.fixed.queued[a]} queued`])) as Record<Approach, string>}
              />
            </div>
          </div>
        </Panel>
      </div>

      {/* ---------------------------------------------------- controls + legend */}
      <div className="panel flex flex-wrap items-center gap-3 px-3 py-2">
        <button className="btn btn-primary w-24 justify-center" onClick={() => (t >= end ? (p.setT(0), p.setPlaying(true)) : p.setPlaying(!p.playing))}>
          {p.playing ? <Pause size={13} /> : <Play size={13} />} {p.playing ? 'Pause' : t >= end ? 'Replay' : 'Play'}
        </button>
        <button className="btn" onClick={() => p.setT(0)} title="Back to the start">
          <RotateCcw size={13} />
        </button>
        <div className="flex gap-1">
          {SPEEDS.map((s) => (
            <button key={s} className={`tab ${p.speed === s ? 'tab-active' : ''}`} onClick={() => p.setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={end}
          step={0.1}
          value={t}
          onChange={(e) => p.setT(Number(e.target.value))}
          className="min-w-[160px] flex-1 accent-sky-400"
          aria-label="Scenario time"
        />
        <span className="num w-24 text-right text-[13px] text-white">
          {mmss(t)} / {mmss(end)}
        </span>
        <span className="flex flex-wrap items-center gap-3 text-[11px] text-txt-dim">
          {SPEED_BANDS.map((b) => (
            <span key={b.label} className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: b.colour }} />
              {b.label}
            </span>
          ))}
        </span>
      </div>

      {/* ---------------------------------------------------- why + prediction */}
      <div className="grid gap-3 xl:grid-cols-[1.1fr_1fr]">
        <Panel title="Why this road has green" bodyClassName="p-3 space-y-3">
          <div className="rounded-md border border-line-soft bg-ink-850 px-3 py-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
              <span className="rounded border border-ok/50 bg-ok/10 px-1.5 py-px text-[11px] font-semibold text-ok">
                {APPROACH_LABEL[decision?.approach ?? f.smart.signal[0]]} given green
              </span>
              {decision && <span className="num text-[11px] font-normal text-txt-mute">at {mmss(decision.t)}</span>}
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-txt">
              {decision ? decision.reason : `${APPROACH_LABEL[f.smart.signal[0]]} starts the scenario with green; from the first change on, every green is chosen by the priority engine.`}
            </p>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[12px]">
              <span className="font-medium text-white">Priority right now</span>
              <span className="text-[11px] text-txt-mute">queue, waiting time, congestion and time since last green</span>
            </div>
            <div className="space-y-1.5">
              {ranking.map(({ a, idx }, k) => (
                <div key={a} className="flex items-center gap-2 text-[12px]">
                  <span className="w-12 text-white">{APPROACH_LABEL[a]}</span>
                  <div className="h-3 flex-1 overflow-hidden rounded-sm bg-ink-800">
                    <div
                      className="h-full rounded-sm transition-[width] duration-300"
                      style={{ width: `${(idx / maxIdx) * 100}%`, background: k === 0 ? 'rgb(var(--accent))' : 'rgb(var(--txt-mute))' }}
                    />
                  </div>
                  <span className="num w-8 text-right text-white">{idx.toFixed(0)}</span>
                  <span className="w-24 text-[11px] text-txt-dim">
                    {sCol[a] === 0 ? 'green now' : a === f.smart.signal[2] ? 'switching to it' : a === ranking.find((r) => sCol[r.a] !== 0)?.a ? 'next in line' : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel title={`Congestion forecast from car speeds · next ${res.predict_s} s`} bodyClassName="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="text-[11px] text-txt-dim">
              <tr className="border-b border-line-soft">
                <th className="px-3 py-1.5 text-left font-normal">Road</th>
                <th className="text-right font-normal">Queued</th>
                <th className="text-right font-normal">Approaching</th>
                <th className="text-right font-normal">Avg speed</th>
                <th className="text-right font-normal">In {res.predict_s} s</th>
                <th className="px-3 text-left font-normal">Outlook</th>
              </tr>
            </thead>
            <tbody>
              {APPROACHES.map((a) => {
                const r = roads[a]
                const up = r.predicted > r.queued
                const down = r.predicted < r.queued
                return (
                  <tr key={a} className="border-b border-line-soft/60">
                    <td className="px-3 py-1.5">
                      <span className="flex items-center gap-1.5 text-white">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ background: ['#30a46c', '#f5a524', '#e5484d'][sCol[a]] }} />
                        {APPROACH_LABEL[a]}
                      </span>
                    </td>
                    <td className="num text-right text-white">{r.queued}</td>
                    <td className="num text-right text-txt">{r.moving}</td>
                    <td className="num text-right">
                      {r.speed_kmh === null ? (
                        <span className="text-txt-mute">—</span>
                      ) : (
                        <span className={r.slowing ? 'text-warn' : 'text-txt'} title={r.free_kmh ? `free-flow speed of these cars ≈ ${r.free_kmh} km/h` : undefined}>
                          {r.speed_kmh} km/h
                        </span>
                      )}
                    </td>
                    <td className="num text-right">
                      <span className={`inline-flex items-center gap-1 ${up ? 'text-crit' : down ? 'text-ok' : 'text-txt'}`}>
                        {up ? <TrendingUp size={12} /> : down ? <TrendingDown size={12} /> : null}
                        {r.predicted}
                      </span>
                    </td>
                    <td className="px-3">
                      <span className={`inline-block rounded border px-1.5 py-px text-[10px] font-medium ${STATE_STYLE[r.predicted_state].cls}`}>
                        {STATE_STYLE[r.predicted_state].label}
                      </span>
                      {r.slowing && <span className="ml-1.5 text-[10px] text-warn">slowing down</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="px-3 py-2 text-[11px] leading-relaxed text-txt-mute">
            <b className="text-txt-dim">In {res.predict_s} s</b> = cars queued now + approaching cars whose distance to the back of the queue ÷ their speed is under{' '}
            {res.predict_s} s (minus the cars a green lets through). Approaching cars slowing well below their normal speed are the first sign of congestion.
            The smart controller uses the same look-ahead over the next {res.lookahead_s} s when it ranks the roads.
          </p>
        </Panel>
      </div>

      {/* ---------------------------------------------------- results */}
      <Results res={res} t={t} />
    </>
  )
}

function GreenBadge({ road, stage }: { road: Approach; stage: number }) {
  const txt = stage === 0 ? `${APPROACH_LABEL[road]} green` : stage === 1 ? `${APPROACH_LABEL[road]} yellow` : 'All red (clearing the junction)'
  const cls = stage === 0 ? 'border-ok/50 bg-ok/10 text-ok' : stage === 1 ? 'border-warn/50 bg-warn/10 text-warn' : 'border-crit/50 bg-crit/10 text-crit'
  return <span className={`rounded border px-1.5 py-px text-[11px] font-semibold ${cls}`}>{txt}</span>
}

function Results({ res, t }: { res: ScenarioResult; t: number }) {
  const { smart, fixed, less_waiting_pct } = res.summary
  const rows: { label: string; s: number; f: number; unit: string; better: 'lower' | 'higher' }[] = [
    { label: 'Average wait per car', s: smart.mean_wait_s, f: fixed.mean_wait_s, unit: 's', better: 'lower' },
    { label: 'Average cars queued', s: smart.avg_queue, f: fixed.avg_queue, unit: '', better: 'lower' },
    { label: 'Longest queue', s: smart.longest_queue, f: fixed.longest_queue, unit: 'cars', better: 'lower' },
    { label: 'Cars through the junction', s: smart.vehicles_through, f: fixed.vehicles_through, unit: '', better: 'higher' },
  ]
  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_1.2fr]">
      <Panel title={`Result over the whole ${mmss(res.frames.length - 1)} scenario`} bodyClassName="p-3 space-y-3">
        {less_waiting_pct !== null && (
          <div className={`rounded-md border px-3 py-2 ${less_waiting_pct > 0 ? 'border-ok/40 bg-ok/10' : 'border-warn/40 bg-warn/10'}`}>
            <div className={`num text-[26px] font-semibold leading-none ${less_waiting_pct > 0 ? 'text-ok' : 'text-warn'}`}>
              {less_waiting_pct > 0 ? `${less_waiting_pct.toFixed(0)}% less waiting` : `${Math.abs(less_waiting_pct).toFixed(0)}% more waiting`}
            </div>
            <div className="mt-1 text-[12px] text-txt-dim">with smart signals than with the fixed timer, for exactly the same cars</div>
          </div>
        )}
        <table className="w-full text-[12px]">
          <thead className="text-[11px] text-txt-dim">
            <tr>
              <th className="py-1 text-left font-normal" />
              <th className="text-right font-normal text-sky-accent">Smart</th>
              <th className="text-right font-normal">Fixed timer</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const sBetter = r.better === 'lower' ? r.s < r.f : r.s > r.f
              return (
                <tr key={r.label} className="border-t border-line-soft/60">
                  <td className="py-1.5 text-txt">{r.label}</td>
                  <td className={`num text-right ${sBetter ? 'font-semibold text-ok' : 'text-white'}`}>
                    {r.s} {r.unit}
                  </td>
                  <td className="num text-right text-txt-dim">
                    {r.f} {r.unit}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="text-[11px] leading-relaxed text-txt-mute">
          Model estimate: each car is simulated with its own speed, acceleration and safe gap (Intelligent Driver Model). Cars still waiting at the end count
          with the time they have waited so far. Signal timing as set under Live simulation &amp; settings: yellow {res.timing.yellow_s} s, all-red{' '}
          {res.timing.clearance_s} s, greens {res.timing.min_green_s}–{res.timing.max_green_s} s, no road waits more than {res.timing.starvation_s} s.
        </p>
      </Panel>
      <Panel title="Cars queued over time (all roads)" bodyClassName="p-2">
        <div className="h-[250px]">
          <ResponsiveContainer>
            <LineChart data={res.series} margin={{ top: 8, right: 16, left: -10, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} strokeDasharray="3 3" />
              <XAxis dataKey="t" tickFormatter={mmss} stroke={CHART.axis} tick={CHART.tick} />
              <YAxis stroke={CHART.axis} tick={CHART.tick} allowDecimals={false} />
              <Tooltip {...CHART.tooltip} labelFormatter={(v) => mmss(Number(v))} />
              <ReferenceLine x={Math.round(t / 5) * 5} stroke="rgb(var(--accent))" strokeDasharray="4 3" />
              <Line dataKey="fixed" name="Fixed timer" stroke="#ff8a3d" dot={false} strokeWidth={2} isAnimationActive={false} />
              <Line dataKey="smart" name="Smart signals" stroke="#3cc4ff" dot={false} strokeWidth={2.2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="flex gap-4 px-2 pb-1 text-[11px] text-txt-dim">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#3cc4ff]" /> Smart signals</span>
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#ff8a3d]" /> Fixed timer</span>
          <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t border-dashed border-sky-accent" /> now</span>
        </div>
      </Panel>
    </div>
  )
}

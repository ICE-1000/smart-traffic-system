/**
 * Structured traffic report, downloadable as PDF or Excel.
 *
 * Combines the live snapshot with everything the backend stores: speed / travel-time indices,
 * the smart-decision log, signal history, smart-vs-fixed evaluation (current
 * and past runs), congestion breakdown, the last hour of traffic, time-of-day periods, the
 * demand forecast, camera vehicle counts, alerts, cameras and system events.
 * Every source is optional: if one fails, its section says "Not available" and the rest still prints.
 * The PDF / Excel libraries are loaded on demand.
 */
import { api } from '../services/api'
import { APPROACHES, type Approach, type Snapshot } from '../types/traffic'
import { APPROACH_LABEL, CATEGORY_LABEL, clock, clockSec, secs } from './format'

type Cell = string | number | null

export interface ReportSection {
  title: string
  /** Excel sheet name (max 31 chars, unique) */
  sheet: string
  /** one-line explanation printed under the title */
  note?: string
  kv?: [string, Cell][]
  head?: string[]
  rows?: Cell[][]
  empty?: string
  /** PDF shows only the first N rows (the Excel sheet has them all) */
  pdfLimit?: number
  /** too long for the PDF: Excel only */
  excelOnly?: boolean
}

export interface Report {
  title: string
  meta: [string, string][]
  note: string | null
  sections: ReportSection[]
  footer: string
  fileBase: string
}

// ------------------------------------------------------------------ backend shapes (only what we read)
interface IndicesResp {
  config: { free_flow_kmh: number; default_section_m: number; window_s: number; min_samples: number }
  approaches: Record<Approach, { samples: number; mean_delay_s: number | null; ci: number | null; tti: number | null; section_m: number; free_flow_s: number | null; vehicles_in_section?: number | null; density_vpkm?: number | null }>
}
interface DecisionRec { ts: number; source: string; recommended: Approach | null; next_recommended: Approach | null; rule: string; reason: string }
interface EvalSide {
  arrived: number; departed: number; throughput_vph: number; mean_delay_s: number; vehicle_hours_delay: number
  queued_now: number; stop_rate: number; max_queue: Record<Approach, number>; per_approach_mean_delay_s: Record<Approach, number | null>
}
interface EvaluationResp {
  run_started: number; elapsed_s: number; warming_up: boolean
  inputs: Record<Approach, { rate_vpm: number; heavy_share: number; source: string }>
  adaptive: EvalSide; fixed: EvalSide
  improvement_pct: Record<'mean_delay' | 'vehicle_hours_delay' | 'stop_rate' | 'throughput', number | null>
  fixed_plan: { order: Approach[]; green_s: Record<Approach, number>; cycle_s: number }
}
interface EvalRun {
  run_started: number; saved: number; elapsed_s: number; sources: string
  adaptive_mean_delay_s: number; fixed_mean_delay_s: number; adaptive_vehicle_hours: number; fixed_vehicle_hours: number
  improvement_pct: Record<'mean_delay' | 'vehicle_hours_delay' | 'stop_rate' | 'throughput', number | null>
}
interface CongestionResp {
  config: { weights: Record<string, number>; thresholds: Record<string, number> }
  approaches: Record<Approach, { score: number; category: keyof typeof CATEGORY_LABEL; contributions: Record<string, number> }>
}
interface HistoryResp { sources: string[]; bucket_s: number; buckets: Record<string, number>[] }
interface PeriodRow { period: string; label: string; approach: string; samples: number; minutes: number; mean_queue: number; mean_wait_s: number; mean_arrival_vph: number; mean_ci: number | null; mean_delay_s: number | null; sources: string[] }
interface PeriodsResp { days: number; timezone: string; rows: PeriodRow[] }
interface ForecastResp { method: string; horizon_min: number; approaches: Record<Approach, { history: { ts: number; vph: number }[]; forecast: { ts: number; vph: number }[]; mae_vph: number | null; enough_data: boolean }> }
interface DetectionRec { ts: number; first_seen: number; camera_id: string; approach: Approach; track_id: number; object_class: string; confidence: number; departed: boolean; wait_s: number | null }
interface IncidentRec { kind: string; approach: Approach | null; severity: string; started: number; ended: number | null; message: string; acknowledged?: boolean }
interface IncidentsResp { active: IncidentRec[]; history: IncidentRec[] }
interface SysEvent { ts: number; level: string; component: string; message: string }

interface Extra {
  indices: IndicesResp | null
  decisions: DecisionRec[] | null
  evaluation: EvaluationResp | null
  runs: EvalRun[] | null
  congestion: CongestionResp | null
  hist5: HistoryResp | null
  hist1: HistoryResp | null
  periods: PeriodsResp | null
  forecast: ForecastResp | null
  detections: DetectionRec[] | null
  incidents: IncidentsResp | null
  events: SysEvent[] | null
}

const safe = <T,>(p: string) => api.get<T>(p).catch((e) => (console.warn('Report: could not load', p, e), null))

export async function fetchReportExtra(): Promise<Extra> {
  const [indices, decisions, evaluation, runs, congestion, hist5, hist1, periods, forecast, detections, incidents, events] =
    await Promise.all([
      safe<IndicesResp>('/api/indices'),
      safe<DecisionRec[]>('/api/priority/history?limit=500'),
      safe<EvaluationResp>('/api/evaluation'),
      safe<EvalRun[]>('/api/evaluation/runs?limit=50'),
      safe<CongestionResp>('/api/congestion'),
      safe<HistoryResp>('/api/traffic/history?minutes=60&bucket_s=300'),
      safe<HistoryResp>('/api/traffic/history?minutes=60&bucket_s=60'),
      safe<PeriodsResp>('/api/analytics/periods?days=7'),
      safe<ForecastResp>('/api/analytics/forecast?horizon=15'),
      safe<DetectionRec[]>('/api/vision/detections?limit=1000'),
      safe<IncidentsResp>('/api/incidents?status=all&limit=200'),
      safe<SysEvent[]>('/api/system/events?limit=100'),
    ])
  return { indices, decisions, evaluation, runs, congestion, hist5, hist1, periods, forecast, detections, incidents, events }
}

// ------------------------------------------------------------------ helpers
const RULE_TEXT: Record<string, string> = {
  demand: 'Busiest road',
  first_come: 'First come, first served',
  starvation: 'Waited too long (fairness rule)',
  max_skip: 'Skipped too often (fairness rule)',
  no_data: 'No data - fallback order',
  no_demand: 'No traffic - holding',
}
const SOURCE_TEXT: Record<string, string> = { vision: 'Camera (AI)', demo: 'Simulated', model: 'Estimated', none: 'No data', mixed: 'Camera + simulated' }
const STAGE_TEXT: Record<string, string> = { green: 'Green', yellow: 'Yellow', all_red: 'All red (clearance)' }
const STATE_TEXT = { free: 'Free flow', moderate: 'Moderate', congested: 'Congested' } as const
const FACTOR_TEXT: Record<string, string> = {
  queue_count: 'Vehicles waiting',
  wait_time: 'Waiting time',
  queue_length: 'Queue length',
  arrival_rate: 'Arrivals',
  net_growth: 'Queue growth',
}
const NA = 'Not available (data source did not respond).'

const road = (a: Approach | string | null | undefined) => (a ? (APPROACH_LABEL[a as Approach] ?? (a === 'all' ? 'All roads' : String(a))) : '-')
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const words = (s: string) => cap(String(s ?? '').replace(/_/g, ' '))
const isNum = (v: unknown): v is number => typeof v === 'number' && !Number.isNaN(v)
const r0 = (v: number | null | undefined): Cell => (isNum(v) ? Math.round(v) : null)
const r1 = (v: number | null | undefined): Cell => (isNum(v) ? Math.round(v * 10) / 10 : null)
const r2 = (v: number | null | undefined): Cell => (isNum(v) ? Math.round(v * 100) / 100 : null)
const pct = (v: number | null | undefined): Cell => (isNum(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : null)
const share = (n: number, d: number): Cell => (d ? `${Math.round((n / d) * 100)}%` : null)
const dateTime = (ts: number) => new Date(ts * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium', hour12: false })
const dateShort = (ts: number) => new Date(ts * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short', hour12: false })

/** Average travel speed through the monitored section: distance / (free-flow time + measured delay). */
function travelSpeedKmh(section_m: number | null | undefined, freeFlow_s: number | null | undefined, delay_s: number | null | undefined) {
  if (!isNum(section_m) || !isNum(freeFlow_s) || !isNum(delay_s) || freeFlow_s + delay_s <= 0) return null
  return (section_m / (freeFlow_s + delay_s)) * 3.6
}

// ------------------------------------------------------------------ build
export function buildReport(s: Snapshot, x: Extra): Report {
  const t = s.totals
  const ap = APPROACHES.map((a) => s.approaches[a])
  const longestWait = Math.max(...ap.map((a) => a.measurement.max_wait_s))
  const sig = s.signal
  const siteName = s.site?.name ?? s.intersection.name
  const ffKmh = x.indices?.config.free_flow_kmh ?? null
  const sectionOf = (a: Approach) => x.indices?.approaches[a]?.section_m ?? s.approaches[a].indices.section_m
  const freeFlowOf = (a: Approach) => x.indices?.approaches[a]?.free_flow_s ?? s.approaches[a].indices.free_flow_s

  // live speed per road
  const speedNow = Object.fromEntries(
    APPROACHES.map((a) => {
      const i = x.indices?.approaches[a] ?? s.approaches[a].indices
      return [a, travelSpeedKmh(i.section_m, i.free_flow_s, i.mean_delay_s)]
    }),
  ) as Record<Approach, number | null>
  const speeds = APPROACHES.map((a) => speedNow[a]).filter(isNum)
  const avgSpeed = speeds.length ? speeds.reduce((p, c) => p + c, 0) / speeds.length : null
  const slowest = APPROACHES.filter((a) => isNum(speedNow[a])).sort((a, b) => speedNow[a]! - speedNow[b]!)[0]
  // live density per road: vehicles in the section / section length (veh/km)
  const densityNow = Object.fromEntries(APPROACHES.map((a) => [a, (x.indices?.approaches[a] ?? s.approaches[a].indices).density_vpkm ?? null])) as Record<Approach, number | null>
  const densest = APPROACHES.filter((a) => isNum(densityNow[a])).sort((a, b) => densityNow[b]! - densityNow[a]!)[0]

  const d = new Date(s.ts * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
  const sections: ReportSection[] = []
  const appendix: ReportSection[] = []
  let n = 0
  // Excel-only sections become appendices so the PDF numbering has no gaps.
  const add = (sec: ReportSection) =>
    sec.excelOnly
      ? appendix.push({ ...sec, title: `Appendix ${String.fromCharCode(65 + appendix.length)}. ${sec.title}` })
      : sections.push({ ...sec, title: `${++n}. ${sec.title}` })

  // 1. Summary ---------------------------------------------------------------
  const activeAlerts = (x.incidents?.active ?? s.incidents.filter((i) => !i.ended)).length
  const ev = x.evaluation
  add({
    title: 'Summary',
    sheet: 'Summary',
    kv: [
      ['Green light now', `${road(sig.current)} (${STAGE_TEXT[sig.stage] ?? sig.stage})`],
      ['Next recommended', road(s.priority.next_recommended)],
      ['Busiest road', `${road(t.most_congested.approach)} - ${CATEGORY_LABEL[t.most_congested.category]}`],
      ['Vehicles waiting', t.queued],
      ['Average wait (s)', r0(t.avg_wait_s)],
      ['Longest wait (s)', r0(longestWait)],
      ['Average travel speed (km/h, est.)', r1(avgSpeed)],
      ['Slowest road', slowest ? `${road(slowest)} - ${r1(speedNow[slowest])} km/h` : null],
      ['Most crowded road (density)', densest ? `${road(densest)} - ${r1(densityNow[densest])} veh/km` : null],
      ['Vehicles in view', t.vehicles_in_view],
      ['Heavy / light vehicles in view', `${t.heavy_in_view} / ${t.light_in_view}`],
      ['Vehicles counted so far', t.vehicles_detected],
      ['Smart decisions logged', x.decisions?.length ?? null],
      ['Delay saved vs fixed timing', ev && !ev.warming_up ? pct(ev.improvement_pct.mean_delay) : null],
      ['Jammed roads', t.critical_approaches],
      ['Roads backed up to limit', t.spillback_approaches],
      ['Cameras online', `${t.cameras_online} of ${t.cameras_total}`],
      ['Active alerts', activeAlerts],
    ],
  })

  // 2. Roads now --------------------------------------------------------------
  add({
    title: 'Roads right now',
    sheet: 'Roads',
    head: ['Road', 'Signal', 'Traffic', 'Waiting (veh)', 'Queue (m)', 'Avg wait (s)', 'Longest wait (s)', 'Speed (km/h, est.)', 'Density (veh/km)', 'In view', 'Heavy', 'Light', 'Pedestrians', 'Arrivals /min', 'Departures /min', 'Moving share', 'Since last green (s)', 'Data'],
    rows: ap.map((a) => {
      const m = a.measurement
      return [
        road(a.approach), cap(a.signal), CATEGORY_LABEL[a.congestion.category], m.queue_count, r0(m.queue_length_m), r0(m.avg_wait_s), r0(m.max_wait_s),
        r1(speedNow[a.approach]), r1(densityNow[a.approach]), m.vehicles_in_view, m.heavy_vehicles, m.light_vehicles, m.pedestrians_in_view, r1(m.arrival_rate_vpm), r1(m.departure_rate_vpm),
        share(m.moving_ratio * 100, 100), r0(a.time_since_served_s), SOURCE_TEXT[m.source] ?? m.source,
      ]
    }),
  })

  // 3. Speeds and travel time -------------------------------------------------
  add({
    title: 'Speed, travel time and density',
    sheet: 'Speeds',
    note: `Average speed = section length / (free-flow time + measured delay). Free-flow speed ${ffKmh ?? '-'} km/h (set in System Settings). Density = vehicles in the section / section length (veh/km). Congestion index = mean delay / free-flow time. Cameras do not measure individual vehicle speeds in km/h.`,
    head: ['Road', 'Section (m)', 'Free-flow time (s)', 'Mean delay (s)', 'Travel time (s)', 'Avg speed (km/h)', 'Speed vs free flow', 'Travel time index', 'Congestion index', 'Vehicles in section', 'Density (veh/km)', 'Vehicles sampled'],
    rows: APPROACHES.map((a) => {
      const i = x.indices?.approaches[a] ?? s.approaches[a].indices
      const tt = isNum(i.free_flow_s) && isNum(i.mean_delay_s) ? i.free_flow_s + i.mean_delay_s : null
      return [road(a), r0(i.section_m), r1(i.free_flow_s), r1(i.mean_delay_s), r1(tt), r1(speedNow[a]), isNum(speedNow[a]) && ffKmh ? share(speedNow[a]!, ffKmh) : null, r2(i.tti), r2(i.ci), i.vehicles_in_section ?? null, r1(i.density_vpkm), i.samples]
    }),
  })

  // 4. Speed over the last hour ----------------------------------------------
  const hist = x.hist5?.buckets ?? []
  add({
    title: 'Speed over the last hour (5-minute average)',
    sheet: 'Speed trend',
    note: 'Estimated average speed per road from the delay recorded in each 5-minute period.',
    head: ['Time', ...APPROACHES.map((a) => `${road(a)} (km/h)`)],
    rows: hist.map((b) => [clock(b.ts), ...APPROACHES.map((a) => r1(travelSpeedKmh(sectionOf(a), freeFlowOf(a), b[`${a}_delay`])))]),
    empty: x.hist5 ? 'No traffic history recorded in the last hour.' : NA,
  })

  // 6. Smart decision now -------------------------------------------------------
  add({
    title: 'Smart decision right now',
    sheet: 'Decision now',
    kv: [
      ['Recommended road', road(s.priority.recommended)],
      ['Next road', road(s.priority.next_recommended)],
      ['Rule applied', RULE_TEXT[s.priority.rule] ?? s.priority.rule],
      ['Reason', s.priority.reason],
    ],
  })
  add({
    title: 'How each road was ranked',
    sheet: 'Ranking',
    head: ['Rank', 'Road', 'Priority index', 'Congestion score', 'Waiting (veh)', 'Avg wait (s)', 'First car wait (s)', 'Since last green (s)', 'Eligible', 'Note'],
    rows: s.priority.ranking.map((r, i) => [i + 1, road(r.approach), r1(r.priority_index), r1(r.congestion_score), r.queue_count, r0(r.avg_wait_s), r0(r.first_arrival_wait_s), r0(r.time_since_served_s), r.eligible ? 'Yes' : 'No', cap(r.note)]),
  })

  // 7. Smart decisions summary + log ----------------------------------------------
  const dec = x.decisions ?? []
  if (dec.length) {
    const byRoad = APPROACHES.map((a) => [a, dec.filter((r) => r.recommended === a).length] as const)
    const rules = [...new Set(dec.map((r) => r.rule))]
    const span = dec.length > 1 ? dec[0].ts - dec[dec.length - 1].ts : 0
    add({
      title: 'Smart decisions - summary',
      sheet: 'Decisions summary',
      note: `${dec.length} decisions from ${clockSec(dec[dec.length - 1].ts)} to ${clockSec(dec[0].ts)} (${secs(span)}).`,
      head: ['Group', 'Item', 'Decisions', 'Share'],
      rows: [
        ...byRoad.map(([a, c]) => ['Road chosen', road(a), c, share(c, dec.length)] as Cell[]),
        ...rules.map((r) => {
          const c = dec.filter((d2) => d2.rule === r).length
          return ['Rule applied', RULE_TEXT[r] ?? r, c, share(c, dec.length)] as Cell[]
        }),
      ],
    })
  }
  add({
    title: 'Smart decisions - log',
    sheet: 'Decision log',
    head: ['Time', 'Road chosen', 'Next', 'Rule', 'Data', 'Reason'],
    rows: dec.map((r) => [clockSec(r.ts), road(r.recommended), road(r.next_recommended), RULE_TEXT[r.rule] ?? r.rule, SOURCE_TEXT[r.source] ?? r.source, r.reason]),
    empty: x.decisions ? 'No decisions recorded yet.' : NA,
    pdfLimit: 25,
  })

  // 8. Signal timing + changes ------------------------------------------------------
  const served = APPROACHES.reduce((p, a) => p + (sig.served_seconds[a] ?? 0), 0)
  add({
    title: 'Signal timing',
    sheet: 'Timing',
    kv: [
      ['Current green', `${road(sig.current)} - ${STAGE_TEXT[sig.stage] ?? sig.stage} for ${secs(sig.stage_elapsed_s)}`],
      ['Green time band now', sig.green_interval_s ? `${sig.green_interval_s[0]}-${sig.green_interval_s[1]} s (${sig.green_state ? STATE_TEXT[sig.green_state] : ''})` : '-'],
      ...(['free', 'moderate', 'congested'] as const).map((k): [string, Cell] => [`Green band: ${STATE_TEXT[k]}`, `${sig.intervals[k][0]}-${sig.intervals[k][1]} s`]),
      ['Yellow (s)', sig.config.yellow_s],
      ['All-red clearance (s)', sig.config.clearance_s],
      ...(sig.preemption ? [['Priority override', `${road(sig.preemption.approach)} - ${sig.preemption.reason}`] as [string, Cell]] : []),
      ...APPROACHES.map((a): [string, Cell] => [`Green time given: ${road(a)}`, `${r0(sig.served_seconds[a] ?? 0)} s (${share(sig.served_seconds[a] ?? 0, served) ?? '-'})`]),
    ],
  })
  add({
    title: 'Recent signal changes',
    sheet: 'Signal changes',
    head: ['Time', 'Road', 'Event', 'Reason'],
    rows: sig.events.map((e) => [clockSec(e.ts), road(e.approach), words(e.kind), e.reason]),
    empty: 'No signal changes recorded yet.',
    pdfLimit: 20,
  })

  // 9. Smart vs fixed ------------------------------------------------------------------
  if (!ev) add({ title: 'Smart vs fixed timing', sheet: 'Smart vs fixed', rows: [], empty: NA })
  else if (ev.warming_up) add({ title: 'Smart vs fixed timing', sheet: 'Smart vs fixed', rows: [], empty: `Comparison still warming up (${secs(ev.elapsed_s)} elapsed).` })
  else {
    add({
      title: 'Smart vs fixed timing',
      sheet: 'Smart vs fixed',
      note: `The same arriving traffic is run through the smart signal and a fixed ${ev.fixed_plan.cycle_s} s cycle for ${secs(ev.elapsed_s)}. Positive change = smart is better.`,
      head: ['Measure', 'Smart (adaptive)', 'Fixed timing', 'Change'],
      rows: [
        ['Vehicles arrived', ev.adaptive.arrived, ev.fixed.arrived, null],
        ['Vehicles served', ev.adaptive.departed, ev.fixed.departed, null],
        ['Still waiting', ev.adaptive.queued_now, ev.fixed.queued_now, null],
        ['Average delay (s)', r1(ev.adaptive.mean_delay_s), r1(ev.fixed.mean_delay_s), pct(ev.improvement_pct.mean_delay)],
        ['Vehicle-hours of delay', r2(ev.adaptive.vehicle_hours_delay), r2(ev.fixed.vehicle_hours_delay), pct(ev.improvement_pct.vehicle_hours_delay)],
        ['Stop rate', r2(ev.adaptive.stop_rate), r2(ev.fixed.stop_rate), pct(ev.improvement_pct.stop_rate)],
        ['Throughput (veh/h)', r0(ev.adaptive.throughput_vph), r0(ev.fixed.throughput_vph), pct(ev.improvement_pct.throughput)],
      ],
    })
    add({
      title: 'Smart vs fixed timing - by road',
      sheet: 'Smart vs fixed by road',
      head: ['Road', 'Arrivals /min', 'Heavy share', 'Data', 'Smart avg delay (s)', 'Fixed avg delay (s)', 'Smart longest queue', 'Fixed longest queue', 'Fixed green (s)'],
      rows: APPROACHES.map((a) => [
        road(a), r1(ev.inputs[a]?.rate_vpm), share((ev.inputs[a]?.heavy_share ?? 0) * 100, 100), SOURCE_TEXT[ev.inputs[a]?.source] ?? ev.inputs[a]?.source ?? null,
        r1(ev.adaptive.per_approach_mean_delay_s[a]), r1(ev.fixed.per_approach_mean_delay_s[a]), ev.adaptive.max_queue[a] ?? null, ev.fixed.max_queue[a] ?? null, r0(ev.fixed_plan.green_s[a]),
      ]),
    })
  }
  add({
    title: 'Past smart vs fixed runs',
    sheet: 'Past runs',
    head: ['Started', 'Saved', 'Length', 'Data', 'Smart delay (s)', 'Fixed delay (s)', 'Delay saved', 'Smart veh-hours', 'Fixed veh-hours', 'Throughput change'],
    rows: (x.runs ?? []).map((r) => [dateShort(r.run_started), dateShort(r.saved), secs(r.elapsed_s), SOURCE_TEXT[r.sources] ?? r.sources, r1(r.adaptive_mean_delay_s), r1(r.fixed_mean_delay_s), pct(r.improvement_pct.mean_delay), r2(r.adaptive_vehicle_hours), r2(r.fixed_vehicle_hours), pct(r.improvement_pct.throughput)]),
    empty: x.runs ? 'No saved runs yet.' : NA,
    pdfLimit: 15,
  })

  // 10. Congestion breakdown -------------------------------------------------------------
  const cg = x.congestion
  const factors = cg ? Object.keys(cg.config.weights) : []
  add({
    title: 'What is causing congestion',
    sheet: 'Congestion',
    note: 'Congestion score (0-100) per road and how many points each factor adds.',
    head: ['Road', 'Score', 'Level', ...factors.map((f) => `${FACTOR_TEXT[f] ?? words(f)} (pts)`)],
    rows: cg ? APPROACHES.map((a) => [road(a), r1(cg.approaches[a].score), CATEGORY_LABEL[cg.approaches[a].category] ?? cap(cg.approaches[a].category), ...factors.map((f) => r1(cg.approaches[a].contributions[f]))]) : [],
    empty: NA,
  })

  // 11. Last hour -------------------------------------------------------------------------
  const histRows = (h: HistoryResp | null) =>
    (h?.buckets ?? []).flatMap((b) =>
      APPROACHES.map((a) => [
        clock(b.ts), road(a), r1(b[`${a}_queue`]), r1(b[`${a}_wait`]), r1(b[`${a}_arrival`]), r1(b[`${a}_departure`]),
        isNum(b[`${a}_green`]) ? share(b[`${a}_green`] * 100, 100) : null, r1(b[`${a}_score`]), r1(b[`${a}_delay`]),
        r1(travelSpeedKmh(sectionOf(a), freeFlowOf(a), b[`${a}_delay`])),
      ]),
    )
  const histHead = ['Time', 'Road', 'Avg waiting (veh)', 'Avg wait (s)', 'Arrivals /min', 'Departures /min', 'Green share', 'Congestion score', 'Mean delay (s)', 'Speed (km/h, est.)']
  add({ title: 'Traffic over the last hour (5-minute average)', sheet: 'Last hour', head: histHead, rows: histRows(x.hist5), empty: x.hist5 ? 'No traffic history recorded in the last hour.' : NA, pdfLimit: 48 })
  add({ title: 'Traffic minute by minute (last hour)', sheet: 'Minute by minute', head: histHead, rows: histRows(x.hist1), empty: x.hist1 ? 'No data.' : NA, excelOnly: true })

  // 12. Time-of-day periods --------------------------------------------------------------------
  const pr = x.periods
  add({
    title: `Time of day (last ${pr?.days ?? 7} days)`,
    sheet: 'Time of day',
    note: pr ? `Peak and off-peak periods in ${pr.timezone} time.` : undefined,
    head: ['Period', 'Road', 'Minutes recorded', 'Avg waiting (veh)', 'Avg wait (s)', 'Arrivals (veh/h)', 'Mean delay (s)', 'Speed (km/h, est.)', 'Congestion index', 'Data'],
    rows: (pr?.rows ?? []).map((r) => [
      r.label, road(r.approach), r1(r.minutes), r2(r.mean_queue), r1(r.mean_wait_s), r0(r.mean_arrival_vph), r1(r.mean_delay_s),
      r.approach !== 'all' ? r1(travelSpeedKmh(sectionOf(r.approach as Approach), freeFlowOf(r.approach as Approach), r.mean_delay_s)) : null,
      r2(r.mean_ci), r.sources.map((s2) => SOURCE_TEXT[s2] ?? s2).join(', '),
    ]),
    empty: pr ? 'No data recorded yet.' : NA,
  })

  // 13. Forecast -----------------------------------------------------------------------------------
  const fc = x.forecast
  const at = (list: { ts: number; vph: number }[], i: number) => (list[i] ? r0(list[i].vph) : null)
  add({
    title: `Expected traffic (next ${fc?.horizon_min ?? 15} minutes)`,
    sheet: 'Forecast',
    note: fc ? `Arrivals per hour. Method: ${fc.method}.` : undefined,
    head: ['Road', 'Now (veh/h)', 'In 5 min', 'In 10 min', 'In 15 min', 'Typical error (veh/h)', 'Enough data'],
    rows: fc
      ? APPROACHES.map((a) => {
          const f = fc.approaches[a]
          return [road(a), f.history.length ? r0(f.history[f.history.length - 1].vph) : null, at(f.forecast, 4), at(f.forecast, 9), at(f.forecast, 14), r0(f.mae_vph), f.enough_data ? 'Yes' : 'No']
        })
      : [],
    empty: NA,
  })

  // 14. Vehicles seen by cameras ------------------------------------------------------------------
  const det = x.detections ?? []
  if (det.length) {
    const classes = [...new Set(det.map((r) => r.object_class))].sort()
    const roads = [...new Set(det.map((r) => r.approach))]
    const rows: Cell[][] = []
    for (const a of roads)
      for (const c of classes) {
        const g = det.filter((r) => r.approach === a && r.object_class === c)
        if (!g.length) continue
        const waits = g.map((r) => r.wait_s).filter(isNum)
        rows.push([road(a), cap(c), g.length, g.filter((r) => r.departed).length, waits.length ? r1(waits.reduce((p2, c2) => p2 + c2, 0) / waits.length) : null, r2(g.reduce((p2, r) => p2 + r.confidence, 0) / g.length)])
      }
    add({
      title: 'Vehicles seen by cameras',
      sheet: 'Vehicle types',
      note: `Last ${det.length} vehicles tracked, from ${clockSec(det[det.length - 1].ts)} to ${clockSec(det[0].ts)}.`,
      head: ['Road', 'Vehicle type', 'Seen', 'Crossed stop line', 'Avg wait (s)', 'Avg AI confidence'],
      rows,
    })
  } else add({ title: 'Vehicles seen by cameras', sheet: 'Vehicle types', rows: [], empty: x.detections ? 'No vehicles tracked yet.' : NA })
  add({
    title: 'Vehicle log (camera)',
    sheet: 'Vehicle log',
    head: ['Last seen', 'First seen', 'Camera', 'Road', 'Track', 'Type', 'AI confidence', 'Crossed stop line', 'Wait (s)'],
    rows: det.map((r) => [clockSec(r.ts), clockSec(r.first_seen), r.camera_id, road(r.approach), r.track_id, cap(r.object_class), r2(r.confidence), r.departed ? 'Yes' : 'No', r1(r.wait_s)]),
    empty: 'No vehicles tracked yet.',
    excelOnly: true,
  })

  // 15. Alerts ----------------------------------------------------------------------------------------
  const inc = x.incidents ? [...x.incidents.active, ...x.incidents.history.filter((h) => !x.incidents!.active.some((a) => a.started === h.started && a.kind === h.kind))] : s.incidents
  add({
    title: 'Alerts',
    sheet: 'Alerts',
    head: ['Started', 'Road', 'Type', 'Severity', 'Status', 'Duration', 'Message'],
    rows: inc.map((i) => [
      dateShort(i.started), road(i.approach), words(i.kind), cap(i.severity),
      i.ended ? 'Ended' : i.acknowledged ? 'Acknowledged' : 'Active', secs((i.ended ?? s.ts) - i.started), i.message,
    ]),
    empty: 'No alerts.',
    pdfLimit: 25,
  })

  // 16. Cameras + system ---------------------------------------------------------------------
  add({
    title: 'Cameras',
    sheet: 'Cameras',
    head: ['Camera', 'Road', 'Status', 'Detail', 'Sample footage', 'Camera fps', 'AI fps', 'Detection (ms)', 'Vehicles tracked', 'Reconnects'],
    rows: s.cameras.map((c) => [c.name, road(c.approach), words(c.status), c.detail, c.is_sample ? 'Yes' : 'No', r1(c.camera_fps), r1(c.vision?.processing_fps), r0(c.vision?.detection_ms), c.vision?.active_tracks ?? null, c.reconnects]),
    empty: 'No cameras configured.',
  })
  add({
    title: 'System health',
    sheet: 'System',
    kv: [
      ['AI model', `${s.system.ai_model_name} (${s.system.ai_model})`],
      ['Tracker', s.system.ai_tracker ?? '-'],
      ['Video processing', s.system.video_processing],
      ['Processing speed (fps)', r1(s.system.processing_fps)],
      ['Detection time (ms)', r0(s.system.detection_ms)],
      ['CPU (system %)', r0(s.system.system_cpu_percent)],
      ['Memory (system %)', r0(s.system.system_memory_percent)],
      ['Database', s.system.database],
      ['Running for', secs(s.system.uptime_s)],
    ],
  })
  add({
    title: 'System events',
    sheet: 'System events',
    head: ['Time', 'Level', 'Component', 'Message'],
    rows: (x.events ?? []).map((e) => [dateShort(e.ts), cap(e.level), cap(e.component), e.message]),
    empty: x.events ? 'No events.' : NA,
    pdfLimit: 15,
  })

  return {
    title: `Traffic report - ${siteName}`,
    meta: [
      ['Intersection', s.intersection.name],
      ['City', s.site?.city ?? 'Lusaka'],
      ['Generated', dateTime(s.ts)],
      ['Data source', SOURCE_TEXT[s.source] ?? s.source],
    ],
    note: s.source !== 'vision' ? 'Part of this data is simulated because not every road has a working camera.' : null,
    sections: [...sections, ...appendix],
    footer: 'Smart Traffic Management System - research and simulation prototype. Signal output is simulated and is not connected to real traffic lights.',
    fileBase: `traffic-report_${(s.site?.id ?? s.intersection.id).replace(/[^\w-]/g, '')}_${stamp}`,
  }
}

// ------------------------------------------------------------------ output
function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** The PDF's built-in fonts only cover Latin-1: replace what they can't draw. */
const pdfText = (v: Cell) =>
  (v == null ? '-' : String(v))
    .replace(/[→⇒]/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/[^\x20-\x7e\xa0-\xff\n]/g, '')

type RGB = [number, number, number]

export async function buildReportPdf(r: Report): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 40
  const ink: RGB = [26, 34, 51]
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const small = (text: string, yy: number, italic = true) => {
    doc.setFont('helvetica', italic ? 'italic' : 'normal').setFontSize(9).setTextColor(100, 100, 100)
    const lines = doc.splitTextToSize(pdfText(text), W - 2 * M) as string[]
    doc.text(lines, M, yy)
    return lines.length * 11
  }

  doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...ink)
  doc.text(pdfText(r.title), M, 48)
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(85, 85, 85)
  doc.text(pdfText(r.meta.map(([k, v]) => `${k}: ${v}`).join('   |   ')), M, 66)
  let y = 78
  if (r.note) {
    doc.setFillColor(255, 247, 230).rect(M, y, W - 2 * M, 20, 'F')
    doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(146, 64, 14).text(pdfText(r.note), M + 8, y + 13)
    y += 28
  }

  // Contents
  const pdfSections = r.sections.filter((s) => !s.excelOnly)
  doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...ink).text('Contents', M, y + 12)
  y += 18
  const colW = (W - 2 * M) / 3
  const perCol = Math.ceil(pdfSections.length / 3)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(60, 60, 60)
  pdfSections.forEach((s, i) => doc.text(pdfText(s.title), M + Math.floor(i / perCol) * colW, y + 10 + (i % perCol) * 12))
  y += perCol * 12 + 18
  const excelOnly = r.sections.filter((s) => s.excelOnly).map((s) => s.title)
  if (excelOnly.length) y += small(`In the Excel file only: ${excelOnly.join(', ')}.`, y) + 6

  const common = {
    margin: { left: M, right: M, bottom: 40 },
    theme: 'grid' as const,
    styles: { fontSize: 8.5, cellPadding: 4, overflow: 'linebreak' as const, textColor: ink },
    headStyles: { fillColor: [238, 242, 249] as RGB, textColor: ink, fontStyle: 'bold' as const },
    alternateRowStyles: { fillColor: [250, 251, 254] as RGB },
  }

  for (const sec of pdfSections) {
    if (y > H - 110) {
      doc.addPage()
      y = 40
    }
    doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(29, 78, 216)
    doc.text(pdfText(sec.title), M, y + 14)
    y += 22
    if (sec.note) y += small(sec.note, y + 4) + 4
    if (sec.kv) {
      autoTable(doc, { ...common, startY: y, body: sec.kv.map(([k, v]) => [pdfText(k), pdfText(v)]), columnStyles: { 0: { fontStyle: 'bold', cellWidth: 210 } } })
    } else if (sec.rows?.length && sec.head) {
      const all = sec.rows
      const rows = sec.pdfLimit && all.length > sec.pdfLimit ? all.slice(0, sec.pdfLimit) : all
      // Short columns fit their content; only the column with the longest text wraps.
      const len = sec.head.map((h, i) => Math.max(h.length, ...rows.map((row) => pdfText(row[i]).length)))
      const wide = len.indexOf(Math.max(...len))
      const columnStyles = Object.fromEntries(len.map((_, i) => [i, { cellWidth: i === wide && len[i] > 30 ? ('auto' as const) : ('wrap' as const) }]))
      autoTable(doc, { ...common, startY: y, head: [sec.head.map(pdfText)], body: rows.map((row) => row.map(pdfText)), columnStyles })
      if (rows.length < all.length) {
        y = lastY() + 4
        small(`Showing the latest ${rows.length} of ${all.length} rows. The Excel file has all of them.`, y + 8)
        y += 10
      } else y = lastY()
      y += 18
      continue
    } else {
      y += small(sec.empty ?? 'Nothing to report.', y + 6) + 16
      continue
    }
    y = lastY() + 18
  }

  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(119, 119, 119)
    doc.text(pdfText(r.footer), M, H - 20)
    doc.text(`Page ${i} of ${pages}`, W - M, H - 20, { align: 'right' })
  }
  return doc.output('blob')
}

export async function buildReportXlsx(r: Report): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Smart Traffic Management System'
  wb.created = new Date()

  // Cover sheet: title, details, list of sheets.
  const cover = wb.addWorksheet('Report')
  cover.addRow([r.title]).font = { bold: true, size: 16 }
  cover.addRow([])
  for (const [k, v] of r.meta) cover.addRow([k, v]).getCell(1).font = { bold: true }
  if (r.note) cover.addRow(['Note', r.note]).getCell(1).font = { bold: true }
  cover.addRow([])
  cover.addRow(['Sheet', 'Contents']).font = { bold: true }
  for (const sec of r.sections) {
    const row = cover.addRow([sec.sheet, sec.title])
    row.getCell(1).value = { text: sec.sheet, hyperlink: `#'${sec.sheet.slice(0, 31)}'!A1` }
    row.getCell(1).font = { color: { argb: 'FF1D4ED8' }, underline: true }
  }
  cover.addRow([])
  cover.addRow([r.footer]).font = { italic: true, color: { argb: 'FF777777' } }
  cover.getColumn(1).width = 26
  cover.getColumn(2).width = 70

  for (const sec of r.sections) {
    const ws = wb.addWorksheet(sec.sheet.slice(0, 31))
    ws.addRow([sec.title]).font = { bold: true, size: 13 }
    ws.addRow(sec.note ? [sec.note] : []).font = { italic: true, color: { argb: 'FF666666' } }
    const head = sec.kv ? ['Item', 'Value'] : (sec.head ?? [])
    const rows: Cell[][] = sec.kv ?? sec.rows ?? []
    if (!rows.length) {
      ws.addRow([sec.empty ?? 'Nothing to report.']).font = { italic: true }
      ws.getColumn(1).width = 60
      continue
    }
    const h = ws.addRow(head)
    h.eachCell((c) => {
      c.font = { bold: true }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2F9' } }
      c.border = { bottom: { style: 'thin' } }
    })
    for (const row of rows) ws.addRow(row)
    ws.views = [{ state: 'frozen', ySplit: 3 }]
    if (!sec.kv) ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: head.length } }
    head.forEach((name, i) => {
      const longest = Math.max(name.length, ...rows.map((row) => String(row[i] ?? '').length))
      const col = ws.getColumn(i + 1)
      col.width = Math.min(Math.max(longest + 2, 10), 80)
      col.alignment = { vertical: 'top', wrapText: longest > 80 }
    })
  }

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export async function downloadReport(s: Snapshot, format: 'pdf' | 'xlsx') {
  const r = buildReport(s, await fetchReportExtra())
  const blob = format === 'pdf' ? await buildReportPdf(r) : await buildReportXlsx(r)
  save(blob, `${r.fileBase}.${format}`)
}

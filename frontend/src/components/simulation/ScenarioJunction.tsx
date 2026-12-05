import type { Approach } from '../../types/traffic'
import { APPROACHES } from '../../types/traffic'
import { APPROACH_LABEL } from '../../lib/format'

/** One car as sent by the backend: [id, metres to the stop line × 10, speed km/h, class index]. */
export type CarRow = [number, number, number, number]

export const SPEED_BANDS = [
  { max: 7, colour: '#e5484d', label: 'Stopped (queued)' },
  { max: 25, colour: '#f5a524', label: 'Slow (under 25 km/h)' },
  { max: Infinity, colour: '#30a46c', label: 'Moving freely' },
] as const
export const speedColour = (kmh: number) => SPEED_BANDS.find((b) => kmh < b.max)!.colour

const SIGNAL = ['#30a46c', '#f5a524', '#e5484d'] // green, yellow, red
const CLASS_LEN = [4.5, 2.2, 12, 10] // car, motorcycle, bus, truck (m)
const CLASS_W = [7, 4, 8, 8]

const ROT: Record<Approach, number> = { north: 0, east: 90, south: 180, west: 270 }
const R_RING = 34
const R_ISLAND = 20
const HALF = 14 // half road width: one lane each way
const D0 = R_RING + 8 // stop line distance from the centre

interface Props {
  section: number // metres of approach drawn on each arm
  cars: Record<Approach, CarRow[]>
  backlog: Record<Approach, number>
  /** colour index per approach: 0 green, 1 yellow, 2 red */
  signal: Record<Approach, number>
  /** short line under each road name, e.g. "12 queued" */
  labels: Record<Approach, string>
  highlight?: Approach | null
}

/** Aerial schematic of the junction with every simulated car, coloured by its speed. */
export function ScenarioJunction({ section, cars, backlog, signal, labels, highlight }: Props) {
  const ext = D0 + section + 6
  return (
    <svg viewBox={`${-ext} ${-ext} ${ext * 2} ${ext * 2}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      <rect x={-ext} y={-ext} width={ext * 2} height={ext * 2} fill="var(--map-bg)" />
      {/* roads */}
      {APPROACHES.map((a) => (
        <g key={a} transform={`rotate(${ROT[a]})`}>
          <rect x={-HALF} y={-ext} width={HALF * 2} height={ext} fill="var(--map-road)" />
          {highlight === a && <rect x={0} y={-ext} width={HALF} height={ext - D0} fill="#30a46c" opacity={0.12} />}
          <line x1={0} x2={0} y1={-ext} y2={-D0} stroke="var(--map-marking)" strokeOpacity={0.55} strokeWidth={0.8} strokeDasharray="6 6" />
          {/* distance ticks every 50 m on the verge */}
          {Array.from({ length: Math.floor(section / 50) }, (_, i) => (i + 1) * 50).map((m) => (
            <g key={m}>
              <line x1={HALF + 1} x2={HALF + 5} y1={-(D0 + m)} y2={-(D0 + m)} stroke="var(--map-chip-sub)" strokeWidth={0.6} />
              <text x={HALF + 7} y={-(D0 + m) + 2} fontSize={5.5} fill="var(--map-chip-sub)">{m} m</text>
            </g>
          ))}
        </g>
      ))}
      <circle r={R_RING} fill="var(--map-road)" />
      <circle r={R_ISLAND} fill="var(--map-grass)" stroke="var(--map-kerb, #e8b93a)" strokeWidth={1} />
      {/* stop lines + signal lamps */}
      {APPROACHES.map((a) => (
        <g key={a} transform={`rotate(${ROT[a]})`}>
          <rect x={0} y={-D0 - 1.2} width={HALF} height={2.4} fill={SIGNAL[signal[a]]} />
          <circle cx={HALF + 5} cy={-D0 - 2} r={3.4} fill={SIGNAL[signal[a]]} stroke="#0b0f17" strokeWidth={1} />
        </g>
      ))}
      {/* cars: inbound lane is the left-hand half of each arm (left-hand traffic) */}
      {APPROACHES.map((a) => (
        <g key={a} transform={`rotate(${ROT[a]})`}>
          {cars[a].map(([id, xdm, kmh, cls]) => {
            const x = xdm / 10
            if (x < -10) return null
            const len = CLASS_LEN[cls] ?? 4.5
            const w = CLASS_W[cls] ?? 5.5
            return (
              <rect
                key={id}
                x={HALF / 2 - w / 2}
                y={-(D0 + x + len)}
                width={w}
                height={len}
                rx={1}
                fill={speedColour(kmh)}
                stroke="rgba(0,0,0,0.45)"
                strokeWidth={0.4}
                opacity={x < 0 ? 0.5 : 1}
              />
            )
          })}
        </g>
      ))}
      {/* road names (kept upright) */}
      {APPROACHES.map((a) => {
        const d = ext - 16
        const [x, y] = { north: [-HALF - 4, -d], south: [HALF + 4, d], east: [d, -HALF - 10], west: [-d, HALF + 12] }[a]
        const anchor = a === 'north' || a === 'west' ? 'end' : 'start'
        return (
          <g key={a}>
            <text x={x} y={y} textAnchor={a === 'east' ? 'end' : a === 'west' ? 'start' : anchor} fontSize={9} fontWeight={700} fill="rgb(var(--strong))">
              {APPROACH_LABEL[a]}
            </text>
            <text x={x} y={y + 9} textAnchor={a === 'east' ? 'end' : a === 'west' ? 'start' : anchor} fontSize={7} fill="var(--map-chip-sub)">
              {labels[a]}
              {backlog[a] > 0 ? ` · +${backlog[a]} beyond view` : ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

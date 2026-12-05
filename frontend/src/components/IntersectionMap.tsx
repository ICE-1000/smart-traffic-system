import { memo, type CSSProperties } from 'react'
import { APPROACH_LABEL, CATEGORY_COLOUR, SIGNAL_COLOUR } from '../lib/format'
import type { Approach, Snapshot } from '../types/traffic'
import { APPROACHES } from '../types/traffic'

/**
 * Kafue Roundabout (Lusaka), drawn top-down in SVG and centred on (0,0), after the aerial view in
 * docs/screenshots: four dual-carriageway arms (3 lanes each way on East and South, 2 on North and West) with planted central strips that
 * widen into triangular splitter islands, a 2-lane circulating ring with flared entries, and a large
 * landscaped central island (lawns, X-shaped footpaths, a round plaza and a fountain).
 * Kerbs are yellow-and-black.
 *
 * Geometry is defined once for the NORTH arm and rotated for the others.
 * Zambia drives on the LEFT, so inbound lanes sit on the driver's left:
 * the north arm's inbound lanes are on the east half of the road.
 *
 * Queued vehicles are drawn from the measured queue COUNT per approach
 * (positions are schematic, not tracked positions). Signals are simulated.
 */
export const ROAD_HALF = 80 // arm half-width in map units (kerb to kerb / 2)
/** Half-width of the planted central strip along each arm. */
const MEDIAN = 7
/** Circulating carriageway (outer kerb) and central island radii. */
const RING_OUTER = 150
const ISLAND_R = 92
/** Splitter island: base half-width at the ring, and where its point ends up the arm. */
const SPLIT_HALF = 28
const SPLIT_BASE_Y = -(RING_OUTER + 4)
const SPLIT_TIP_Y = -(RING_OUTER + 96)
/** Kerb fillet where an arm flares into the ring (starts this far from the centre along the arm edge). */
const FILLET = 192
/** Lanes per direction on each arm (Kafue: 3 on the East and South arms, 2 on North and West). */
const LANE_COUNT: Record<Approach, number> = { north: 2, east: 3, south: 3, west: 2 }
/** Give-way / stop line, just before the entry flare. */
const STOP_Y = -(RING_OUTER + 42)
const ROT: Record<Approach, number> = { north: 0, east: 90, south: 180, west: 270 }
const CAM_STATUS_COLOUR: Record<string, string> = {
  online: '#2ed47a',
  connecting: '#ffb020',
  offline: '#ff4d4f',
  not_configured: '#5f7aa3',
  disabled: '#5f7aa3',
}
const ROAD = 'var(--map-road)'
const GRASS = 'var(--map-grass)'
const GRASS_LIGHT = 'var(--map-grass-light)'
const PATH = 'var(--map-path)'

/** Splitter-island half-width at a given y on the north arm (tapers from base to tip, then the strip). */
const splitHalfAt = (y: number) =>
  y >= SPLIT_TIP_Y ? MEDIAN + ((SPLIT_HALF - MEDIAN) * (y - SPLIT_TIP_Y)) / (SPLIT_BASE_Y - SPLIT_TIP_Y) : MEDIAN

const BLOCKS = (() => {
  // Deterministic city blocks for the background; skip the two main roads and the roundabout.
  const out: { x: number; y: number; w: number; h: number }[] = []
  const step = 150
  for (let gx = -12; gx < 12; gx++)
    for (let gy = -9; gy < 9; gy++) {
      const x = gx * step + 14
      const y = gy * step + 14
      const w = step - 28 - ((gx * 7 + gy * 3) % 3 === 0 ? 30 : 0)
      const h = step - 28 - ((gx * 5 + gy * 11) % 4 === 0 ? 34 : 0)
      const hitsNS = x < ROAD_HALF + 24 && x + w > -ROAD_HALF - 24
      const hitsEW = y < ROAD_HALF + 24 && y + h > -ROAD_HALF - 24
      const nearest = Math.hypot(Math.min(Math.max(0, x), x + w), Math.min(Math.max(0, y), y + h)) // closest point of the block to the centre
      if (!hitsNS && !hitsEW && nearest > FILLET + 20) out.push({ x, y, w, h })
    }
  return out
})()

/** Street trees along both verges of every arm: irregular spacing, size and shade, clear of the junction and signals. */
const STREET_TREES: [number, number, number, number][] = (() => {
  const out: [number, number, number, number][] = []
  let seed = 7
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280)
  const sides: [number, number, number, number][] = [
    [0, -1, 1, 0], [0, -1, -1, 0], [0, 1, 1, 0], [0, 1, -1, 0],
    [-1, 0, 0, 1], [-1, 0, 0, -1], [1, 0, 0, 1], [1, 0, 0, -1],
  ]
  for (const [ax, ay, ox, oy] of sides) {
    for (let d = FILLET + 120 + rnd() * 40; d < 1500; d += 45 + rnd() * 70) {
      if (rnd() < 0.18) continue // gaps, as on a real street
      const off = ROAD_HALF + 12 + rnd() * 8
      const along = d + (rnd() - 0.5) * 10
      out.push([ax * along + ox * off, ay * along + oy * off, 6 + rnd() * 6, Math.floor(rnd() * 3)])
    }
  }
  return out
})()

/** Fine grain (asphalt, grass, roofs) for the light map: a small random-noise tile, made once in the browser. */
const NOISE_TILE: string | null = (() => {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')
  if (!ctx) return null
  const img = ctx.createImageData(128, 128)
  let seed = 3
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647
    const v = seed % 256
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 40
  }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL()
})()

/** Rooftop detail for the light map: a parapet line and a plant unit on each roof. */
function RoofDetail({ b, i }: { b: { x: number; y: number; w: number; h: number }; i: number }) {
  const uw = 14 + (i % 3) * 6
  const uh = 10 + (i % 2) * 6
  const ux = i % 2 ? b.x + b.w - uw - 14 : b.x + 14
  const uy = i % 3 ? b.y + 14 : b.y + b.h - uh - 14
  return (
    <>
      <rect x={b.x + 5} y={b.y + 5} width={b.w - 10} height={b.h - 10} fill="none" stroke="#ffffff" strokeOpacity={0.45} strokeWidth={1.5} />
      <rect x={ux} y={uy} width={uw} height={uh} fill="#b9b3a7" stroke="#a39d91" strokeWidth={1} />
    </>
  )
}

/** Yellow kerb with black blocks, as on Lusaka roads. */
function Kerb({ d }: { d: string }) {
  return (
    <>
      <path d={d} className="map-kerb" fill="none" stroke="var(--map-kerb)" strokeWidth={3} style={{ strokeOpacity: 'var(--map-kerb-opacity)' } as CSSProperties} />
      <path d={d} className="map-kerb-dash" fill="none" stroke="var(--map-kerb-dash)" strokeWidth={3} strokeDasharray="6 6" />
    </>
  )
}

/** Road surface of one arm (north, rotated for the others) including the flared entry. */
function ArmSurface() {
  // Fillets between this arm's east edge and the next arm's north edge (and mirrored on the west).
  const fillet = (sx: number) => `M${sx * ROAD_HALF} ${-FILLET} Q${sx * ROAD_HALF} ${-ROAD_HALF} ${sx * FILLET} ${-ROAD_HALF} L${sx * ROAD_HALF} ${-ROAD_HALF} Z`
  return (
    <>
      <rect x={-ROAD_HALF} y={-1600} width={ROAD_HALF * 2} height={1600} fill={ROAD} />
      <path d={fillet(1)} fill={ROAD} />
      <path d={fillet(-1)} fill={ROAD} />
    </>
  )
}

/** Kerbs, central strip and splitter island of one arm (north, rotated). */
function ArmFurniture() {
  const kerbEdge = (sx: number) => `M${sx * ROAD_HALF} -1600 L${sx * ROAD_HALF} ${-FILLET} Q${sx * ROAD_HALF} ${-ROAD_HALF} ${sx * FILLET} ${-ROAD_HALF}`
  const island = `M${-SPLIT_HALF} ${SPLIT_BASE_Y} Q0 ${SPLIT_BASE_Y + 10} ${SPLIT_HALF} ${SPLIT_BASE_Y} L${MEDIAN} ${SPLIT_TIP_Y} L${MEDIAN} -1600 L${-MEDIAN} -1600 L${-MEDIAN} ${SPLIT_TIP_Y} Z`
  return (
    <>
      <path d={island} fill={GRASS} />
      <Kerb d={island} />
      {/* shrubs on the splitter island */}
      {[SPLIT_BASE_Y - 22, SPLIT_BASE_Y - 48].map((y) => (
        <circle key={y} cx={0} cy={y} r={y > SPLIT_BASE_Y - 30 ? 7 : 4.5} fill={GRASS_LIGHT} stroke="var(--map-hedge)" strokeWidth={1} className="map-shrub" />
      ))}
      <Kerb d={kerbEdge(1)} />
      <Kerb d={kerbEdge(-1)} />
    </>
  )
}

function Arm({ approach, snap, showQueues }: { approach: Approach; snap: Snapshot | null; showQueues: boolean }) {
  const st = snap?.approaches[approach]
  const colour = st?.signal ?? 'red'
  const queue = st?.measurement.queue_count ?? 0
  const cat = st?.congestion.category ?? 'free'
  const nLanes = LANE_COUNT[approach]
  const LANE = (ROAD_HALF - MEDIAN) / nLanes
  const lanes = Array.from({ length: nLanes }, (_, i) => i)
  const maxRows = 26
  const shown = Math.min(queue, maxRows * nLanes)
  const inboundX = (i: number) => MEDIAN + LANE * i
  const stopFrom = splitHalfAt(STOP_Y)
  // Arrow per lane, median side first (LHT roundabout, +x is the driver's left):
  // 2 lanes: inner straight+right, kerb left+straight. 3 lanes: inner right, middle straight, kerb left+straight.
  const arrowKinds: ('left' | 'straight' | 'right' | 'left_straight' | 'straight_right')[] =
    nLanes === 2 ? ['straight_right', 'left_straight'] : nLanes === 3 ? ['right', 'straight', 'left_straight'] : lanes.map(() => 'straight')
  const pad = nLanes > 2 ? 4 : 6 // gap between a queued vehicle and its lane lines

  return (
    <g transform={`rotate(${ROT[approach]})`}>
      {/* active approach highlight */}
      {colour !== 'red' && (
        <rect x={MEDIAN} y={-1600} width={ROAD_HALF - MEDIAN} height={1600 + STOP_Y} fill={SIGNAL_COLOUR[colour]} opacity={0.09} />
      )}
      {/* lane lines, both carriageways */}
      {lanes.slice(1).map((i) => MEDIAN + LANE * i).flatMap((x) => [x, -x]).map((x) => (
        <line key={x} x1={x} x2={x} y1={-1600} y2={STOP_Y - 4} className="map-marking" stroke="var(--map-marking)" strokeOpacity={0.45} strokeWidth={1.2} strokeDasharray="10 12" />
      ))}
      {/* stop / give-way line coloured by the simulated signal */}
      <rect x={stopFrom} y={STOP_Y - 2} width={ROAD_HALF - stopFrom} height={4} fill={SIGNAL_COLOUR[colour]} />
      {/* lane arrows (LHT) */}
      {lanes.map((i) => {
        const y = STOP_Y - 34
        // centre of the part of the lane not taken by the splitter island
        const left = Math.max(inboundX(i), splitHalfAt(y - 16) + 3)
        const cx = (left + inboundX(i) + LANE) / 2
        const d = {
          left: `M${cx + 2} ${y - 14} L${cx + 2} ${y} L${cx + 7} ${y}`,
          straight: `M${cx} ${y - 16} L${cx} ${y + 2}`,
          right: `M${cx - 2} ${y - 14} L${cx - 2} ${y} L${cx - 7} ${y}`,
          left_straight: `M${cx} ${y - 16} L${cx} ${y + 2} M${cx} ${y - 6} L${cx + 7} ${y - 6}`,
          straight_right: `M${cx} ${y - 16} L${cx} ${y + 2} M${cx} ${y - 6} L${cx - 7} ${y - 6}`,
        }[arrowKinds[i]]
        return <path key={i} d={d} className="map-marking" stroke="var(--map-marking)" strokeOpacity={0.5} strokeWidth={2} fill="none" />
      })}
      {/* queued vehicles (count-based) */}
      {showQueues &&
        Array.from({ length: shown }, (_, k) => {
          const lane = k % nLanes
          const row = Math.floor(k / nLanes)
          const y = STOP_Y - 8 - 20 - row * 25
          // keep clear of the splitter island where it widens towards the ring
          const x = Math.max(inboundX(lane) + pad, splitHalfAt(y) + 4)
          const w = inboundX(lane) + LANE - pad - x
          return (
            <g key={k} className="map-vehicle">
              <rect x={x} y={y} width={w} height={20} rx={3} fill={CATEGORY_COLOUR[cat]} opacity={0.92} stroke="var(--map-vehicle-edge)" strokeWidth={1} />
              {/* windscreen and rear window (light map only); vehicles face the stop line */}
              <rect className="map-car-glass" x={x + 2} y={y + 12} width={w - 4} height={4.5} rx={1.5} />
              <rect className="map-car-glass" x={x + 2.5} y={y + 2.5} width={w - 5} height={3} rx={1.2} />
            </g>
          )
        })}
      {/* signal head on the kerb (simulated) */}
      <g transform={`translate(${ROAD_HALF + 8} ${STOP_Y - 12})`}>
        <rect x={0} y={-24} width={14} height={40} rx={3} fill="#0b0f17" stroke="#2a3a55" />
        {(['red', 'yellow', 'green'] as const).map((l, i) => (
          <circle key={l} cx={7} cy={-16 + i * 12} r={4.2} fill={l === colour ? SIGNAL_COLOUR[l] : '#1d2533'} style={l === colour ? { filter: `drop-shadow(0 0 4px ${SIGNAL_COLOUR[l]})` } : undefined} />
        ))}
      </g>
    </g>
  )
}

/** Landscaped central island: lawns, X-shaped footpaths, round plaza with a fountain. */
function CentralIsland() {
  const R = ISLAND_R
  return (
    <g>
      <circle r={R} fill={GRASS} className="map-lawn" />
      {/* hedge ring just inside the kerb */}
      <circle r={R - 7} className="map-hedge-ring" fill="none" stroke="var(--map-hedge)" strokeWidth={4} strokeDasharray="3 5" />
      {/* X-shaped footpaths */}
      {[45, 135].map((a) => (
        <rect key={a} x={-R + 6} y={-4} width={(R - 6) * 2} height={8} fill={PATH} transform={`rotate(${a})`} />
      ))}
      {/* lawns' flower beds */}
      {[0, 90, 180, 270].map((a) => (
        <g key={a} transform={`rotate(${a})`} className="map-bed">
          <circle cx={0} cy={-R * 0.62} r={7} fill="var(--map-hedge)" />
          <circle cx={0} cy={-R * 0.62} r={3.5} fill="var(--map-flower)" opacity={0.8} />
        </g>
      ))}
      {/* plaza + fountain */}
      <circle r={30} fill={PATH} />
      <circle r={22} fill="var(--map-water)" stroke="var(--map-water-edge)" strokeWidth={2} />
      <circle r={15} fill="none" stroke="var(--map-fountain-ring)" strokeOpacity={0.35} strokeWidth={1.5} />
      <circle r={5} fill="#d7e0ef" className="map-jet" />
      <Kerb d={`M${R} 0 A${R} ${R} 0 1 1 ${-R} 0 A${R} ${R} 0 1 1 ${R} 0`} />
    </g>
  )
}

interface Props {
  snapshot: Snapshot | null
  showQueues: boolean
  scale: number
  /** junction centre in px within the SVG */
  cx: number
  cy: number
  /** distance in map units from the junction centre to the visible edge (vertical, horizontal); chips sit just inside it */
  extent?: { v: number; h: number }
}

export const IntersectionMap = memo(function IntersectionMap({ snapshot, showQueues, scale, cx, cy, extent = { v: 300, h: 300 } }: Props) {
  const cams = new Map(snapshot?.cameras.map((c) => [c.approach, c]) ?? [])
  return (
    <svg className="absolute inset-0 h-full w-full" aria-label="Kafue Roundabout schematic">
      <g transform={`translate(${cx} ${cy}) scale(${scale})`}>
        <rect x={-3000} y={-2000} width={6000} height={4000} fill="var(--map-bg)" />
        <defs>
          {NOISE_TILE && (
            <pattern id="map-noise" patternUnits="userSpaceOnUse" width={128} height={128}>
              <image href={NOISE_TILE} width={128} height={128} />
            </pattern>
          )}
          {[
            ['#8fb56a', '#5d8441', '#45692f'],
            ['#9cbf72', '#6b9449', '#507636'],
            ['#7ea45c', '#4f7638', '#3a5c28'],
          ].map(([hi, mid, lo], n) => (
            <radialGradient key={n} id={`map-tree-g${n}`} cx="38%" cy="35%" r="70%">
              <stop offset="0%" stopColor={hi} />
              <stop offset="60%" stopColor={mid} />
              <stop offset="100%" stopColor={lo} />
            </radialGradient>
          ))}
          <radialGradient id="map-lawn" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#97b874" />
            <stop offset="100%" stopColor="#82a560" />
          </radialGradient>
        </defs>
        <g className="map-blocks">
          {BLOCKS.map((b, i) => (
            <rect key={i} className={`map-roof-${(i * 7) % 4}`} x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--map-block)" stroke="var(--map-block-edge)" strokeWidth={1} />
          ))}
        </g>
        <g className="map-roof-detail">
          {BLOCKS.map((b, i) => (
            <RoofDetail key={i} b={b} i={i} />
          ))}
        </g>
        {/* street trees on the verges (drawn in light mode only) */}
        <g className="map-trees">
          {STREET_TREES.map(([x, y, r, shade], i) => (
            <circle key={i} className={`map-tree-${shade}`} cx={x} cy={y} r={r} fill="var(--map-tree)" stroke="var(--map-tree-edge)" strokeWidth={1} />
          ))}
        </g>
        {/* roundabout: road surface (arms + ring), then kerbs and islands, then live per-arm layers */}
        {APPROACHES.map((a) => (
          <g key={a} transform={`rotate(${ROT[a]})`}>
            <ArmSurface />
          </g>
        ))}
        <circle r={RING_OUTER} fill={ROAD} />
        {/* lane line on the 2-lane circulating carriageway */}
        <circle r={(RING_OUTER + ISLAND_R) / 2} fill="none" className="map-marking" stroke="var(--map-marking)" strokeOpacity={0.35} strokeWidth={1.2} strokeDasharray="10 12" />
        {APPROACHES.map((a) => (
          <g key={a} transform={`rotate(${ROT[a]})`}>
            <ArmFurniture />
          </g>
        ))}
        <CentralIsland />
        {/* fine surface grain (light map only) */}
        <rect className="map-texture" x={-3000} y={-2000} width={6000} height={4000} fill="url(#map-noise)" pointerEvents="none" />
        {APPROACHES.map((a) => (
          <Arm key={a} approach={a} snap={snapshot} showQueues={showQueues} />
        ))}
        {APPROACHES.map((a) => {
          // Label chip sits on the road itself, beyond the queue area, so camera windows never hide it.
          // keep the whole chip inside the visible area (chips are drawn at 1/scale so they stay legible)
          const k = 1 / Math.max(scale, 0.75)
          const v = Math.max(ROAD_HALF + 40, extent.v - 22 * k - 8)
          const h = Math.max(ROAD_HALF + 80, extent.h - 66 * k - 8)
          const [x, y] = { north: [0, -v], south: [0, v], east: [h, 0], west: [-h, 0] }[a]
          const st = snapshot?.approaches[a]
          const cam = cams.get(a)
          return (
            <g key={a} transform={`translate(${x} ${y}) scale(${1 / Math.max(scale, 0.75)})`}>
              <rect className="map-chip" x={-66} y={-22} width={132} height={44} rx={3} fill="var(--map-chip)" fillOpacity={0.95} stroke={st?.signal === 'green' ? '#2ed47a' : 'var(--map-chip-edge)'} />
              <circle cx={-54} cy={-8} r={5} fill={cam ? (CAM_STATUS_COLOUR[cam.status] ?? '#5f7aa3') : '#5f7aa3'}>
                <title>{cam ? `${cam.id}: ${cam.status}` : 'No camera'}</title>
              </circle>
              <text x={-44} y={-3} className="fill-white font-din" fontSize={14} fontWeight={600} letterSpacing={1}>
                {APPROACH_LABEL[a].toUpperCase()}
              </text>
              {st && st.measurement.source === 'none' && (
                <text x={-58} y={15} className="font-din" fontSize={11} fill="var(--map-chip-sub)">
                  no data · fallback
                </text>
              )}
              {st && st.measurement.source !== 'none' && (
                <text x={-58} y={15} className="font-din map-chip-sub" fontSize={11} fill={CATEGORY_COLOUR[st.congestion.category]}>
                  {st.measurement.queue_count} queued · {st.congestion.score.toFixed(0)}
                  <tspan fill={st.measurement.source === 'vision' ? '#2ed47a' : '#ffb020'}>{st.measurement.source === 'vision' ? ' · AI' : ' · SIM'}</tspan>
                  <title>{`Queued vehicles · congestion score · ${st.measurement.source === 'vision' ? 'camera + AI measurement' : 'demo model'}`}</title>
                </text>
              )}
            </g>
          )
        })}
      </g>
    </svg>
  )
})

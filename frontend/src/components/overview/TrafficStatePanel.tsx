import { useLiveData } from '../../hooks/useLiveData'
import { APPROACH_LABEL } from '../../lib/format'
import type { Approach, CongestionCategory } from '../../types/traffic'
import { Panel, SimBadge, Waiting } from '../Panel'

type TrafficState = 'free' | 'moderate' | 'congested'

/** Five congestion categories collapsed into three traffic-light states. */
const STATE_OF: Record<CongestionCategory, TrafficState> = {
  free: 'free',
  light: 'free',
  moderate: 'moderate',
  heavy: 'congested',
  critical: 'congested',
}
const LAMPS: { state: TrafficState; colour: string; label: string }[] = [
  { state: 'congested', colour: '#ff4d4f', label: 'Congested' },
  { state: 'moderate', colour: '#ff9f1a', label: 'Moderate' },
  { state: 'free', colour: '#2ed47a', label: 'Free flow' },
]
const ORDER: Approach[] = ['north', 'east', 'south', 'west']

/**
 * "Traffic State" panel: one three-lamp light per approach showing how congested its traffic is
 * (green free flow, orange moderate, red congested). This is the state of the traffic, not the
 * simulated signal shown to drivers.
 */
export function TrafficStatePanel({ className = '' }: { className?: string }) {
  const { snapshot } = useLiveData()
  return (
    <Panel
      className={className}
      title={
        <>
          Traffic State <SimBadge />
        </>
      }
      bodyClassName="flex flex-col p-2"
    >
      {!snapshot ? (
        <Waiting />
      ) : (
        <>
          <div className="grid min-h-0 flex-1 grid-cols-4 gap-2">
            {ORDER.map((a) => {
              const st = snapshot.approaches[a]
              const noData = st.measurement.source === 'none'
              const state = noData ? null : STATE_OF[st.congestion.category]
              const lit = LAMPS.find((l) => l.state === state)
              return (
                <div key={a} className="flex min-h-0 flex-col items-center gap-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-white">{APPROACH_LABEL[a]}</div>
                  <div
                    className="flex min-h-0 flex-1 flex-col items-center justify-evenly rounded-md border border-[#2a3a55] bg-[#0b0f17] px-2 py-1"
                    title={noData ? 'No camera data' : `${lit?.label} · congestion score ${st.congestion.score.toFixed(0)}`}
                  >
                    {LAMPS.map((l) => {
                      const on = l.state === state
                      return (
                        <span
                          key={l.state}
                          className="aspect-square h-[26%] max-h-7 rounded-full"
                          style={{
                            background: on ? l.colour : '#1d2533',
                            boxShadow: on ? `0 0 10px 2px ${l.colour}` : 'inset 0 0 3px #000',
                          }}
                        />
                      )
                    })}
                  </div>
                  <div className="text-[11px] font-semibold" style={{ color: lit?.colour ?? '#8fa6c9' }}>
                    {lit?.label ?? 'No data'}
                  </div>
                  <div className="num text-[10px] text-txt-mute">{noData ? '—' : `${st.measurement.queue_count} queued`}</div>
                </div>
              )
            })}
          </div>
          <div className="mt-1 flex justify-center gap-3 text-[10px] text-txt-mute">
            {[...LAMPS].reverse().map((l) => (
              <span key={l.state} className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: l.colour }} />
                {l.label}
              </span>
            ))}
          </div>
        </>
      )}
    </Panel>
  )
}

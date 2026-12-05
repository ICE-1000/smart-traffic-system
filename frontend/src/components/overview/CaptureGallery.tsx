import { Camera, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { APPROACH_LABEL, CATEGORY_COLOUR, CATEGORY_LABEL, clockSec } from '../../lib/format'
import { api } from '../../services/api'
import type { Approach, CongestionCategory } from '../../types/traffic'

interface CaptureInfo {
  name: string
  ts: number
  camera_id: string | null
  queue_count?: number | null
  queue_length_m?: number | null
  category?: CongestionCategory | null
  score?: number | null
  source?: string | null
  signal?: string | null
  vehicles?: number | null
  vehicle_classes?: Record<string, number> | null
}
interface CaptureList {
  approach: Approach
  site_id: string
  camera_id: string | null
  every_s: number
  images: CaptureInfo[]
}

const dateTime = (ts: number) => `${new Date(ts * 1000).toLocaleDateString([], { day: '2-digit', month: 'short' })} ${clockSec(ts)}`

/** Modal gallery of the stored (pre-captured) camera images for one approach. */
export function CaptureGallery({ approach, onClose }: { approach: Approach; onClose: () => void }) {
  const [data, setData] = useState<CaptureList | null>(null)
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(
    () =>
      api
        .get<CaptureList>(`/api/captures/${approach}`)
        .then((d) => {
          setData(d)
          setErr(null)
        })
        .catch((e: Error) => setErr(e.message)),
    [approach],
  )
  useEffect(() => {
    setSel(0)
    setData(null)
    load()
  }, [load])

  const images = data?.images ?? []
  const cur = images[Math.min(sel, images.length - 1)]
  const step = (d: number) => images.length && setSel((s) => (s + d + images.length) % images.length)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === 'ArrowRight') step(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const captureNow = () => {
    setBusy(true)
    api
      .post<CaptureInfo>(`/api/captures/${approach}`, {})
      .then(() => load().then(() => setSel(0)))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false))
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6" onClick={onClose}>
      <div className="panel panel-corners flex max-h-full w-full max-w-5xl flex-col" onClick={(e) => e.stopPropagation()}>
        <header className="panel-head shrink-0">
          <span className="flex items-center gap-2">
            <Camera size={14} /> {APPROACH_LABEL[approach]} approach · captured images
            {data?.camera_id && <span className="text-[11px] font-normal text-txt-dim">{data.camera_id}</span>}
          </span>
          <div className="flex items-center gap-1">
            <button className="btn py-0.5 text-[11px]" onClick={captureNow} disabled={busy} title="Save a picture from the live camera now">
              <RefreshCw size={11} className={busy ? 'animate-spin' : ''} /> Capture now
            </button>
            <button className="btn px-1.5 py-0.5" onClick={onClose} aria-label="Close">
              <X size={13} />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          {err && <div className="text-[12px] text-crit">{err}</div>}
          {!data ? (
            <div className="grid h-60 place-items-center text-[12px] text-txt-dim">Loading…</div>
          ) : images.length === 0 ? (
            <div className="grid h-60 place-items-center text-center text-[12px] text-txt-dim">
              <div>
                No captured images for this approach yet.
                <br />
                {data.camera_id
                  ? `Images are saved automatically every ${Math.round(data.every_s)} s while the camera is online, or press Capture now.`
                  : 'This approach has no camera configured — open the camera window on the Overview and use its settings (gear) to add one.'}
              </div>
            </div>
          ) : (
            <>
              <div className="relative min-h-0 flex-1 bg-black">
                <img src={`/api/captures/${approach}/${encodeURIComponent(cur.name)}`} alt={`${APPROACH_LABEL[approach]} capture ${dateTime(cur.ts)}`} className="mx-auto max-h-[60vh] w-auto object-contain" />
                {images.length > 1 && (
                  <>
                    <button className="btn absolute left-2 top-1/2 -translate-y-1/2 px-1 py-2" onClick={() => step(-1)} aria-label="Newer">
                      <ChevronLeft size={16} />
                    </button>
                    <button className="btn absolute right-2 top-1/2 -translate-y-1/2 px-1 py-2" onClick={() => step(1)} aria-label="Older">
                      <ChevronRight size={16} />
                    </button>
                  </>
                )}
              </div>
              <div className="num flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-txt-dim">
                <span className="text-white">{dateTime(cur.ts)}</span>
                {cur.queue_count != null && (
                  <span>
                    Queue <b className="text-white">{cur.queue_count}</b>
                    {cur.queue_length_m != null && <> · {Math.round(cur.queue_length_m)} m</>}
                  </span>
                )}
                {cur.category && (
                  <span style={{ color: CATEGORY_COLOUR[cur.category] }}>
                    {CATEGORY_LABEL[cur.category]}
                    {cur.score != null && ` · score ${Math.round(cur.score)}`}
                  </span>
                )}
                {cur.vehicles != null && (
                  <span>
                    Vehicles detected <b className="text-white">{cur.vehicles}</b>
                    {cur.vehicle_classes && Object.keys(cur.vehicle_classes).length > 1 && (
                      <> ({Object.entries(cur.vehicle_classes).map(([k, v]) => `${v} ${k}`).join(', ')})</>
                    )}
                  </span>
                )}
                {cur.signal && <span>Signal {cur.signal}</span>}
                {cur.source && (
                  <span>{cur.source === 'photo' ? 'Field photo · AI detection' : cur.source === 'vision' ? 'AI measured' : 'Simulated values'}</span>
                )}
                <span className="ml-auto">
                  {Math.min(sel, images.length - 1) + 1} / {images.length}
                </span>
              </div>
              <div className="flex shrink-0 gap-1.5 overflow-x-auto pb-1">
                {images.map((im, i) => (
                  <button
                    key={im.name}
                    onClick={() => setSel(i)}
                    className={`shrink-0 border ${i === sel ? 'border-sky-accent' : 'border-line opacity-70 hover:opacity-100'}`}
                    title={dateTime(im.ts)}
                  >
                    <img src={`/api/captures/${approach}/${encodeURIComponent(im.name)}`} alt="" loading="lazy" className="h-14 w-24 object-cover" />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

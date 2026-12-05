import { RefreshCw, Save, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLiveData } from '../hooks/useLiveData'
import { APPROACH_LABEL, clockSec } from '../lib/format'
import { api } from '../services/api'
import type { Approach, CameraInfo } from '../types/traffic'
import { RegionEditor } from './RegionEditor'
import { Field, StatusDot, type Health } from './ui'

type Draft = Pick<CameraInfo, 'id' | 'name' | 'approach' | 'stream_url' | 'enabled' | 'processing_width' | 'processing_fps'>
const HEALTH: Record<CameraInfo['status'], Health> = { online: 'ok', connecting: 'warn', offline: 'error', not_configured: 'idle', disabled: 'idle' }

/** Next free CAM-0N id. */
function nextId(cams: CameraInfo[]) {
  const used = new Set(cams.map((c) => c.id))
  for (let n = 1; ; n++) {
    const id = `CAM-${String(n).padStart(2, '0')}`
    if (!used.has(id)) return id
  }
}

/**
 * Settings for the camera of one approach, opened from that camera's window (⚙).
 * Edits, reconnects or deletes the camera and its detection regions; if the approach has no camera
 * yet, sets one up for it.
 */
export function CameraSettings({ approach, onClose }: { approach: Approach; onClose: () => void }) {
  const { snapshot } = useLiveData()
  const cams = snapshot?.cameras ?? []
  const cam = cams.find((c) => c.approach === approach)
  const isNew = !cam
  const [draft, setDraft] = useState<Draft>(() =>
    cam
      ? { id: cam.id, name: cam.name, approach: cam.approach, stream_url: cam.stream_url, enabled: cam.enabled, processing_width: cam.processing_width, processing_fps: cam.processing_fps }
      : { id: nextId(cams), name: `${APPROACH_LABEL[approach]} approach camera`, approach, stream_url: '', enabled: true, processing_width: 640, processing_fps: 5 },
  )
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      await api.post('/api/cameras', draft)
      setMsg({ ok: true, text: `Saved ${draft.id}.` })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  async function reconnect() {
    if (!cam) return
    try {
      await api.post(`/api/cameras/${encodeURIComponent(cam.id)}/reconnect`, {})
      setMsg({ ok: true, text: `Reconnecting ${cam.id}…` })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    }
  }

  async function remove() {
    if (!cam || !confirm(`Delete camera ${cam.id} (${APPROACH_LABEL[approach]})?`)) return
    try {
      await api.del(`/api/cameras/${encodeURIComponent(cam.id)}`)
      onClose()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel panel-corners flex max-h-[92vh] w-full max-w-5xl flex-col" role="dialog" aria-label={`${APPROACH_LABEL[approach]} camera settings`}>
        <div className="panel-head">
          <span>
            {APPROACH_LABEL[approach]} camera · {isNew ? 'set up' : cam.id}
          </span>
          <button onClick={onClose} className="text-txt-dim hover:text-white" title="Close (Esc)">
            <X size={15} />
          </button>
        </div>

        <div className="grid gap-4 overflow-y-auto p-4 lg:grid-cols-[1fr_1.4fr]">
          {/* ------------------------------------------------ settings */}
          <div className="space-y-3">
            {cam && (
              <div className="space-y-0.5 border border-line-soft bg-ink-900/60 px-3 py-2 text-[11px]" title={cam.detail}>
                <div className="flex items-center gap-2 text-[12px] text-white">
                  <StatusDot state={HEALTH[cam.status]} /> {cam.status.replace('_', ' ')}
                  {cam.is_sample && <span className="text-[9px] font-semibold text-warn">SAMPLE</span>}
                </div>
                <div className="text-txt-dim">{cam.detail}</div>
                <div className="num text-txt-mute">
                  {cam.status === 'online' ? `${cam.camera_fps.toFixed(0)} fps${cam.resolution ? ` · ${cam.resolution[0]}×${cam.resolution[1]}` : ''} · ` : ''}
                  last seen {cam.last_seen ? clockSec(cam.last_seen) : 'never'}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Camera ID">
                <input className="input" value={draft.id} disabled={!isNew} onChange={(e) => set('id', e.target.value)} />
              </Field>
              <Field label="Road">
                <input className="input" value={APPROACH_LABEL[approach]} disabled />
              </Field>
            </div>
            <Field label="Name">
              <input className="input" value={draft.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label="Stream address (RTSP / HTTP)">
              <input className="input font-mono" placeholder="rtsp://192.168.137.21:8080/h264_ulaw.sdp" value={draft.stream_url} onChange={(e) => set('stream_url', e.target.value)} />
            </Field>
            <p className="-mt-2 text-[10px] leading-relaxed text-txt-mute">
              Phone: rtsp://… or http://…/video (MJPEG). Sample footage for testing: <span className="font-mono">file://samples/synthetic_approach.mp4</span> — always labelled SAMPLE.
              Credentials in the address are masked; saving the masked value keeps the stored one.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Processing width (px)">
                <input type="number" min={160} max={1920} step={32} className="input num" value={draft.processing_width} onChange={(e) => set('processing_width', Number(e.target.value))} />
              </Field>
              <Field label="Processing rate (fps)">
                <input type="number" min={0.5} max={30} step={0.5} className="input num" value={draft.processing_fps} onChange={(e) => set('processing_fps', Number(e.target.value))} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Enabled
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              <button className="btn btn-primary" disabled={busy || !draft.id || !draft.name} onClick={save}>
                <Save size={12} /> {isNew ? 'Add camera' : 'Save'}
              </button>
              {cam && (
                <button className="btn" onClick={reconnect} title="Restart this camera's receiver">
                  <RefreshCw size={12} /> Reconnect
                </button>
              )}
              {cam && (
                <button className="btn hover:border-crit hover:text-crit" onClick={remove}>
                  <Trash2 size={12} /> Delete
                </button>
              )}
            </div>
            {msg && <div className={`text-[12px] ${msg.ok ? 'text-ok' : 'text-crit'}`}>{msg.text}</div>}
            <p className="border-t border-line-soft pt-3 text-[11px] leading-relaxed text-txt-mute">
              Copy the address from the phone app's screen. Phones and laptop must be on the same Wi-Fi or the laptop hotspot. Each camera reconnects on its own;
              one failing phone never affects the others.
            </p>
          </div>

          {/* ------------------------------------------------ detection regions */}
          <div className="space-y-2">
            <div className="text-[12px] font-semibold text-white">Detection regions</div>
            {cam ? (
              <>
                <RegionEditor cameraId={cam.id} online={cam.status === 'online'} />
                <div className="space-y-1 text-[11px] leading-relaxed text-txt-dim">
                  <p><span className="text-sky-accent">Arrival</span>: a tracked vehicle first seen inside the approach or queue area (after 3 sightings).</p>
                  <p><span className="text-warn">Queued</span>: inside the queue area and almost still; its wait runs until it crosses the stop line.</p>
                  <p><span className="text-crit">Departure</span>: crossing the stop line away from the queue side. Pedestrians are never counted as vehicles.</p>
                  <p>Mount the phone high, looking along the road, so queued vehicles don't hide each other.</p>
                </div>
              </>
            ) : (
              <p className="text-[12px] text-txt-dim">Add the camera first — its detection regions appear here as soon as it is saved.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

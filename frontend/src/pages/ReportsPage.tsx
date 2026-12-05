import { FileSpreadsheet, FileText, Loader2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Panel, Waiting } from '../components/Panel'
import { PageGrid } from '../components/ui'
import { useLiveData } from '../hooks/useLiveData'
import { downloadReport } from '../lib/report'

type Format = 'pdf' | 'xlsx'

export function ReportsPage() {
  const { snapshot } = useLiveData()
  const [busy, setBusy] = useState<Format | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  if (!snapshot) return <Waiting />

  const download = async (f: Format) => {
    setBusy(f)
    setResult(null)
    try {
      await downloadReport(snapshot, f)
      setResult({ ok: true, text: `${f === 'pdf' ? 'PDF' : 'Excel'} report downloaded.` })
    } catch (e) {
      console.error('Report download failed', e)
      setResult({ ok: false, text: 'Download failed. Check that the backend is running and try again.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <PageGrid className="max-w-3xl">
      <Panel title={`Download a report · ${snapshot.site.name}`} bodyClassName="p-4 space-y-4">
        <p className="text-[13px] leading-relaxed text-txt">
          A full report of the junction as it is right now, with the last hour of traffic and the last 7 days by time of day.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <DownloadButton
            icon={<FileText size={22} />}
            title="PDF"
            text="Ready to print or share"
            busy={busy === 'pdf'}
            disabled={busy !== null}
            onClick={() => download('pdf')}
          />
          <DownloadButton
            icon={<FileSpreadsheet size={22} />}
            title="Excel"
            text="One sheet per section, plus minute-by-minute data and a vehicle log"
            busy={busy === 'xlsx'}
            disabled={busy !== null}
            onClick={() => download('xlsx')}
          />
        </div>
        {result && <p className={`text-[12px] ${result.ok ? 'text-ok' : 'text-crit'}`}>{result.text}</p>}
        {snapshot.source !== 'vision' && (
          <p className="text-[11px] text-txt-dim">Part of the data is simulated because not every road has a working camera. The report says so.</p>
        )}
      </Panel>
    </PageGrid>
  )
}

function DownloadButton(p: { icon: ReactNode; title: string; text: string; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      onClick={p.onClick}
      disabled={p.disabled}
      className="flex items-center gap-3 border border-line bg-ink-800/60 px-4 py-3 text-left transition hover:border-sky-accent hover:bg-ink-800 disabled:opacity-60"
    >
      <span className="text-sky-accent">{p.busy ? <Loader2 size={22} className="animate-spin" /> : p.icon}</span>
      <span>
        <span className="block text-[14px] font-semibold text-white">{p.busy ? 'Preparing…' : `Download ${p.title}`}</span>
        <span className="block text-[11px] text-txt-dim">{p.text}</span>
      </span>
    </button>
  )
}

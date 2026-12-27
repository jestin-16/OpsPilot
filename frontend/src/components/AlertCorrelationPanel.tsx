import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type AlertCorrelationSummary } from '../services/api'

export function AlertCorrelationPanel({ project, onConfigLoaded }: {
  project: number
  onConfigLoaded?: (windowMinutes: number, criticalServices: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<AlertCorrelationSummary | null>()
  const [attempt, setAttempt] = useState(0)
  const [windowMinutes, setWindowMinutes] = useState('15')
  const [blastWeight, setBlastWeight] = useState('2')
  const [criticalServices, setCriticalServices] = useState('')
  const [status, setStatus] = useState('')
  const onConfigLoadedRef = useRef(onConfigLoaded)
  const mountedRef = useRef(true)

  useEffect(() => { onConfigLoadedRef.current = onConfigLoaded }, [onConfigLoaded])
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    if (!open || summary !== undefined) return
    let active = true
    api.getAlertCorrelation(project).then(data => {
      if (!active) return
      setSummary(data)
      setWindowMinutes(String(data.config.windowMinutes))
      setBlastWeight(String(data.config.blastRadiusWeight))
      setCriticalServices(data.config.criticalServices.join(', '))
      onConfigLoadedRef.current?.(data.config.windowMinutes, data.config.criticalServices)
    }).catch(() => { if (active) setSummary(null) })
    return () => { active = false }
  }, [open, project, summary, attempt])

  const retry = () => {
    setSummary(undefined)
    setAttempt(a => a + 1)
  }

  async function saveConfig() {
    if (status === 'Saving…') return
    const parsedWindow = Number(windowMinutes)
    const parsedWeight = Number(blastWeight)
    if (!Number.isFinite(parsedWindow) || parsedWindow < 1 || parsedWindow > 120 ||
        !Number.isFinite(parsedWeight) || parsedWeight < 1 || parsedWeight > 10) {
      setStatus('Enter a window of 1–120 minutes and weight of 1–10.')
      return
    }
    setStatus('Saving…')
    try {
      const list = criticalServices.split(',').map(s => s.trim()).filter(Boolean)
      const saved = await api.updateAlertCorrelationConfig(project, {
        windowMinutes: parsedWindow,
        blastRadiusWeight: parsedWeight,
        criticalServices: list,
      })
      if (!mountedRef.current) return
      onConfigLoadedRef.current?.(saved.windowMinutes, saved.criticalServices)
      const refreshed = await api.getAlertCorrelation(project)
      if (!mountedRef.current) return
      setSummary(refreshed)
      setStatus('Saved')
    } catch {
      if (mountedRef.current) setStatus('Could not save correlation settings.')
    }
  }

  return <div className="border-t border-op-border pt-3 space-y-3">
    <button type="button" aria-expanded={open} className="font-semibold" onClick={() => setOpen(!open)}>
      {open ? '−' : '+'} Alert correlation, blast radius &amp; recurrence
    </button>
    {open && <>
      {summary === null ? (
        <p role="alert">
          Could not load alert correlation details.{' '}
          <button type="button" className="underline font-semibold" onClick={retry}>Retry</button>
        </p>
      ) : !summary ? <p>Loading correlation intelligence…</p> :
        <div className="grid gap-4 lg:grid-cols-3 text-xs">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Prioritized incident clusters</h3>
            {summary.activeClusters.length === 0 ? <p className="text-op-muted">No open correlated incidents.</p> :
              summary.activeClusters.map(c => (
                <Link key={c.incidentId} to={`/incidents?incident=${c.incidentId}&project=${project}`}
                  className="block rounded-lg border border-op-border p-2 hover:bg-op-raised">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span className="truncate">{c.title}</span>
                    <span>{c.blastRadius} · score {c.blastRadiusScore}</span>
                  </div>
                  <p className="text-op-muted">
                    {[c.severity, c.environment || 'default', `${c.alertCount} alerts`, c.affectedResources].filter(Boolean).join(' · ')}
                  </p>
                </Link>
              ))}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Recurring alert patterns</h3>
            {summary.recurrenceStats.length === 0 ? <p className="text-op-muted">No persisted recurrence history yet.</p> :
              <div className="space-y-1 max-h-48 overflow-auto">
                {summary.recurrenceStats.map((r, i) => (
                  <div key={`${r.environment}-${r.target}-${r.eventType}-${i}`} className="rounded border border-op-border/70 px-2 py-1.5">
                    <div className="font-medium">{r.target} · {r.eventType}</div>
                    <div className="text-op-muted">
                      {[r.environment || 'default', `${r.occurrenceCount} alerts`, `${r.incidentCount} incidents`].join(' · ')}
                    </div>
                  </div>
                ))}
              </div>}
          </div>

          <form className="space-y-2" onSubmit={e => { e.preventDefault(); void saveConfig() }}>
            <h3 className="text-sm font-semibold">Blast radius & window</h3>
            <label className="block">Window (minutes)
              <input type="number" min="1" max="120" required value={windowMinutes}
                onChange={e => { setWindowMinutes(e.target.value); setStatus('') }}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <label className="block">Blast radius weight (1–10)
              <input type="number" min="1" max="10" required value={blastWeight}
                onChange={e => { setBlastWeight(e.target.value); setStatus('') }}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <label className="block">Critical services (comma-separated)
              <input type="text" placeholder="checkout, auth-api" value={criticalServices}
                onChange={e => { setCriticalServices(e.target.value); setStatus('') }}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <div className="flex items-center gap-2">
              <button className="rounded bg-op-accent px-3 py-1.5 font-semibold text-op-accent-fg" disabled={status === 'Saving…'}>
                Save rules
              </button>
              <span role="status">{status}</span>
            </div>
          </form>
        </div>}
    </>}
  </div>
}

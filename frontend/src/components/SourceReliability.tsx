import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ReliabilityHistory, type ReliabilitySource, type SloObjectiveStatus } from '../services/api'

export function SourceReliability({ project }: { project: number }) {
  const [open,setOpen] = useState(false)
  const [sources,setSources] = useState<ReliabilitySource[] | null>()
  const [slos,setSlos] = useState<SloObjectiveStatus[]>([])
  const [slosError,setSlosError] = useState('')
  const loadedProjectRef = useRef<number | null>(null)
  const [id,setId] = useState('')
  const [sloName,setSloName] = useState('')
  const [sloService,setSloService] = useState('')
  const [sloEnv,setSloEnv] = useState('Production')
  const [sloAvail,setSloAvail] = useState('99.9')
  const [sloLatency,setSloLatency] = useState('500')
  const [sloBusy,setSloBusy] = useState(false)
  const [removingId,setRemovingId] = useState<number | null>(null)
  const [sloStatus,setSloStatus] = useState('')

  useEffect(() => {
    if (!open || loadedProjectRef.current === project) return
    loadedProjectRef.current = project
    let active = true
    setSlosError('')
    api.reliabilitySources(project).then(items => {
      if (!active) return
      setSources(items)
      setId(items[0]?.id ?? '')
      if (items[0]) {
        setSloService(prev => prev || items[0].name)
        setSloEnv(items[0].environment || 'Production')
      }
    }).catch(() => {
      if (active) {
        loadedProjectRef.current = null
        setSources(null)
      }
    })
    if (api.getSlos) {
      api.getSlos(project).then(items => {
        if (active && items) {
          setSlos(items)
          setSlosError('')
        }
      }).catch(() => {
        if (active) {
          loadedProjectRef.current = null
          setSlosError('Could not load SLO objectives.')
        }
      })
    }
    return () => { active = false }
  },[project,open])

  async function addSlo() {
    if (sloBusy || !sloName.trim() || !sloService.trim()) return
    setSloBusy(true)
    setSloStatus('Saving objective…')
    try {
      const created = await api.createSlo(project, {
        name: sloName.trim(),
        service: sloService.trim(),
        environment: sloEnv.trim() || 'Production',
        sourceId: id || null,
        availabilityTarget: Number(sloAvail),
        latencyTargetMs: Number(sloLatency),
        windowHours: 168,
      })
      setSlos(prev => [...prev, created])
      setSloName('')
      setSloStatus('Objective saved')
    } catch {
      setSloStatus('Could not save objective.')
    } finally {
      setSloBusy(false)
    }
  }

  async function removeSlo(sloId: number) {
    if (removingId !== null) return
    setRemovingId(sloId)
    setSloStatus('')
    try {
      await api.deleteSlo(project, sloId)
      setSlos(prev => prev.filter(s => s.id !== sloId))
    } catch {
      setSloStatus('Could not remove objective.')
    } finally {
      setRemovingId(null)
    }
  }

  const selected = sources?.find(s => s.id === id)
  return <div className="border-t border-op-border pt-3 space-y-3">
    <button type="button" aria-expanded={open} className="font-semibold" onClick={() => setOpen(!open)}>
      {open ? '−' : '+'} Capacity and reliability · 7 days
    </button>
    {open && <>
      {sources === null ? <p role="alert">Could not load sources. Reopen to retry.</p> :
        !sources ? <p>Loading sources…</p> : !sources.length ? <p>No monitoring sources registered for this project.</p> :
        <select aria-label="Monitoring source" className="max-w-full rounded-lg bg-op-raised p-2" value={id} onChange={e => setId(e.target.value)}>
          {sources.map(s => <option key={s.id} value={s.id}>{s.name} · {s.environment}</option>)}
        </select>}
      {selected && <SourceDetails key={id} project={project} source={selected}
        saved={target => setSources(items => items?.map(s => s.id === id ? {...s,target} : s))} />}

      <div className="border-t border-op-border/60 pt-3 space-y-3 text-xs">
        <h3 className="text-sm font-semibold">Persistent SLO objectives &amp; breach attribution</h3>
        {slosError && <p role="alert" className="text-rose-600 dark:text-rose-400">{slosError}</p>}
        <form className="grid gap-2 sm:grid-cols-7 items-end" onSubmit={e => { e.preventDefault(); void addSlo() }}>
          <label className="block sm:col-span-2">Objective name
            <input type="text" required disabled={sloBusy} placeholder="Checkout API Latency & Availability" value={sloName}
              onChange={e => { setSloName(e.target.value); setSloStatus('') }}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
          </label>
          <label className="block">Service
            <input type="text" required disabled={sloBusy} placeholder="checkout" value={sloService}
              onChange={e => setSloService(e.target.value)}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
          </label>
          <label className="block">Environment
            <input type="text" required disabled={sloBusy} placeholder="Production" value={sloEnv}
              onChange={e => setSloEnv(e.target.value)}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
          </label>
          <label className="block">Availability (%)
            <input type="number" required disabled={sloBusy} min="0.001" max="99.999" step="0.001" value={sloAvail}
              onChange={e => setSloAvail(e.target.value)}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
          </label>
          <label className="block">Latency (ms)
            <input type="number" required disabled={sloBusy} min="1" max="120000" value={sloLatency}
              onChange={e => setSloLatency(e.target.value)}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
          </label>
          <button disabled={sloBusy} className="rounded bg-op-accent px-3 py-1.5 font-semibold text-op-accent-fg disabled:opacity-50">Add SLO</button>
        </form>
        {sloStatus && <p role="status">{sloStatus}</p>}

        {slos.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {slos.map(slo => (
              <div key={slo.id} className={`rounded-lg border p-3 space-y-1.5 ${slo.breaching ? 'border-rose-500/60 bg-rose-500/5' : 'border-op-border'}`}>
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span>{slo.name} · {slo.service} ({slo.environment})</span>
                  <button type="button" disabled={removingId === slo.id} onClick={() => void removeSlo(slo.id)} className="text-op-muted hover:text-rose-500 disabled:opacity-50">Remove</button>
                </div>
                <p className="text-op-muted">
                  Target: ≥{slo.availabilityTarget}% avail · ≤{slo.latencyTargetMs}ms latency · window {slo.windowHours}h
                </p>
                <p className={slo.breaching || slo.recentBreaches.length > 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>
                  {slo.telemetryAvailable
                    ? `${slo.currentAvailabilityPct?.toFixed(3) ?? '—'}% avail · ${slo.currentLatencyMs?.toFixed(1) ?? '—'}ms avg · ${slo.burnRate?.toFixed(2) ?? '—'}× burn${slo.breaching ? ' · BREACHING' : ''}`
                    : slo.recentBreaches.length > 0
                    ? 'No live HTTP telemetry yet · Recorded breach below'
                    : 'Waiting for request telemetry'}
                </p>
                {slo.recentBreaches.length > 0 && (
                  <div className="space-y-1 border-t border-op-border/60 pt-1.5">
                    {slo.recentBreaches.slice(0, 3).map(b => (
                      <div key={b.id} className="space-y-0.5">
                        <p className="text-rose-500 font-medium">
                          {b.breachType} breach ({b.observedValue} vs {b.targetValue}) · {b.burnRate}× burn
                        </p>
                        <p className="text-op-muted">{b.attributionSummary}</p>
                        <div className="flex gap-3">
                          {b.attributedDeploymentId && (
                            <Link className="underline" to={`/deployments/${b.attributedDeploymentId}`}>Inspect deployment #{b.attributedDeploymentId}</Link>
                          )}
                          {b.attributedIncidentId && (
                            <Link className="underline" to={`/incidents?incident=${b.attributedIncidentId}&project=${project}`}>Inspect incident #{b.attributedIncidentId}</Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>}
  </div>
}

function SourceDetails({project,source,saved}: {project:number; source:ReliabilitySource; saved:(n:number)=>void}) {
  const [history,setHistory] = useState<ReliabilityHistory | null>()
  const [value,setValue] = useState(String(source.target ?? 99.9))
  const [status,setStatus] = useState('')
  useEffect(() => {
    let active = true
    api.reliabilityHistory(project,source.id).then(data => {if (active) setHistory(data)})
      .catch(() => {if (active) setHistory(null)})
    return () => { active = false }
  },[project,source.id])
  async function save() {
    const target = Number(value)
    setStatus('Saving…')
    try {
      await api.saveReliabilityTarget(project,source.id,target)
      saved(target)
      setStatus('Saved')
    } catch { setStatus('Could not save target.') }
  }
  return <div className="grid gap-4 md:grid-cols-2">
    <div className="space-y-2">
      <h3 className="font-semibold">Hourly utilization samples</h3>
      {history?.capacity.map(line => <p key={line}>{line}</p>)}
      {history === undefined && <p>Loading metrics…</p>}
      {history === null && <p role="alert">Could not load metric history.</p>}
      <Link className="underline" to={'/incidents?project=' + project}>Inspect project incidents</Link>
    </div>
    <div className="space-y-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => {e.preventDefault(); void save()}}>
        <label>HTTP non-5xx target (%) <input className="w-24 rounded border border-op-border bg-op-surface p-1"
          type="number" required min="0.001" max="99.999" step="0.001" value={value}
          onChange={e => {setValue(e.target.value); setStatus('')}} disabled={status === 'Saving…'} /></label>
        <button className="rounded bg-op-accent px-3 py-1 text-op-accent-fg" disabled={status === 'Saving…'}>Save target</button>
        <span role="status">{status}</span>
      </form>
      <p className="text-xs text-op-muted">{source.target == null ? 'No target saved' : 'Saved target ' + source.target + '%'} · {history?.observedHours ?? '—'}/168 hours recorded</p>
      {history && (['1h','24h','168h'] as const).map(window => {
        const rate = history.success[window]
        const burn = source.target != null && rate != null ? (100-rate)/(100-source.target) : null
        return <p key={window} className={burn != null && burn > 1 ? 'font-semibold text-rose-500' : ''}>
          {window === '168h' ? '7d' : window} · {rate == null ? 'Insufficient request data' : rate.toFixed(3) + '% non-5xx'}
          {burn != null && ' · ' + burn.toFixed(2) + '× burn' + (burn > 1 ? ' · over budget' : '')}
        </p>
      })}
    </div>
  </div>
}

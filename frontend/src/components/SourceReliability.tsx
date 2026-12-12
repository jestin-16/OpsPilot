import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ReliabilityHistory, type ReliabilitySource } from '../services/api'

export function SourceReliability({ project }: { project: number }) {
  const [open,setOpen] = useState(false)
  const [sources,setSources] = useState<ReliabilitySource[] | null>()
  const [id,setId] = useState('')
  useEffect(() => {
    if (!open || sources) return
    let active = true
    api.reliabilitySources(project).then(items => {
      if (!active) return
      setSources(items)
      setId(items[0]?.id ?? '')
    }).catch(() => { if (active) setSources(null) })
    return () => { active = false }
  },[project,open,sources])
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

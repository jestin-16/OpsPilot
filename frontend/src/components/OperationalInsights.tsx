import { AlertCorrelationPanel } from './AlertCorrelationPanel'
import { CapacityCostPanel } from './CapacityCostPanel'
import { PredictiveAnomalyPanel } from './PredictiveAnomalyPanel'
import { SourceReliability } from './SourceReliability'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, type TimelinePage } from '../services/api'
import { investigation, clusters, timeline, trend, type Snapshot } from '../lib/operations'
import { DeploymentRisk } from './DeploymentRisk'

function useClusterMetrics() {
  const [samples, setSamples] = useState<{cpu: number; memory: number}[]>([])
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      if (typeof document !== 'undefined' && document.hidden) {
        timer = setTimeout(refresh, 30000)
        return
      }
      const m = await api.getMetrics('prometheus').catch(() => null)
      if (stopped) return
      if (m?.source === 'Prometheus' && m.status === 'AVAILABLE' && m.memoryTotalMb > 0 && m.memoryUsedMb > 0) {
        const point = { cpu: m.cpuUsagePercent, memory: 100 * m.memoryUsedMb / m.memoryTotalMb }
        setSamples(prev => [...prev.slice(-59), point])
      } else setSamples([])
      timer = setTimeout(refresh, 30000)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [])
  return samples
}

function guide(symptom: string) {
  if (/oom|memory/i.test(symptom)) return ['Compare peak memory with limits.', 'Check termination reasons and recent limit changes.', 'A higher limit reduces eviction risk but consumes node headroom.']
  if (/crash|restart/i.test(symptom)) return ['Inspect the previous container logs.', 'Compare image and configuration with the last healthy release.', 'A rollback may restore availability but can conflict with schema changes.']
  return ['Confirm the affected resource and time window.', 'Compare preceding changes with error logs and health checks.', 'Pausing a rollout limits exposure but delays delivery.']
}

function History({ project, hours, service, environment }: {
  project: number; hours: number; service: string; environment: string
}) {
  const [page,setPage] = useState(0)
  const [history,setHistory] = useState<TimelinePage>()
  const [loading,setLoading] = useState(false)
  const [failed,setFailed] = useState(false)
  async function load(next: number) {
    setLoading(true)
    setFailed(false)
    try {
      const result = await api.getProjectTimeline(project, { hours, service, environment, page: next, asOf: history?.asOf })
      setHistory(result)
      setPage(next)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }
  function path(kind: string, ref: string) {
    if (kind === 'Incident') return '/incidents?incident=' + ref + '&project=' + project
    if (kind === 'Release') return '/deployments/' + ref
    if (kind === 'Commit' || kind === 'Merge') return '/github'
    if (kind === 'Alert') return '/incidents?project=' + project
    return /kubernetes|k8s/i.test(kind) ? '/kubernetes' : '/logs'
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-4 text-xs font-semibold">
      {!history ? <button disabled={loading} onClick={() => load(0)}>Browse project history →</button> : <>
        <button onClick={() => {setHistory(undefined); setFailed(false)}} disabled={loading}>Close history</button>
        <button disabled={loading || page === 0} className="disabled:opacity-40" onClick={() => load(page-1)}>Newer</button>
        <span>Page {page+1}</span>
        <button disabled={loading || !history.more} className="disabled:opacity-40" onClick={() => load(page+1)}>Older</button>
      </>}
      {loading && <span role="status">Loading history…</span>}
      {failed && <span role="alert">Could not load history. Try again.</span>}
    </div>
    {history && <div key={page} className="max-h-72 overflow-auto rounded-lg border border-op-border p-3">
      {!history.entries.length && <p>No records match the selected filters.</p>}
      {history.entries.map(r => <Link key={r.kind + ':' + r.ref} to={path(r.kind,r.ref)} className="block py-2 hover:underline break-words">
        <time className="text-xs text-op-muted">{new Date(r.at).toLocaleString()}</time>
        <strong> · {r.kind} </strong>{[r.environment,r.service,r.text].filter(Boolean).join(' · ')}
      </Link>)}
    </div>}
  </div>
}

export function OperationalInsights({ data, incomplete }: { data: Snapshot; incomplete: boolean }) {
  const [params] = useSearchParams()
  const urlProject = params.get('project') || ''
  const [project,setProject] = useState(urlProject)
  useEffect(() => {
    if (urlProject) {
      setProject(urlProject)
      setService('')
      setEnvironment('')
    }
  }, [urlProject])
  const [environment,setEnvironment] = useState('')
  const [service,setService] = useState('')
  const [hours,setHours] = useState('24')
  const [corrWindow,setCorrWindow] = useState(15)
  const [criticalServices,setCriticalServices] = useState<string[]>([])
  const samples = useClusterMetrics()
  const current = samples.at(-1)
  const rows = timeline(data)
  const projects = new Map<number,string>()
  for (const r of rows) if (r.project) projects.set(r.project, 'Project #' + r.project)
  for (const r of data.resources) if (!projects.has(r.projectId)) projects.set(r.projectId, 'Project #' + r.projectId)
  for (const d of data.deployments) projects.set(d.projectId, d.projectName)
  const scoped = rows.filter(r => !project || r.project === Number(project))
  const cutoff = Date.now() - Number(hours)*3600000
  const visible = scoped.filter(r => r.at >= cutoff && (!environment || r.environment === environment) && (!service || r.service === service))
  const incident = visible.find(r => r.kind === 'Incident' && r.project)
  const leads = incident ? investigation(scoped, incident) : []
  const release = leads.find(r => r.kind === 'Release')
  const alerts = data.alerts.filter(a => (!project || a.projectId === Number(project)) && (!environment || a.environment === environment))
  const groups = clusters(alerts, { windowMinutes: corrWindow, criticalServices })
  const field = 'rounded-lg border border-op-border bg-op-surface px-3 py-2 max-w-full'
  return <section className="rounded-2xl border border-op-border bg-op-surface p-5 text-sm text-op-fg space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Operational timeline</h2>
      <div className="flex flex-wrap gap-2">
        <select className={field} aria-label="Project" value={project} onChange={e => {setProject(e.target.value); setService(''); setEnvironment('')}}>
          <option value="">All projects</option>
          {project && !projects.has(Number(project)) && <option value={project}>Project #{project}</option>}
          {[...projects].map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select className={field} aria-label="Environment" value={environment} onChange={e => setEnvironment(e.target.value)}>
          <option value="">All environments</option>
          {[...new Set(scoped.map(r => r.environment))].map(v => v && <option key={v}>{v}</option>)}
        </select>
        <select className={field} aria-label="Service" value={service} onChange={e => setService(e.target.value)}>
          <option value="">All services</option>
          {[...new Set(scoped.map(r => r.service))].map(v => v && <option key={v}>{v}</option>)}
        </select>
        <select className={field} aria-label="Time range" value={hours} onChange={e => setHours(e.target.value)}>
          {[1,6,24,168].map(h => <option key={h} value={h}>Last {h} hours</option>)}
        </select>
      </div>
    </div>
    <p className="text-xs text-op-muted">Recent records only, including the latest 20 log lines. Filters exclude records missing the selected field.</p>
    <div className="max-h-56 overflow-auto divide-y divide-op-border">
      {visible.map((r,i) => <Link key={i} to={r.path} className="flex flex-wrap gap-3 py-2 hover:underline">
        <time className="text-op-muted">{new Date(r.at).toLocaleString()}</time>
        <strong>{r.kind}</strong><span>{[r.project && projects.get(r.project),r.environment,r.service].filter(Boolean).join(' / ')}</span>
        <span className="truncate flex-1 min-w-32" title={r.text}>{r.text}</span>
      </Link>)}
      {!visible.length && <p>No matching records in the current snapshot.</p>}
    </div>
    {project && <History key={JSON.stringify([project,hours,service,environment])}
      project={Number(project)} hours={Number(hours)} service={service} environment={environment} />}
    {incident && leads.length > 0 && <details className="rounded-lg bg-op-raised p-3">
      <summary className="cursor-pointer">30 minutes before “{incident.text}” · {leads.length} matching events</summary>
      <p className="my-2">Same project and known incident scope. Timing alone cannot establish the cause.</p>
      {release && <Link className="underline" to={release.path}>Inspect preceding release {release.text}</Link>}
      {leads.slice(0,10).map((r,i) => <p key={i} className="truncate">{new Date(r.at).toLocaleTimeString()} · {r.kind} · {r.text}</p>)}
    </details>}
    <div className="grid gap-4 lg:grid-cols-3 border-t border-op-border pt-4">
      <div className="space-y-2"><h3 className="font-semibold">Release risk</h3>
        {incomplete ? 'Waiting for all data sources.' : !project ? 'Choose a project to assess its releases.' :
          <DeploymentRisk key={project + ':' + environment} project={Number(project)} environment={environment} timeline={visible} />}
      </div>
      <div className="space-y-2"><h3 className="font-semibold">Cluster capacity</h3>
        {(['cpu','memory'] as const).map(key => {
          const values = samples.map(s => s[key])
          return <p key={key}>{key === 'cpu' ? 'CPU' : 'Memory'} {current && current[key] > 0 ? current[key].toFixed(1) + '% · ' + trend(values.includes(0) ? [current[key]] : values) : 'unavailable'}</p>
        })}
        <p className="text-xs text-op-muted">Prometheus · {samples.length} session samples · 30s interval · up to 60 samples</p>
      </div>
      <div className="space-y-2 max-h-52 overflow-auto"><h3 className="font-semibold">Open alert groups · {groups.length}</h3>
        <p className="text-xs text-op-muted">Project &amp; environment scoped · {corrWindow}-minute cross-tool groups</p>
        {groups.map(g => <details key={g[0].id}>
          <summary className="cursor-pointer">{[g[0].environment, g[0].service || g[0].resource || 'Unassigned', g[0].eventType].filter(Boolean).join(' · ')} × {g.length}</summary>
          <p>{g[0].message}</p>
          <ol className="list-decimal pl-5">{guide(g[0].eventType + ' ' + g[0].message).map(step => <li key={step}>{step}</li>)}</ol>
        </details>)}
      </div>
    </div>
    {project && <PredictiveAnomalyPanel key={'anom-' + project} project={Number(project)} />}
    {project && <AlertCorrelationPanel key={'corr-' + project} project={Number(project)}
      onConfigLoaded={(w, c) => { setCorrWindow(w); setCriticalServices(c) }} />}
    {project && <CapacityCostPanel key={'cost-' + project} project={Number(project)} />}
    {project && <SourceReliability key={project} project={Number(project)} />}
  </section>
}

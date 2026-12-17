import type { Alert, Deployment, Incident, InfrastructureEvent, LogEntry, PlatformResource } from '../services/api'

export interface Snapshot {
  alerts: Alert[]
  deployments: Deployment[]
  incidents: Incident[]
  events: InfrastructureEvent[]
  logs: LogEntry[]
  resources: PlatformResource[]
}

export interface Evidence {
  kind: string
  at: number
  project?: number | null
  service?: string | null
  environment?: string
  text: string
  path: string
}

export function timeline(data: Snapshot): Evidence[] {
  const rows: Evidence[] = []
  for (const d of data.deployments) {
    if (d.source === 'SIMULATED') continue
    rows.push({ kind: 'Release', at: Date.parse(d.deployedAt), project: d.projectId,
      environment: d.environment, text: d.version + ' · ' + d.status, path: '/deployments/' + d.id })
  }
  for (const i of data.incidents) rows.push({ kind: 'Incident', at: Date.parse(i.startedAt || i.createdAt),
    project: i.project?.id, service: i.affectedService || i.affectedResources, environment: i.relatedDeployment?.environment,
    text: i.title, path: '/incidents?incident=' + i.id + '&project=' + (i.project?.id ?? -1) })
  for (const a of data.alerts) rows.push({ kind: 'Alert', at: Date.parse(a.createdAt),
    project: a.projectId, service: a.resource, text: a.message || a.eventType, path: '/incidents' })
  for (const e of data.events) rows.push({ kind: e.provider || 'Infrastructure', at: Date.parse(e.timestamp),
    project: e.projectId, service: e.resourceId, text: e.message || e.eventType,
    path: /k8s|kubernetes/i.test(e.provider || '') ? '/kubernetes' : '/logs' })
  for (const l of data.logs) {
    if (/^(error|fatal|critical)$/i.test(l.logLevel)) rows.push({ kind: 'Error', at: Date.parse(l.timestamp),
      project: l.project?.id, service: l.sourceService, environment: l.deployment?.environment,
      text: l.message, path: '/logs' })
  }
  return rows.filter(r => Number.isFinite(r.at)).sort((a,b) => b.at - a.at)
}

const priority = (a: Alert) => ['CRITICAL','HIGH','ERROR','WARNING','MEDIUM','LOW'].indexOf(a.severity.toUpperCase())
export interface ClusterOptions {
  windowMinutes?: number
  criticalServices?: string[]
}

export function clusters(alerts: Alert[], options?: ClusterOptions) {
  const windowMs = Math.max(1, options?.windowMinutes ?? 15) * 60000
  const critical = new Set((options?.criticalServices ?? []).map(s => s.trim().toLowerCase()).filter(Boolean))
  const groups: Alert[][] = []
  const latest = new Map<string, Alert[]>()
  for (const a of alerts.filter(a => !/^(resolved|closed)$/i.test(a.status))
    .sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const env = a.environment?.trim().toLowerCase() || ''
    const target = (a.service || a.resource)?.trim().toLowerCase() || ''
    // When environment is present alongside projectId + target, allow cross-tool correlation across event types.
    const key = a.environment && target
      ? JSON.stringify([a.projectId, env, target])
      : JSON.stringify([a.projectId, env, a.resource, a.eventType])
    const group = latest.get(key)
    if (a.projectId && (a.resource || a.service) && a.eventType && group &&
        Date.parse(group[0].createdAt) - Date.parse(a.createdAt) <= windowMs) group.push(a)
    else {
      const next = [a]
      latest.set(key, next)
      groups.push(next)
    }
  }
  const rank = (group: Alert[]) => Math.min(...group.map(a => priority(a) < 0 ? 6 : priority(a)))
  const hasCritical = (group: Alert[]) => group.some(a =>
    critical.has((a.service || '').toLowerCase()) || critical.has((a.resource || '').toLowerCase()))
  return groups.sort((a,b) =>
    Number(hasCritical(b)) - Number(hasCritical(a)) || rank(a) - rank(b) || b.length - a.length)
}

export function trend(values: number[]) {
  const current = values.at(-1)
  if (current == null) return 'Unavailable'
  if (current >= 90) return 'High utilization · review headroom'
  if (values.length < 12) return 'Learning baseline'
  const base = values.slice(0,-1)
  const mean = base.reduce((sum,n) => sum+n,0) / base.length
  const deviation = Math.sqrt(base.reduce((sum,n) => sum+(n-mean)**2,0) / base.length)
  if (current - mean > Math.max(10, 3 * deviation)) return 'Spike above baseline'
  if (values.every(n => n < 20)) return 'Low utilization · verify peak demand before downsizing'
  if (values.every(n => n >= 75)) return 'Sustained load · review capacity'
  return 'Within recent range'
}

export function budget(samples: {success: number; latency: number}[], target: number, limit: number) {
  if (!samples.length || !(target > 0 && target < 100 && limit > 0)) return null
  const missed = samples.filter(s => s.success !== 1 || !(s.latency <= limit)).length
  const fraction = missed / samples.length
  return { met: 100 * (1 - fraction), burn: fraction / (1 - target / 100), missed }
}

// A nearby release is a lead for investigation, never proof of causality.
export function investigation(rows: Evidence[], incident: Evidence) {
  if (!incident.project || incident.kind !== 'Incident') return []
  return rows.filter(row => row.project === incident.project && row.kind !== 'Incident'
    && row.at <= incident.at && incident.at - row.at <= 30 * 60000
    && (!incident.environment || row.environment === incident.environment)
    && (!incident.service || row.kind === 'Release' || row.service === incident.service))
}

import { expect, it } from 'vitest'
import { budget, clusters, investigation, timeline, trend } from './operations'
import type { Alert } from '../services/api'

function alert(id: number, minute: number, projectId = 1): Alert {
  return { id, projectId, resource: 'api', severity: 'HIGH', eventType: 'CrashLoopBackOff',
    createdAt: new Date(minute * 60000).toISOString(), status: 'OPEN' }
}

it('groups bursts without chaining across projects, time windows or missing resources', () => {
  const groups = clusters([alert(1,0),alert(2,10),alert(3,20),alert(4,20,2),
    {...alert(5,20),resource:null},{...alert(6,20),resource:null},{...alert(7,20),status:'RESOLVED'}])
  expect(groups.map(g => g.length)).toEqual([2,1,1,1,1])
})

it('limits the timeline to error logs and valid timestamps in descending order', () => {
  const rows = timeline({alerts:[alert(1,1)], resources:[], incidents:[], deployments:[], events:[],
    logs:['INFO','ERROR','FATAL'].map((logLevel,i) => ({logId:i,sourceService:'api',logLevel,message:'test',
      timestamp:i === 2 ? 'bad' : new Date(120000).toISOString()}))})
  expect(rows.map(r => r.kind)).toEqual(['Error','Alert'])
})

it('excludes future, stale, unrelated and unscoped evidence', () => {
  const incident = {kind:'Incident', at:2000000, project:1, environment:'prod', service:'api', text:'failure', path:'/incidents'}
  const log = {...incident,kind:'Error',at:1999999}
  expect(investigation([log,{...log,at:0},{...log,at:2000001},{...log,project:2},{...log,environment:undefined},
    {...log,service:'worker'}],incident)).toEqual([log])
})

it('requires a baseline before advising on capacity', () => {
  expect(trend([5])).toContain('Learning')
  expect(trend(Array(12).fill(5))).toContain('Low utilization')
  expect(trend([...Array(11).fill(30),60])).toContain('Spike')
})

it('counts slow and unsuccessful probes once each', () => {
  const samples = [{success:1,latency:500},{success:0,latency:800},{success:1,latency:501}]
  expect(budget(samples,90,500)?.burn).toBeCloseTo(6.6667)
  expect(budget([],90,500)).toBeNull()
  expect(budget(samples,100,500)).toBeNull()
})

it('groups cross-tool alerts by environment and prioritizes critical services', () => {
  const base = Date.UTC(2026, 11, 16, 10, 0)
  const items: Alert[] = [
    { id: 1, projectId: 1, resource: 'checkout', service: 'checkout', environment: 'Production', eventType: 'POD_CRASHED', severity: 'HIGH', status: 'OPEN', createdAt: new Date(base).toISOString() },
    { id: 2, projectId: 1, resource: 'checkout', service: 'checkout', environment: 'Production', eventType: 'BLACKBOX_DOWN', severity: 'HIGH', status: 'OPEN', createdAt: new Date(base + 60000).toISOString() },
    { id: 3, projectId: 1, resource: 'checkout', service: 'checkout', environment: 'Staging', eventType: 'POD_CRASHED', severity: 'CRITICAL', status: 'OPEN', createdAt: new Date(base + 60000).toISOString() },
  ]
  const grouped = clusters(items, { windowMinutes: 15, criticalServices: ['checkout'] })
  expect(grouped.map(g => g.length)).toEqual([1, 2])
  expect(grouped[0][0].environment).toBe('Staging')
  expect(grouped[1][0].environment).toBe('Production')
})

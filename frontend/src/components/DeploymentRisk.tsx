import { useEffect, useState } from 'react'
import { api, type RiskAssessment } from '../services/api'
import { openAiCopilot } from '../lib/copilotEvents'
import type { Evidence } from '../lib/operations'

export function DeploymentRisk({ project, environment, timeline }: {
  project: number; environment: string; timeline?: Evidence[]
}) {
  const [result, setResult] = useState<RiskAssessment | null>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const data = await api.getDeploymentRisk(project, environment).catch(() => null)
      if (!active) return
      setResult(data)
      timer = setTimeout(refresh, 60000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [project, environment, attempt])

  if (result === undefined) return <p role="status">Checking release risk…</p>
  if (!result) return <p>Risk assessment unavailable. <button type="button" className="underline"
    onClick={() => {setResult(undefined); setAttempt(a => a+1)}}>Retry</button></p>

  return <div className="space-y-2 text-sm">
    <p className="font-semibold">{result.level} {result.level !== 'Incomplete' && '· ' + result.score + '/100'} · {environment || 'All environments'}</p>
    <p>{result.strategy}</p>
    <p>{result.failed} of {result.completed} completed releases failed · {result.unhealthy} of {result.resources} resources need review · {result.alerts} open project alerts ({result.severe} high or critical)</p>
    <div className="flex flex-wrap gap-3 text-xs text-op-muted">
      {(['cpu','memory','egress'] as const).map(key => {
        const value = result.utilization[key]
        return <span key={key}>{key === 'cpu' ? 'CPU' : key === 'egress' ? 'Network egress' : 'Memory'} {value == null ? 'unavailable' : value.toFixed(1) + '%'}</span>
      })}
    </div>
    {timeline && <button className="underline" type="button" onClick={() => openAiCopilot(
      'Review project #' + project + ' and explain uncertainty. Suggest read-only checks. ' +
      JSON.stringify({environment, risk:result, timeline:timeline.slice(0,8).map(r => ({time:new Date(r.at).toISOString(),type:r.kind,path:r.path}))})
    )}>Review evidence with Copilot</button>}
  </div>
}

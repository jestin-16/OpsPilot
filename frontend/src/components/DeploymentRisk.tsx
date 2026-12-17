import { useEffect, useState } from 'react'
import { api, type RiskAssessment } from '../services/api'
import { openAiCopilot } from '../lib/copilotEvents'
import type { Evidence } from '../lib/operations'

export function DeploymentRisk({ project, environment, service = '', timeline }: {
  project: number; environment: string; service?: string; timeline?: Evidence[]
}) {
  const [result, setResult] = useState<RiskAssessment | null>()
  const [attempt, setAttempt] = useState(0)
  const trimmedService = service.trim()
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const data = await (trimmedService
        ? api.getDeploymentRisk(project, environment, trimmedService)
        : api.getDeploymentRisk(project, environment)).catch(() => null)
      if (!active) return
      setResult(data)
      timer = setTimeout(refresh, 60000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [project, environment, trimmedService, attempt])

  if (result === undefined) return <p role="status">Checking release risk…</p>
  if (!result) return <p>Risk assessment unavailable. <button type="button" className="underline"
    onClick={() => {setResult(undefined); setAttempt(a => a+1)}}>Retry</button></p>

  const calibration = result.calibration ?? []
  const factors = result.factors ?? []
  const calibrationSummary = result.calibrationSummary
  const totalObserved = calibration.reduce((sum, item) => sum + item.completed, 0)

  return <div className="space-y-2 text-sm">
    <p className="font-semibold">{result.level} {result.level !== 'Incomplete' && '· ' + result.score + '/100'} · {environment || 'All environments'}{trimmedService ? ' · ' + trimmedService : ''}</p>
    <p>{result.strategy}</p>
    {factors.length > 0 && (
      <div className="flex flex-wrap gap-1.5 text-xs">
        {factors.map(f => (
          <span key={f.factor} title={f.detail}
            className="rounded-md border border-op-border/70 bg-op-raised px-2 py-0.5 text-op-fg">
            {f.factor}{f.points > 0 ? ` (+${f.points})` : ''}
          </span>
        ))}
      </div>
    )}
    <p>{result.failed} of {result.completed} completed releases failed{trimmedService ? ` (${trimmedService})` : ''} · {result.unhealthy} of {result.resources} resources need review · {result.alerts} open project alerts ({result.severe} high or critical)</p>
    <div className="flex flex-wrap gap-3 text-xs text-op-muted">
      {(['cpu','memory','egress'] as const).map(key => {
        const value = result.utilization[key]
        return <span key={key}>{key === 'cpu' ? 'CPU' : key === 'egress' ? 'Network egress' : 'Memory'} {value == null ? 'unavailable' : value.toFixed(1) + '%'}</span>
      })}
    </div>
    <div className="border-t border-op-border/60 pt-2 text-xs text-op-muted space-y-1">
      <p className="font-medium text-op-fg">Observed pre-deploy check outcomes</p>
      {calibration.length === 0 ? (
        <p>No linked pre-deploy checks with completed outcomes yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            {calibration.map(item => (
              <span key={item.level}>{item.level}: {item.failed}/{item.completed} failed</span>
            ))}
          </div>
          <p>
            {totalObserved} linked {totalObserved === 1 ? 'check' : 'checks'}
            {totalObserved < 20 ? ' · Low sample size; score is a heuristic, not a failure probability.' : ' · Heuristic score is not a failure probability.'}
          </p>
          {calibrationSummary && calibrationSummary.observedFailureRatePct != null && (
            <p className="text-[11px] text-op-muted">
              Observed rate: {calibrationSummary.observedFailureRatePct.toFixed(1)}% · Tier smoothed: {calibrationSummary.calibratedFailureRatePct?.toFixed(1) ?? '0.0'}% · {calibrationSummary.guidance}
            </p>
          )}
        </>
      )}
    </div>
    {timeline && <button className="underline" type="button" onClick={() => openAiCopilot(
      'Review project #' + project + ' and explain uncertainty. Suggest read-only checks. ' +
      JSON.stringify({environment, ...(trimmedService ? {service: trimmedService} : {}), risk:result, timeline:timeline.slice(0,8).map(r => ({time:new Date(r.at).toISOString(),type:r.kind,path:r.path}))})
    )}>Review evidence with Copilot</button>}
  </div>
}

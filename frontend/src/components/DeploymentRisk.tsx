import { useEffect, useRef, useState } from 'react'
import { api, type RiskAssessment } from '../services/api'
import { openAiCopilot } from '../lib/copilotEvents'
import type { Evidence } from '../lib/operations'

type AiRiskCommentary = Awaited<ReturnType<typeof api.assessDeploymentRisk>>

export function DeploymentRisk({ project, environment, service = '', timeline }: {
  project: number; environment: string; service?: string; timeline?: Evidence[]
}) {
  const [result, setResult] = useState<RiskAssessment | null>()
  const [attempt, setAttempt] = useState(0)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiInsight, setAiInsight] = useState<AiRiskCommentary | null>(null)
  const aiSeqRef = useRef(0)
  const trimmedService = service.trim()

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    aiSeqRef.current += 1
    setResult(undefined)
    setAiInsight(null)
    setAiError('')
    setAiLoading(false)
    async function refresh() {
      if (typeof document !== 'undefined' && document.hidden) {
        timer = setTimeout(refresh, 60000)
        return
      }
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

  async function requestAiCommentary() {
    if (aiLoading) return
    const seq = ++aiSeqRef.current
    setAiLoading(true)
    setAiError('')
    try {
      const commentary = await api.assessDeploymentRisk({
        projectId: project,
        environment: environment || 'Production',
        ...(trimmedService ? { version: trimmedService } : {}),
      })
      if (seq !== aiSeqRef.current) return
      setAiInsight(commentary)
    } catch {
      if (seq !== aiSeqRef.current) return
      setAiInsight(null)
      setAiError('AI risk commentary is unavailable right now.')
    } finally {
      if (seq === aiSeqRef.current) setAiLoading(false)
    }
  }

  if (result === undefined) return <p role="status">Checking release risk…</p>
  if (!result) return <p>Risk assessment unavailable. <button type="button" className="underline"
    onClick={() => {setResult(undefined); setAttempt(a => a+1)}}>Retry</button></p>

  const calibration = result.calibration ?? []
  const factors = result.factors ?? []
  const calibrationSummary = result.calibrationSummary
  const totalObserved = calibration.reduce((sum, item) => sum + item.completed, 0)
  const aiOffline = aiInsight?.engineModel === 'Offline' || aiInsight?.riskLevel === 'UNKNOWN'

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

    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
      <button type="button" className="underline" disabled={aiLoading} onClick={() => void requestAiCommentary()}>
        {aiLoading ? 'Loading AI commentary…' : aiInsight ? 'Refresh AI risk commentary' : 'Get AI risk commentary (optional)'}
      </button>
      {timeline && <button className="underline" type="button" onClick={() => openAiCopilot(
        'Review project #' + project + ' and explain uncertainty. Suggest read-only checks. ' +
        JSON.stringify({environment, ...(trimmedService ? {service: trimmedService} : {}), risk:result, timeline:timeline.slice(0,8).map(r => ({time:new Date(r.at).toISOString(),type:r.kind,path:r.path}))})
      )}>Review evidence with Copilot</button>}
    </div>

    {aiError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{aiError}</p>}
    {aiInsight && (
      <div className="rounded-lg border border-op-border bg-op-raised/50 p-3 text-xs space-y-1.5" aria-label="Optional AI risk commentary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-op-fg">
            Optional AI commentary · {aiOffline ? 'AI Offline (no score generated)' : `${aiInsight.dominantCategory} (${aiInsight.engineModel})`}
          </span>
          {aiInsight.evidenceMeta?.collectedAt && (
            <span className="text-op-subtle">
              Evidence checked {new Date(aiInsight.evidenceMeta.collectedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        <p className="text-op-subtle">Does not modify the deterministic score, factors, calibration, or release approvals.</p>
        {aiInsight.topSignals.length > 0 && (
          <ul className="list-disc pl-4 text-op-fg space-y-0.5">
            {aiInsight.topSignals.map((sig, i) => <li key={`${i}-${sig}`}>{sig}</li>)}
          </ul>
        )}
        {aiInsight.recommendations.length > 0 && (
          <ul className="list-disc pl-4 text-op-muted space-y-0.5">
            {aiInsight.recommendations.map((rec, i) => <li key={`${i}-${rec}`}>{rec}</li>)}
          </ul>
        )}
        {aiInsight.evidenceMeta && (
          <p className="text-[11px] text-op-subtle">
            {aiInsight.evidenceMeta.source === 'server_observed'
              ? `Observed ${aiInsight.evidenceMeta.observedLogsCount ?? 0} redacted warn/error log(s) (24h)${aiInsight.evidenceMeta.latestLogAt ? ` · latest ${new Date(aiInsight.evidenceMeta.latestLogAt).toLocaleString()}` : ''}`
              : 'Caller-supplied evidence only'}
            {aiInsight.evidenceMeta.gaps && aiInsight.evidenceMeta.gaps.length > 0
              ? ` · Gaps: ${aiInsight.evidenceMeta.gaps.join('; ')}`
              : ''}
          </p>
        )}
      </div>
    )}
  </div>
}

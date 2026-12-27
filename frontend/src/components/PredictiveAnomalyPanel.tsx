import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type PredictiveAnomalyOverview } from '../services/api'

export function PredictiveAnomalyPanel({ project }: { project: number }) {
  const [open, setOpen] = useState(false)
  const [overview, setOverview] = useState<PredictiveAnomalyOverview | null>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!open || overview !== undefined) return
    let active = true
    api.getProjectAnomalies(project)
      .then(data => { if (active) setOverview(data) })
      .catch(() => { if (active) setOverview(null) })
    return () => { active = false }
  }, [open, project, overview, attempt])

  const retry = () => {
    setOverview(undefined)
    setAttempt(a => a + 1)
  }

  return (
    <details className="border-t border-op-border pt-3" open={open}
      onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-semibold">Predictive anomaly &amp; saturation monitor</summary>
      <div className="mt-3 space-y-3 text-xs">
        {overview === undefined && <p role="status">Loading baseline models and saturation forecasts…</p>}
        {overview === null && (
          <p role="alert">
            Could not load predictive anomaly telemetry.{' '}
            <button type="button" className="underline font-semibold" onClick={retry}>Retry</button>
          </p>
        )}
        {overview && (
          <>
            {!overview.telemetryAvailable && (
              <p className="text-op-muted">Prometheus predictive series unavailable for this window.</p>
            )}
            {overview.telemetryAvailable && overview.signals.length === 0 && (
              <p className="text-op-muted">Collecting minute-aligned samples (requires 40+ baseline and 5 recent minutes per metric).</p>
            )}
            {overview.signals.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {overview.signals.map(s => {
                  const unit = s.unit === 'ms' ? ' ms' : '%'
                  return (
                    <div key={s.signal} className="rounded-lg border border-op-border bg-op-raised p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-op-fg">{s.label}</span>
                        <span className={s.activeCondition
                          ? 'rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/20 text-amber-700 dark:text-amber-300'
                          : 'text-[10px] text-op-muted'}>
                          {s.activeCondition ?? 'NORMAL'}
                        </span>
                      </div>
                      <p>
                        Current <strong>{s.current.toFixed(1)}{unit}</strong> · Baseline {s.baselineMean.toFixed(1)}{unit} (±{s.stddev.toFixed(1)}) · Threshold {s.threshold.toFixed(1)}{unit}
                      </p>
                      <p className="text-op-muted">
                        Slope {s.slopePerMin >= 0 ? '+' : ''}{s.slopePerMin.toFixed(2)}{unit}/min
                        {s.etaToSaturationMinutes != null ? ` · 95% saturation ETA ~${s.etaToSaturationMinutes.toFixed(1)} min` : ''}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
            {overview.activeSignals.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-op-fg">Active correlated anomaly incidents</p>
                {overview.activeSignals.map(a => (
                  <p key={`${a.incidentId}:${a.signal}`} className="flex flex-wrap gap-2">
                    <Link className="underline" to={`/incidents?incident=${a.incidentId}&project=${project}`}>
                      #{a.incidentId} {a.incidentTitle}
                    </Link>
                    <span>({a.signal} · {a.condition}) · {a.detail}</span>
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </details>
  )
}

import { useEffect, useRef, useState } from 'react'
import { api, type CapacityCostSummary } from '../services/api'

export function CapacityCostPanel({ project }: { project: number }) {
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<CapacityCostSummary | null>()
  const [attempt, setAttempt] = useState(0)
  const [serviceName, setServiceName] = useState('AmazonEC2')
  const [amountUsd, setAmountUsd] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    if (!open || summary !== undefined) return
    let active = true
    api.getCapacityCost(project)
      .then(data => { if (active) setSummary(data) })
      .catch(() => { if (active) setSummary(null) })
    return () => { active = false }
  }, [open, project, summary, attempt])

  const retry = () => {
    setSummary(undefined)
    setAttempt(a => a + 1)
  }

  async function syncAws() {
    if (busy) return
    setBusy(true)
    setStatus('Syncing AWS Cost Explorer…')
    try {
      const updated = await api.syncAwsCosts(project, 30)
      if (!mountedRef.current) return
      setSummary(updated)
      setStatus('AWS billing synced')
    } catch {
      if (mountedRef.current) setStatus('Could not sync AWS Cost Explorer.')
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  async function importCost() {
    if (busy) return
    const amt = Number(amountUsd)
    if (!Number.isFinite(amt) || amt < 0 || !serviceName.trim()) return
    const today = new Date().toISOString().slice(0, 10)
    setBusy(true)
    setStatus('Importing billing entry…')
    try {
      const updated = await api.importBillingCosts(project, [{
        periodStart: today,
        periodEnd: today,
        serviceName: serviceName.trim(),
        amountUsd: amt,
        currency: 'USD',
      }])
      if (!mountedRef.current) return
      setSummary(updated)
      setAmountUsd('')
      setStatus('Billing entry saved')
    } catch {
      if (mountedRef.current) setStatus('Could not import billing entry.')
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return <div className="border-t border-op-border pt-3 space-y-3">
    <button type="button" aria-expanded={open} className="font-semibold" onClick={() => setOpen(!open)}>
      {open ? '−' : '+'} Infrastructure cost &amp; right-sizing
    </button>
    {open && <>
      {summary === null ? (
        <p role="alert">
          Could not load cost optimization summary.{' '}
          <button type="button" className="underline font-semibold" onClick={retry}>Retry</button>
        </p>
      ) : !summary ? <p>Loading capacity &amp; AWS billing data…</p> :
        <div className="grid gap-4 lg:grid-cols-3 text-xs">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">AWS spend summary</h3>
            {summary.billingDataAvailable ? (
              <>
                <p className="font-medium">
                  30d observed: ${summary.total30dUsd.toFixed(2)} · Projected monthly: ${summary.projectedMonthlyUsd.toFixed(2)} ({summary.observedBillingDays} days)
                </p>
                <div className="space-y-1 max-h-40 overflow-auto">
                  {summary.serviceBreakdown.map(s => (
                    <div key={s.serviceName} className="flex justify-between rounded border border-op-border/70 px-2 py-1">
                      <span>{s.serviceName}</span>
                      <span className="font-mono">${s.totalUsd.toFixed(2)} {s.currency}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-op-muted">No AWS cost snapshots ingested for this project yet.</p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {summary.awsIntegrationConnected && (
                <button type="button" disabled={busy} onClick={() => void syncAws()}
                  className="rounded bg-op-accent px-3 py-1.5 font-semibold text-op-accent-fg disabled:opacity-50">
                  Sync AWS Cost Explorer
                </button>
              )}
              {status && <span role="status">{status}</span>}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Right-sizing &amp; savings</h3>
            {summary.recommendations.map((rec, i) => (
              <div key={i} className="rounded border border-op-border p-2 space-y-1">
                <div className="flex items-center justify-between font-semibold">
                  <span>{rec.title}</span>
                  {rec.estimatedMonthlySavingsUsd != null && rec.estimatedMonthlySavingsUsd > 0 && (
                    <span className="text-emerald-700 dark:text-emerald-400">~${rec.estimatedMonthlySavingsUsd.toFixed(2)}/mo</span>
                  )}
                </div>
                <p className="text-op-muted">{rec.detail}</p>
              </div>
            ))}
          </div>

          <form className="space-y-2" onSubmit={e => { e.preventDefault(); void importCost() }}>
            <h3 className="text-sm font-semibold">Import AWS billing entry</h3>
            <label className="block">AWS service
              <input type="text" required disabled={busy} value={serviceName} onChange={e => setServiceName(e.target.value)}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <label className="block">Amount (USD)
              <input type="number" required disabled={busy} min="0" step="0.01" placeholder="125.50" value={amountUsd}
                onChange={e => setAmountUsd(e.target.value)}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <button disabled={busy} className="rounded bg-op-raised border border-op-border px-3 py-1.5 font-semibold disabled:opacity-50">
              Record billing snapshot
            </button>
          </form>
        </div>}
    </>}
  </div>
}

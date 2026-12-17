import { useEffect, useState } from 'react'
import { api, type CapacityCostSummary } from '../services/api'

export function CapacityCostPanel({ project }: { project: number }) {
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<CapacityCostSummary | null>()
  const [serviceName, setServiceName] = useState('AmazonEC2')
  const [amountUsd, setAmountUsd] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!open || summary) return
    let active = true
    api.getCapacityCost(project)
      .then(data => { if (active) setSummary(data) })
      .catch(() => { if (active) setSummary(null) })
    return () => { active = false }
  }, [open, project, summary])

  async function syncAws() {
    setStatus('Syncing AWS Cost Explorer…')
    try {
      const updated = await api.syncAwsCosts(project, 30)
      setSummary(updated)
      setStatus('AWS billing synced')
    } catch {
      setStatus('Could not sync AWS Cost Explorer.')
    }
  }

  async function importCost() {
    const amt = Number(amountUsd)
    if (!Number.isFinite(amt) || amt < 0 || !serviceName.trim()) return
    const today = new Date().toISOString().slice(0, 10)
    setStatus('Importing billing entry…')
    try {
      const updated = await api.importBillingCosts(project, [{
        periodStart: today,
        periodEnd: today,
        serviceName: serviceName.trim(),
        amountUsd: amt,
        currency: 'USD',
      }])
      setSummary(updated)
      setAmountUsd('')
      setStatus('Billing entry saved')
    } catch {
      setStatus('Could not import billing entry.')
    }
  }

  return <div className="border-t border-op-border pt-3 space-y-3">
    <button type="button" aria-expanded={open} className="font-semibold" onClick={() => setOpen(!open)}>
      {open ? '−' : '+'} Infrastructure cost &amp; right-sizing
    </button>
    {open && <>
      {summary === null ? <p role="alert">Could not load cost optimization summary. Reopen to retry.</p> :
        !summary ? <p>Loading capacity &amp; AWS billing data…</p> :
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
                <button type="button" onClick={() => void syncAws()}
                  className="rounded bg-op-accent px-3 py-1.5 font-semibold text-op-accent-fg">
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
                    <span className="text-emerald-600">~${rec.estimatedMonthlySavingsUsd.toFixed(2)}/mo</span>
                  )}
                </div>
                <p className="text-op-muted">{rec.detail}</p>
              </div>
            ))}
          </div>

          <form className="space-y-2" onSubmit={e => { e.preventDefault(); void importCost() }}>
            <h3 className="text-sm font-semibold">Import AWS billing entry</h3>
            <label className="block">AWS service
              <input type="text" required value={serviceName} onChange={e => setServiceName(e.target.value)}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <label className="block">Amount (USD)
              <input type="number" required min="0" step="0.01" placeholder="125.50" value={amountUsd}
                onChange={e => setAmountUsd(e.target.value)}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5" />
            </label>
            <button className="rounded bg-op-raised border border-op-border px-3 py-1.5 font-semibold">
              Record billing snapshot
            </button>
          </form>
        </div>}
    </>}
  </div>
}

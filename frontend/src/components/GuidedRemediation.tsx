import { useEffect, useState, type RefObject } from 'react'
import { api, type RemediationExecutionRecord, type RemediationRunbook } from '../services/api'
import { errorMessage } from '../services/projectApi'

export function GuidedRemediation({
  incidentId,
  headingRef,
}: {
  incidentId: number
  headingRef?: RefObject<HTMLHeadingElement | null>
}) {
  const [runbooks, setRunbooks] = useState<RemediationRunbook[]>([])
  const [history, setHistory] = useState<RemediationExecutionRecord[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [targetResource, setTargetResource] = useState('')
  const [params, setParams] = useState<Record<string, string>>({})
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setRunbooks([])
    setHistory([])
    setSelectedId('')
    setTargetResource('')
    setParams({})
    setApproved(false)
    setError('')
    setBusy(true)
    api.getRemediations(incidentId)
      .then(data => {
        if (!active) return
        setRunbooks(data.runbooks)
        setHistory(data.history)
        const first = data.runbooks[0]
        if (first) {
          setSelectedId(first.runbookId)
          setTargetResource(first.targetResource)
          setParams(first.defaultParameters ?? {})
        }
      })
      .catch(err => { if (active) setError(errorMessage(err, 'Could not load remediation runbooks.')) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [incidentId])

  const selected = runbooks.find(r => r.runbookId === selectedId) ?? runbooks[0]

  function chooseRunbook(nextId: string) {
    setSelectedId(nextId)
    setApproved(false)
    const found = runbooks.find(r => r.runbookId === nextId)
    if (found) {
      setTargetResource(found.targetResource)
      setParams(found.defaultParameters ?? {})
    }
  }

  async function execute() {
    if (!selected || !approved) return
    setBusy(true)
    setError('')
    try {
      const record = await api.executeRemediation(incidentId, {
        approved,
        runbookId: selected.runbookId,
        actionType: selected.actionType,
        targetProvider: selected.targetProvider,
        targetResource,
        parameters: params,
      })
      setApproved(false)
      setHistory(prev => [record, ...prev])
    } catch (err) {
      setError(errorMessage(err, 'Could not execute remediation action.'))
    } finally {
      setBusy(false)
    }
  }

  return <section className="space-y-3 rounded-xl border border-op-border p-4 text-sm" aria-labelledby="guided-remediation-heading">
    <h4 ref={headingRef} id="guided-remediation-heading" tabIndex={-1} className="font-semibold focus:outline-none focus:ring-2 focus:ring-op-accent rounded">
      Guided remediation &amp; runbook rescue
    </h4>
    <p className="text-xs text-op-muted">
      Select a matched runbook, review expected impact and required role, and explicitly approve execution. All actions are recorded in the audit log.
    </p>
    {error && <p role="alert" className="text-xs font-semibold text-rose-500">{error}</p>}
    {!busy && runbooks.length === 0 && <p className="text-xs text-op-muted">No runbooks matched for this incident yet.</p>}
    {selected && (
      <div className="space-y-3 rounded-lg bg-op-raised p-3 text-xs">
        <label className="block font-medium">
          Runbook action
          <select
            aria-label="Runbook action"
            className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5 text-op-fg"
            value={selected.runbookId}
            disabled={busy}
            onChange={e => chooseRunbook(e.target.value)}
          >
            {runbooks.map(r => (
              <option key={r.runbookId} value={r.runbookId}>
                {r.title} ({r.targetProvider})
              </option>
            ))}
          </select>
        </label>

        <div className="space-y-1 text-op-muted">
          <p><strong className="text-op-fg">Expected impact:</strong> {selected.expectedImpact}</p>
          <p><strong className="text-op-fg">Required role:</strong> {selected.requiredRole} · {selected.integrationConfigured ? 'Target ready' : 'Configure integration first'}</p>
        </div>

        <ol className="list-decimal pl-4 space-y-0.5 text-op-muted">
          {selected.steps.map((step, idx) => <li key={`${idx}-${step}`}>{step}</li>)}
        </ol>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            Target resource
            <input
              type="text"
              value={targetResource}
              disabled={busy}
              onChange={e => setTargetResource(e.target.value)}
              className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5 text-op-fg"
            />
          </label>
          {Object.entries(params).map(([key, val]) => (
            <label key={key} className="block">
              {key}
              <input
                type="text"
                value={val}
                disabled={busy}
                onChange={e => setParams(prev => ({ ...prev, [key]: e.target.value }))}
                className="mt-1 w-full rounded border border-op-border bg-op-surface p-1.5 text-op-fg"
              />
            </label>
          ))}
        </div>

        <label className="flex items-center gap-2 pt-1">
          <input
            type="checkbox"
            checked={approved}
            disabled={busy}
            onChange={e => setApproved(e.target.checked)}
          />
          I approve executing {selected.actionType} on {targetResource || selected.targetResource}
        </label>

        <button
          type="button"
          disabled={!approved || busy}
          onClick={() => void execute()}
          className="rounded-lg bg-op-accent px-3 py-1.5 font-semibold text-op-accent-fg disabled:opacity-50"
        >
          {busy ? 'Executing…' : 'Execute approved rescue'}
        </button>
      </div>
    )}

    {history.length > 0 && (
      <div className="space-y-2 border-t border-op-border pt-2">
        <h5 className="text-xs font-semibold uppercase tracking-wider text-op-muted">Remediation audit log</h5>
        {history.map(item => (
          <div key={item.id} className="rounded border border-op-border/70 p-2 text-xs space-y-1">
            <div className="flex items-center justify-between font-semibold">
              <span>{item.actionType} · {item.targetResource}</span>
              <span className={item.status === 'SUCCEEDED' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{item.status}</span>
            </div>
            <p className="text-op-muted">{item.outcomeMessage}</p>
            {(item.beforeState || item.afterState) && (
              <p className="text-op-muted">State: {item.beforeState || '—'} → {item.afterState || '—'}</p>
            )}
            <p className="text-[11px] text-op-muted">
              Approved by {item.approvedByName || 'User'} · {new Date(item.executedAt).toLocaleString()}
            </p>
          </div>
        ))}
      </div>
    )}
  </section>
}

import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { GuidedRemediation } from './GuidedRemediation'
import { api } from '../services/api'

vi.mock('../services/api', () => ({
  api: {
    getRemediations: vi.fn(),
    executeRemediation: vi.fn(),
  },
}))

it('requires explicit approval before executing matched runbook and records audit log', async () => {
  vi.mocked(api.getRemediations).mockResolvedValue({
    runbooks: [
      {
        runbookId: 'RB-K8S-RESTART',
        title: 'Restart unhealthy Kubernetes pod',
        actionType: 'K8S_RESTART_POD',
        targetProvider: 'KUBERNETES',
        targetResource: 'checkout-pod-1',
        expectedImpact: 'Deletes the failing pod so ReplicaSet recreates it.',
        requiredRole: 'DEVOPS / ADMIN / OWNER',
        integrationConfigured: true,
        steps: ['Inspect termination logs', 'Delete pod'],
        defaultParameters: { namespace: 'default', podName: 'checkout-pod-1' },
      },
    ],
    history: [],
  })
  vi.mocked(api.executeRemediation).mockResolvedValue({
    id: 1,
    incidentId: 7,
    projectId: 1,
    runbookId: 'RB-K8S-RESTART',
    actionType: 'K8S_RESTART_POD',
    targetProvider: 'KUBERNETES',
    targetResource: 'checkout-pod-1',
    expectedImpact: 'Deletes pod',
    requiredRole: 'DEVOPS / ADMIN / OWNER',
    approved: true,
    approvedByName: 'Ops Owner',
    status: 'SUCCEEDED',
    beforeState: 'phase=CrashLoopBackOff',
    afterState: 'Terminating',
    outcomeMessage: 'Deleted pod checkout-pod-1.',
    executedAt: '2026-12-17T09:00:00',
  })

  render(<GuidedRemediation incidentId={7} />)
  await screen.findByText(/Restart unhealthy Kubernetes pod/)
  const button = screen.getByRole('button', { name: 'Execute approved rescue' })
  expect(button).toBeDisabled()

  fireEvent.click(screen.getByLabelText(/I approve executing K8S_RESTART_POD/))
  expect(button).not.toBeDisabled()
  fireEvent.click(button)

  await screen.findByText('SUCCEEDED')
  expect(api.executeRemediation).toHaveBeenCalledWith(7, {
    approved: true,
    runbookId: 'RB-K8S-RESTART',
    actionType: 'K8S_RESTART_POD',
    targetProvider: 'KUBERNETES',
    targetResource: 'checkout-pod-1',
    parameters: { namespace: 'default', podName: 'checkout-pod-1' },
  })
  expect(screen.getByText(/State: phase=CrashLoopBackOff → Terminating/)).toBeInTheDocument()
  expect(button).toBeDisabled()
})

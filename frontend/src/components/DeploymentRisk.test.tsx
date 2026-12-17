import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DeploymentRisk } from './DeploymentRisk'
import { api } from '../services/api'

vi.mock('../services/api', () => ({
  api: {
    getDeploymentRisk: vi.fn(),
  },
}))

describe('DeploymentRisk', () => {
  it('shows empty state when no linked pre-deploy checks exist', async () => {
    vi.mocked(api.getDeploymentRisk).mockResolvedValueOnce({
      score: 10,
      level: 'Low',
      strategy: 'Use a rolling release with health checks.',
      completed: 2,
      failed: 0,
      alerts: 0,
      severe: 0,
      resources: 1,
      unhealthy: 0,
      utilization: { cpu: 15, memory: 25, egress: 5 },
      calibration: [],
    })

    render(<DeploymentRisk project={1} environment="Production" />)

    expect(await screen.findByText('Observed pre-deploy check outcomes')).toBeInTheDocument()
    expect(screen.getByText('No linked pre-deploy checks with completed outcomes yet.')).toBeInTheDocument()
  })

  it('shows compact observed failure counts by risk level with low sample note', async () => {
    vi.mocked(api.getDeploymentRisk).mockResolvedValueOnce({
      score: 65,
      level: 'High',
      strategy: 'Delay rollout and review failures and active alerts.',
      completed: 3,
      failed: 1,
      alerts: 1,
      severe: 1,
      resources: 1,
      unhealthy: 0,
      utilization: { cpu: 20, memory: 40, egress: 10 },
      calibration: [
        { level: 'Low', completed: 2, failed: 0 },
        { level: 'High', completed: 1, failed: 1 },
      ],
      factors: [
        { factor: 'Active project alerts', points: 60, detail: '1 high/critical alert(s) open' },
      ],
      calibrationSummary: {
        totalLinked: 3,
        totalFailed: 1,
        observedFailureRatePct: 33.3,
        calibratedFailureRatePct: 66.7,
        calibrated: false,
        guidance: 'Sample size below 10 linked checks; heuristic points remain authoritative.',
      },
    })

    render(<DeploymentRisk project={1} environment="Production" service="payments-api" />)

    expect(await screen.findByText('Low: 0/2 failed')).toBeInTheDocument()
    expect(screen.getByText('High: 1/1 failed')).toBeInTheDocument()
    expect(screen.getByText('Active project alerts (+60)')).toBeInTheDocument()
    expect(screen.getByText(/Observed rate: 33\.3% · Tier smoothed: 66\.7%/)).toBeInTheDocument()
    expect(screen.getByText(/3 linked checks · Low sample size; score is a heuristic, not a failure probability\./)).toBeInTheDocument()
  })
})

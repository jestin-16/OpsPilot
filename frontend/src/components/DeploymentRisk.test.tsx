import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DeploymentRisk } from './DeploymentRisk'
import { api } from '../services/api'

vi.mock('../services/api', () => ({
  api: {
    getDeploymentRisk: vi.fn(),
    assessDeploymentRisk: vi.fn(),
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

  it('loads optional AI commentary, handles offline AI, and discards stale responses on project switch', async () => {
    vi.mocked(api.getDeploymentRisk).mockResolvedValue({
      score: 25,
      level: 'Low',
      strategy: 'Use a rolling release.',
      completed: 2,
      failed: 0,
      alerts: 0,
      severe: 0,
      resources: 1,
      unhealthy: 0,
      utilization: { cpu: 15, memory: 25, egress: 5 },
      calibration: [],
    })

    let resolveFirst!: (val: Awaited<ReturnType<typeof api.assessDeploymentRisk>>) => void
    vi.mocked(api.assessDeploymentRisk).mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))

    const { rerender } = render(<DeploymentRisk project={1} environment="Production" />)
    const btn = await screen.findByRole('button', { name: 'Get AI risk commentary (optional)' })
    fireEvent.click(btn)

    // Switch project before first AI response arrives -> stale response must be ignored
    rerender(<DeploymentRisk project={2} environment="Production" />)
    resolveFirst({
      projectName: 'Old Project',
      version: 'v1',
      environment: 'Production',
      riskScore: 80,
      riskLevel: 'HIGH',
      dominantCategory: 'STALE_PROJECT_SIGNAL',
      topSignals: ['Old signal'],
      recommendations: [],
      engineModel: 'ONNX-INT8',
    })

    await screen.findByRole('button', { name: 'Get AI risk commentary (optional)' })
    await waitFor(() => {
      expect(screen.queryByText(/STALE_PROJECT_SIGNAL/)).not.toBeInTheDocument()
    })

    vi.mocked(api.assessDeploymentRisk).mockResolvedValueOnce({
      projectName: 'Project 2',
      version: 'latest',
      environment: 'Production',
      riskScore: 0,
      riskLevel: 'UNKNOWN',
      dominantCategory: 'UNCLASSIFIED',
      topSignals: [],
      recommendations: ['AI service is currently offline; review deployments, alerts, and SLOs directly.'],
      engineModel: 'Offline',
      evidenceMeta: {
        source: 'server_observed',
        projectId: 2,
        observedLogsCount: 0,
        latestLogAt: null,
        gaps: ['No warning/error logs observed in the last 24h'],
        collectedAt: '2026-12-27T16:45:00Z',
      },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Get AI risk commentary (optional)' }))
    expect(await screen.findByText(/AI Offline \(no score generated\)/)).toBeInTheDocument()
    expect(screen.getByText(/Does not modify the deterministic score/)).toBeInTheDocument()
    expect(screen.getByText(/Gaps: No warning\/error logs observed in the last 24h/)).toBeInTheDocument()
  })
})

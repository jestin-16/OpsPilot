import { api } from '../services/api'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { OperationalInsights } from './OperationalInsights'
import type { Snapshot } from '../lib/operations'

vi.mock('../services/api', () => ({api: {
  getMetrics: vi.fn().mockResolvedValue(null),
  getProjectTimeline: vi.fn(),
  reliabilitySources: vi.fn(),
  reliabilityHistory: vi.fn(),
  saveReliabilityTarget: vi.fn(),
  getAlertCorrelation: vi.fn(),
  updateAlertCorrelationConfig: vi.fn(),
  getCapacityCost: vi.fn(),
  syncAwsCosts: vi.fn(),
  importBillingCosts: vi.fn(),
  getSlos: vi.fn().mockResolvedValue([]),
  createSlo: vi.fn(),
  deleteSlo: vi.fn(),
  getProjectAnomalies: vi.fn(),
}}))

const data: Snapshot = {
  logs: [], resources: [], alerts: [], incidents: [], deployments: [],
  events: [42,43].map(projectId => ({
    id: String(projectId), projectId, timestamp: new Date().toISOString(),
    resourceId: 'api', eventType: 'Restart', message: 'Workload ' + projectId,
  })),
}

it('opens the linked project, suppresses incomplete scoring and supports switching projects', () => {
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  expect(screen.getByText('Workload 42')).toBeInTheDocument()
  expect(screen.queryByText('Workload 43')).toBeNull()
  expect(screen.getByText(/Waiting for all data sources/)).toBeInTheDocument()
  expect(screen.queryByRole('button', {name: /Copilot/})).toBeNull()
  fireEvent.change(screen.getByLabelText('Project'), {target: {value: '43'}})
  expect(screen.queryByText('Workload 42')).toBeNull()
  expect(screen.getByText('Workload 43')).toBeInTheDocument()
})

it('keeps the timeline snapshot fixed when paging and opens the exact incident', async () => {
  const asOf = '2026-12-12T09:00:00'
  vi.mocked(api.getProjectTimeline).mockResolvedValueOnce({
    entries:[{kind:'Incident',ref:'52',at:asOf,text:'Earlier incident'}], asOf, more:true
  }).mockResolvedValueOnce({entries:[],asOf,more:false})
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Browse project history/))
  expect(await screen.findByRole('link',{name:/Earlier incident/})).toHaveAttribute('href','/incidents?incident=52&project=42')
  fireEvent.click(screen.getByText('Older'))
  await screen.findByText('Page 2')
  expect(api.getProjectTimeline).toHaveBeenLastCalledWith(42,expect.objectContaining({page:1,asOf}))
  expect(screen.getByText('Older')).toBeDisabled()
})

it('calculates burn from the saved target and distinguishes missing telemetry', async () => {
  vi.mocked(api.reliabilitySources).mockResolvedValue([{id:'abc',name:'API',environment:'prod',target:null}])
  vi.mocked(api.reliabilityHistory).mockResolvedValue({success:{'1h':98},observedHours:1,capacity:[]})
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Capacity and reliability/))
  const target = await screen.findByLabelText(/HTTP non-5xx target/)
  fireEvent.change(target,{target:{value:'99'}})
  fireEvent.click(screen.getByText('Save target'))
  await screen.findByText('Saved')
  expect(api.saveReliabilityTarget).toHaveBeenCalledWith(42,'abc',99)
  expect(await screen.findByText(/2.00× burn/)).toBeInTheDocument()
  expect(screen.getByText(/7d · Insufficient request data/)).toBeInTheDocument()
})

it('loads and updates alert correlation rules and recurrence stats', async () => {
  vi.mocked(api.getAlertCorrelation).mockResolvedValue({
    config: { windowMinutes: 15, blastRadiusWeight: 2, criticalServices: ['checkout'] },
    activeClusters: [{ incidentId: 9, title: 'Alert: POD_CRASHED on checkout', severity: 'CRITICAL', status: 'OPEN', environment: 'Production', blastRadius: 'PROJECT_WIDE', blastRadiusScore: 62, alertCount: 3 }],
    recurrenceStats: [{ environment: 'Production', target: 'checkout', eventType: 'POD_CRASHED', occurrenceCount: 7, incidentCount: 2 }],
  })
  vi.mocked(api.updateAlertCorrelationConfig).mockResolvedValue({ windowMinutes: 20, blastRadiusWeight: 4, criticalServices: ['checkout', 'auth'] })
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Alert correlation, blast radius & recurrence/))
  await screen.findByText(/PROJECT_WIDE · score 62/)
  expect(screen.getByText(/7 alerts · 2 incidents/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText(/Window \(minutes\)/), { target: { value: '20' } })
  fireEvent.change(screen.getByLabelText(/Critical services/), { target: { value: 'checkout, auth' } })
  fireEvent.click(screen.getByText('Save rules'))
  await screen.findByText('Saved')
  expect(api.updateAlertCorrelationConfig).toHaveBeenCalledWith(42, { windowMinutes: 20, blastRadiusWeight: 2, criticalServices: ['checkout', 'auth'] })
})

it('shows AWS billing spend and right-sizing recommendations', async () => {
  vi.mocked(api.getCapacityCost).mockResolvedValue({
    awsIntegrationConnected: true,
    awsIntegrationId: 9,
    billingDataAvailable: true,
    total30dUsd: 250,
    projectedMonthlyUsd: 250,
    observedBillingDays: 30,
    serviceBreakdown: [{ serviceName: 'AmazonEC2', totalUsd: 200, currency: 'USD', latestEnd: '2026-12-16' }],
    utilizationSignals: ['Current CPU: 11.5%'],
    recommendations: [{ severity: 'INFO', title: 'Right-size underutilized compute resources', detail: 'Low utilization.', estimatedMonthlySavingsUsd: 60 }],
  })
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Infrastructure cost & right-sizing/))
  await screen.findByText(/30d observed: \$250\.00/)
  expect(screen.getByText('AmazonEC2')).toBeInTheDocument()
  expect(screen.getByText(/~\$60\.00\/mo/)).toBeInTheDocument()
})

it('creates persistent availability/latency SLOs and renders breach attribution links', async () => {
  vi.mocked(api.reliabilitySources).mockResolvedValue([{ id: 'abc', name: 'checkout', environment: 'Production', target: 99.9 }])
  vi.mocked(api.reliabilityHistory).mockResolvedValue({ success: {}, observedHours: 0, capacity: [] })
  vi.mocked(api.getSlos).mockResolvedValue([{
    id: 11,
    projectId: 42,
    name: 'Checkout SLO',
    service: 'checkout',
    environment: 'Production',
    availabilityTarget: 99.9,
    latencyTargetMs: 400,
    errorRateMaxPct: 0.1,
    windowHours: 168,
    telemetryAvailable: true,
    currentAvailabilityPct: 98.5,
    currentErrorRatePct: 1.5,
    currentLatencyMs: 650,
    burnRate: 15,
    breaching: true,
    recentBreaches: [{
      id: 1,
      sloId: 11,
      breachType: 'AVAILABILITY',
      observedValue: 98.5,
      targetValue: 99.9,
      burnRate: 15,
      attributedDeploymentId: 88,
      attributedIncidentId: 14,
      attributionSummary: 'Attributed to recent change(s): Deployment #88 (v3.2.0 in Production).',
      detectedAt: '2026-12-17T09:00:00',
    }],
  }])
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Capacity and reliability/))
  await screen.findByText(/Checkout SLO · checkout/)
  expect(screen.getByText(/Attributed to recent change\(s\): Deployment #88/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Inspect deployment #88' })).toHaveAttribute('href', '/deployments/88')
  expect(screen.getByRole('link', { name: 'Inspect incident #14' })).toHaveAttribute('href', '/incidents?incident=14&project=42')
})

it('shows learned anomaly baselines, saturation ETA forecasts and active anomaly links', async () => {
  vi.mocked(api.getProjectAnomalies).mockResolvedValue({
    projectId: 42,
    telemetryAvailable: true,
    signals: [{
      project: 42,
      signal: 'memory',
      label: 'Memory',
      unit: '%',
      current: 84.0,
      baselineMean: 70.0,
      stddev: 1.5,
      threshold: 80.0,
      slopePerMin: 2.0,
      etaToSaturationMinutes: 5.5,
      baselineSamples: 48,
      recentSamples: 5,
      activeCondition: 'FORECAST',
      detail: 'Memory is 84.0% versus a 70.0% baseline.',
    }],
    activeSignals: [{
      incidentId: 19,
      incidentTitle: 'Prometheus anomaly · project #42',
      incidentStatus: 'OPEN',
      signal: 'memory',
      condition: 'forecast',
      detail: 'Memory rising toward 95%',
      updatedAt: '2026-12-17T09:10:00',
    }],
  })
  render(<MemoryRouter initialEntries={['/operations?project=42']}>
    <OperationalInsights data={data} incomplete />
  </MemoryRouter>)
  fireEvent.click(screen.getByText(/Predictive anomaly & saturation monitor/))
  expect(await screen.findByText(/FORECAST/)).toBeInTheDocument()
  expect(screen.getByText(/Baseline 70\.0% \(±1\.5\) · Threshold 80\.0%/)).toBeInTheDocument()
  expect(screen.getByText(/95% saturation ETA ~5\.5 min/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /#19 Prometheus anomaly/ })).toHaveAttribute('href', '/incidents?incident=19&project=42')
})

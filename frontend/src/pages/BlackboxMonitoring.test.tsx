import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeAll, expect, it, vi } from 'vitest'
import { BlackboxMonitoring } from './BlackboxMonitoring'
import { api } from '../services/api'

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({ currentProjectId: 42 }),
}))

vi.mock('../services/api', () => ({
  api: {
    getSlos: vi.fn(),
    createSlo: vi.fn(),
    evaluateProbeSlo: vi.fn(),
    probeUrl: vi.fn(),
  },
}))

it('saves persistent probe SLO and evaluates probe samples with breach attribution', async () => {
  vi.mocked(api.getSlos).mockResolvedValue([])
  vi.mocked(api.createSlo).mockResolvedValue({
    id: 19,
    projectId: 42,
    name: 'Blackbox amazon.in',
    service: 'amazon.in',
    environment: 'Production',
    probeUrl: 'https://amazon.in',
    availabilityTarget: 99.5,
    latencyTargetMs: 300,
    errorRateMaxPct: 0.5,
    windowHours: 168,
    telemetryAvailable: false,
    breaching: false,
    recentBreaches: [],
  })
  vi.mocked(api.probeUrl).mockResolvedValue({
    success: 0,
    probeSuccess: 1,
    httpStatus: 503,
    statusLabel: 'ERROR',
    duration: 0.65,
    dnsSeconds: 0.05,
    connectSeconds: 0.05,
    tlsSeconds: 0.1,
    processSeconds: 0.4,
    transferSeconds: 0.05,
    sslExpiry: 0,
    httpVersion: 'HTTP/2',
    redirects: 0,
    contentLength: 0,
    isSSL: true,
    ipProtocol: 'IPv4',
    tlsCipher: null,
    tlsVersion: null,
    certIssuer: null,
    certSubject: null,
    certSANs: null,
    certSHA256: null,
    resolvedIps: ['1.2.3.4'],
    ipv6Supported: false,
  } as never)
  vi.mocked(api.evaluateProbeSlo).mockResolvedValue({
    id: 19,
    projectId: 42,
    name: 'Blackbox amazon.in',
    service: 'amazon.in',
    environment: 'Production',
    probeUrl: 'https://amazon.in',
    availabilityTarget: 99.5,
    latencyTargetMs: 300,
    errorRateMaxPct: 0.5,
    windowHours: 168,
    telemetryAvailable: true,
    breaching: true,
    recentBreaches: [{
      id: 1,
      sloId: 19,
      breachType: 'AVAILABILITY',
      observedValue: 0,
      targetValue: 99.5,
      burnRate: 200,
      attributionSummary: 'Attributed to recent change(s): Deployment #7.',
      detectedAt: '2026-12-17T09:30:00',
    }],
  })

  render(
    <MemoryRouter>
      <BlackboxMonitoring />
    </MemoryRouter>
  )

  fireEvent.change(screen.getByLabelText(/Success target/), { target: { value: '99.5' } })
  fireEvent.change(screen.getByLabelText(/Latency limit/), { target: { value: '300' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save probe SLO' }))

  await screen.findByText('Saved')
  expect(api.createSlo).toHaveBeenCalledWith(42, {
    name: 'Blackbox amazon.in',
    service: 'amazon.in',
    environment: 'Production',
    probeUrl: 'https://amazon.in',
    availabilityTarget: 99.5,
    latencyTargetMs: 300,
  })

  fireEvent.click(screen.getByRole('button', { name: /Start Probing/ }))
  await screen.findByText(/1 probes/)
  fireEvent.click(screen.getByRole('button', { name: /Stop Probing/ }))

  fireEvent.click(screen.getByRole('button', { name: /Evaluate & attribute/ }))
  await screen.findByText('Breach attributed')
  expect(screen.getByText(/Attributed to recent change\(s\): Deployment #7/)).toBeInTheDocument()
})

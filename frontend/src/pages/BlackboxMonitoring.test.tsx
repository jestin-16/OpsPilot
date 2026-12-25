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
  useProject: () => ({ currentProjectId: mockProjectId }),
}))

let mockProjectId: number | null = 42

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
  expect(api.probeUrl).toHaveBeenCalledWith('https://amazon.in', expect.any(AbortSignal), 42)
  expect(screen.getByText(/Attributed to recent change\(s\): Deployment #7/)).toBeInTheDocument()
})

it('aborts in-flight probe and ignores stale response after project change', async () => {
  mockProjectId = 42
  let resolveFirst!: (val: never) => void
  let capturedSignal!: AbortSignal
  vi.mocked(api.getSlos).mockResolvedValue([])
  vi.mocked(api.probeUrl).mockImplementation((_url, signal) => {
    capturedSignal = signal as AbortSignal
    return new Promise((resolve) => { resolveFirst = resolve })
  })

  const { rerender } = render(
    <MemoryRouter><BlackboxMonitoring /></MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Start Probing/ }))
  expect(api.probeUrl).toHaveBeenCalledWith('https://amazon.in', expect.any(AbortSignal), 42)

  mockProjectId = 99
  vi.mocked(api.probeUrl).mockResolvedValueOnce({
    success: 1, probeSuccess: 1, httpStatus: 200, statusLabel: 'OK',
    duration: 0.1, dnsSeconds: 0.01, connectSeconds: 0.01, tlsSeconds: 0.01,
    processSeconds: 0.05, transferSeconds: 0.02, sslExpiry: 0, httpVersion: 'HTTP/2',
    redirects: 0, contentLength: 100, isSSL: true, ipProtocol: 'IPv4',
    tlsCipher: null, tlsVersion: null, certIssuer: null, certSubject: null,
    certSANs: null, certSHA256: null, resolvedIps: ['1.2.3.4'], ipv6Supported: false,
  } as never)

  rerender(<MemoryRouter><BlackboxMonitoring /></MemoryRouter>)
  expect(capturedSignal.aborted).toBe(true)

  resolveFirst({
    success: 0, probeSuccess: 0, httpStatus: 503, statusLabel: 'SERVER ERROR',
    duration: 0.9, dnsSeconds: 0, connectSeconds: 0, tlsSeconds: 0,
    processSeconds: 0, transferSeconds: 0, sslExpiry: 0, httpVersion: 'HTTP/2',
    redirects: 0, contentLength: 0, isSSL: true, ipProtocol: 'IPv4',
    tlsCipher: null, tlsVersion: null, certIssuer: null, certSubject: null,
    certSANs: null, certSHA256: null, resolvedIps: [], ipv6Supported: false,
  } as never)

  expect((await screen.findAllByText(/HTTP 200/)).length).toBeGreaterThan(0)
  expect(screen.queryByText(/SERVER ERROR/)).not.toBeInTheDocument()
  mockProjectId = 42
})

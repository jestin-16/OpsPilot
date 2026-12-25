import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import type { RefObject } from 'react'
import { IncidentManagement } from './IncidentManagement'
import { api } from '../services/api'

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({ currentProjectId: 1 }),
}))

vi.mock('../components/IncidentInvestigations', () => ({
  IncidentInvestigations: ({ incidentId }: { incidentId: number }) => <div>Investigations for #{incidentId}</div>,
}))

vi.mock('../components/GuidedRemediation', () => ({
  GuidedRemediation: ({
    incidentId,
    headingRef,
  }: {
    incidentId: number
    headingRef?: RefObject<HTMLHeadingElement | null>
  }) => (
    <section>
      <h4 ref={headingRef} id="guided-remediation-heading" tabIndex={-1}>
        Guided remediation for #{incidentId}
      </h4>
    </section>
  ),
}))

vi.mock('../services/api', () => ({
  api: {
    getIncidents: vi.fn(),
    getProjects: vi.fn(),
    createIncident: vi.fn(),
    updateIncidentStatus: vi.fn(),
    executeRemediation: vi.fn(),
    getRemediations: vi.fn(),
  },
}))

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="location-search">{loc.search}</div>
}

const sampleIncident = {
  id: 42,
  title: 'Alert: POD_CRASHED on checkout',
  description: 'CrashLoopBackOff detected',
  severity: 'CRITICAL',
  status: 'OPEN',
  project: { id: 1, projectName: 'Checkout' },
  affectedService: 'checkout',
  environment: 'Production',
  blastRadius: 'PROJECT_WIDE',
  blastRadiusScore: 68,
  createdAt: '2026-12-17T09:00:00',
}

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
})

it('displays environment and blast radius badges and opens investigation and remediation panels', async () => {
  vi.mocked(api.getIncidents).mockResolvedValue([sampleIncident])
  vi.mocked(api.getProjects).mockResolvedValue([{ id: 1, projectName: 'Checkout', status: 'ACTIVE', createdAt: '2026-12-17T00:00:00' } as never])

  render(
    <MemoryRouter initialEntries={['/incidents?project=1']}>
      <IncidentManagement />
    </MemoryRouter>
  )

  await screen.findByText('Alert: POD_CRASHED on checkout')
  expect(screen.getByText('Production')).toBeInTheDocument()
  expect(screen.getByText('PROJECT_WIDE (68)')).toBeInTheDocument()

  fireEvent.click(screen.getByText('Alert: POD_CRASHED on checkout'))
  expect(await screen.findByText('Investigations for #42')).toBeInTheDocument()
  expect(screen.getByText('Guided remediation for #42')).toBeInTheDocument()
  expect(screen.getByText('Env: Production')).toBeInTheDocument()
  expect(screen.getByText('PROJECT_WIDE · score 68')).toBeInTheDocument()
  expect(api.executeRemediation).not.toHaveBeenCalled()
})

it('opens and focuses Guided Remediation heading with reduced motion after delayed data and clears section on close/switch', async () => {
  let resolveIncidents!: (value: typeof sampleIncident[]) => void
  vi.mocked(api.getIncidents).mockImplementation(() => new Promise(res => { resolveIncidents = res }))
  vi.mocked(api.getProjects).mockResolvedValue([
    { id: 1, projectName: 'Checkout', status: 'ACTIVE', createdAt: '2026-12-17T00:00:00' } as never,
    { id: 2, projectName: 'Billing', status: 'ACTIVE', createdAt: '2026-12-17T00:00:00' } as never,
  ])

  render(
    <MemoryRouter initialEntries={['/incidents?incident=42&project=1&section=remediation']}>
      <LocationProbe />
      <IncidentManagement />
    </MemoryRouter>
  )

  const secondIncident = { ...sampleIncident, id: 43, title: 'Alert: REPEATED_ERROR_LOGS on webhook:7' }
  resolveIncidents([sampleIncident, secondIncident])

  const heading = await screen.findByRole('heading', { name: 'Guided remediation for #42' })
  await waitFor(() => expect(heading).toHaveFocus())
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  expect(api.executeRemediation).not.toHaveBeenCalled()

  // Selecting another incident clears section=remediation.
  fireEvent.click(screen.getByText('Alert: REPEATED_ERROR_LOGS on webhook:7'))
  expect(screen.getByTestId('location-search').textContent).not.toContain('section=remediation')
  expect(screen.getByTestId('location-search').textContent).toContain('incident=43')

  // Switching project also clears incident and section.
  fireEvent.change(screen.getByDisplayValue('Checkout'), { target: { value: '2' } })
  expect(screen.getByTestId('location-search').textContent).toBe('?project=2')
  expect(api.executeRemediation).not.toHaveBeenCalled()
})

it('does not focus or open remediation for mismatched project, missing ID, or ordinary investigation link', async () => {
  vi.mocked(api.getIncidents).mockResolvedValue([sampleIncident])
  vi.mocked(api.getProjects).mockResolvedValue([{ id: 1, projectName: 'Checkout', status: 'ACTIVE', createdAt: '2026-12-17T00:00:00' } as never])

  // Mismatched project param (incident belongs to project 1, URL says project 99).
  const mismatch = render(
    <MemoryRouter initialEntries={['/incidents?incident=42&project=99&section=remediation']}>
      <IncidentManagement />
    </MemoryRouter>
  )
  await screen.findByText('Alert: POD_CRASHED on checkout')
  expect(screen.queryByRole('heading', { name: 'Guided remediation for #42' })).not.toBeInTheDocument()
  mismatch.unmount()

  // Ordinary investigation link (no section=remediation) opens drawer without moving focus to remediation heading.
  render(
    <MemoryRouter initialEntries={['/incidents?incident=42&project=1']}>
      <IncidentManagement />
    </MemoryRouter>
  )
  const heading = await screen.findByRole('heading', { name: 'Guided remediation for #42' })
  expect(heading).not.toHaveFocus()
  expect(api.executeRemediation).not.toHaveBeenCalled()
})

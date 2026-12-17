import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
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
  GuidedRemediation: ({ incidentId }: { incidentId: number }) => <div>Guided remediation for #{incidentId}</div>,
}))

vi.mock('../services/api', () => ({
  api: {
    getIncidents: vi.fn(),
    getProjects: vi.fn(),
    createIncident: vi.fn(),
    updateIncidentStatus: vi.fn(),
  },
}))

it('displays environment and blast radius badges and opens investigation and remediation panels', async () => {
  vi.mocked(api.getIncidents).mockResolvedValue([
    {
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
    },
  ])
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
})

import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { IncidentInvestigations } from './IncidentInvestigations'
import { api } from '../services/api'
import { openAiCopilot } from '../lib/copilotEvents'

vi.mock('../services/api', () => ({ api: { getInvestigations: vi.fn(), investigate: vi.fn(), verifyRecovery: vi.fn() } }))
vi.mock('../lib/copilotEvents', () => ({ openAiCopilot: vi.fn() }))

it('keeps earlier findings and shares only the selected report on request', async () => {
  vi.mocked(api.getInvestigations).mockResolvedValue([{recordedAt:'2026-12-01T12:00:00',finding:'Prior finding',evidence:[]}])
  vi.mocked(api.investigate).mockResolvedValue({recordedAt:'2026-12-01T12:05:00',finding:'New finding',evidence:['OOMKilled']})
  render(<IncidentInvestigations incidentId={7} />)
  await screen.findByText('Prior finding')
  fireEvent.click(screen.getByText('Investigate and save'))
  await screen.findByText('New finding')
  expect(api.investigate).toHaveBeenCalledWith(7)
  expect(screen.getByText('Prior finding')).toBeInTheDocument()
  expect(openAiCopilot).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByText('Review this report with Copilot')[0])
  expect(openAiCopilot).toHaveBeenCalledWith(expect.stringContaining('OOMKilled'))
  expect(openAiCopilot).not.toHaveBeenCalledWith(expect.stringContaining('Prior finding'))
})

it('keeps history visible after a failed save', async () => {
  vi.mocked(api.getInvestigations).mockResolvedValue([{recordedAt:'2026-12-01T12:00:00',finding:'Stored report',evidence:[]}])
  vi.mocked(api.investigate).mockRejectedValue(new Error('offline'))
  render(<IncidentInvestigations incidentId={8} />)
  await screen.findByText('Stored report')
  fireEvent.click(screen.getByText('Investigate and save'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm')
  expect(screen.getByText('Stored report')).toBeInTheDocument()
})

it('requires explicit approval for each verification', async () => {
  vi.mocked(api.getInvestigations).mockResolvedValue([])
  vi.mocked(api.verifyRecovery).mockResolvedValue({recordedAt:'2026-12-01T12:00:00',finding:'No recent errors',evidence:[]})
  render(<IncidentInvestigations incidentId={9} />)
  await screen.findByText('No saved investigations.')
  fireEvent.click(screen.getByText('Verify recovery'))
  const run = screen.getByText('Run recovery check')
  expect(run).toBeDisabled()
  fireEvent.click(screen.getByLabelText(/I approve/))
  fireEvent.click(run)
  await screen.findByText('No recent errors')
  expect(api.verifyRecovery).toHaveBeenCalledWith(9,true)
  expect(run).toBeDisabled()
})

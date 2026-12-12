import { api } from '../services/api'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { OperationalInsights } from './OperationalInsights'
import type { Snapshot } from '../lib/operations'

vi.mock('../services/api', () => ({api: {getMetrics: vi.fn().mockResolvedValue(null),getProjectTimeline:vi.fn(),reliabilitySources:vi.fn(),reliabilityHistory:vi.fn(),saveReliabilityTarget:vi.fn()}}))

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

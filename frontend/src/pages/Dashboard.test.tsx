import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProjectProvider } from '../context/ProjectProvider';
import { api } from '../services/api';
import { Dashboard as DashboardPage } from './Dashboard';

function Dashboard() {
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <ProjectProvider><DashboardPage /></ProjectProvider>
    </QueryClientProvider>
  );
}

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: 1, name: 'Ada Ops', email: 'ada@opspilot.dev', roles: ['DEVELOPER'] } }),
}));

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-layout">{children}</div>
  ),
}));

vi.mock('../services/api', () => ({
  api: {
    getProjects: vi.fn(),
    getAllDeployments: vi.fn(),
    getPipelineRuns: vi.fn(),
    getLogs: vi.fn(),
    getIntegrationHealth: vi.fn(),
    getResources: vi.fn(),
    getEvents: vi.fn(),
    getAlerts: vi.fn(),
    getIncidents: vi.fn(),
    getKubernetesOverview: vi.fn(),
  },
}));

describe('Dashboard Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(api.getProjects).mockResolvedValue([
      { id: 1, projectName: 'Billing API', environment: 'production' },
      { id: 2, projectName: 'Search Worker', environment: 'staging' },
    ] as never);
    vi.mocked(api.getAllDeployments).mockResolvedValue([
      {
        id: 101,
        projectId: 1,
        projectName: 'Billing API',
        deployedById: 1,
        deployedByName: 'Ada Ops',
        version: 'v3.2.0',
        environment: 'production',
        service: 'billing-core',
        status: 'SUCCESS',
        deployedAt: '2026-12-17T08:00:00Z',
        source: 'MANUAL',
        url: 'https://billing.example.com',
        actor: 'Ada Ops',
      },
      {
        id: 102,
        projectId: 2,
        projectName: 'Search Worker',
        deployedById: 1,
        deployedByName: 'Ada Ops',
        version: 'v1.4.0',
        environment: 'staging',
        service: 'search-idx',
        status: 'FAILED',
        deployedAt: '2026-12-17T07:00:00Z',
        source: 'GITHUB',
        url: null,
        actor: 'Ada Ops',
      },
    ]);
    vi.mocked(api.getPipelineRuns).mockResolvedValue([
      { runId: 1, project: { id: 1, projectName: 'Billing API' }, status: 'success' },
      { runId: 2, project: { id: 2, projectName: 'Search Worker' }, status: 'failure' },
    ] as never);
    vi.mocked(api.getLogs).mockResolvedValue([
      {
        logId: 501,
        sourceService: 'billing-core',
        logLevel: 'ERROR',
        message: 'Database pool exhausted',
        timestamp: '2026-12-17T08:10:00Z',
        providerSource: 'DOCKER',
        project: { id: 1, projectName: 'Billing API' },
      },
    ]);
    vi.mocked(api.getIntegrationHealth).mockResolvedValue({
      overallStatus: 'OPERATIONAL',
      integrations: [
        {
          provider: 'DOCKER',
          status: 'CONNECTED',
          message: 'Healthy daemon',
          enabled: true,
          checkedAt: '2026-12-17T08:00:00Z',
        },
      ],
    });
    vi.mocked(api.getResources).mockResolvedValue([
      {
        id: 11,
        projectId: 1,
        provider: 'DOCKER',
        providerResourceId: 'c1',
        resourceType: 'container',
        name: 'billing-container',
        status: 'RUNNING',
        createdAt: '2026-12-17T01:00:00Z',
        updatedAt: '2026-12-17T08:00:00Z',
      },
      {
        id: 12,
        projectId: 2,
        provider: 'KUBERNETES',
        providerResourceId: 'p1',
        resourceType: 'pod',
        name: 'search-pod',
        status: 'CRITICAL',
        createdAt: '2026-12-17T01:00:00Z',
        updatedAt: '2026-12-17T08:00:00Z',
      },
    ]);
    vi.mocked(api.getEvents).mockResolvedValue([]);
    vi.mocked(api.getAlerts).mockResolvedValue([]);
    vi.mocked(api.getIncidents).mockResolvedValue([
      {
        id: 77,
        title: 'High checkout latency',
        severity: 'CRITICAL',
        status: 'OPEN',
        project: { id: 1, projectName: 'Billing API' },
        affectedService: 'billing-core',
        environment: 'production',
        blastRadius: 'SERVICE',
        blastRadiusScore: 68,
        alertCount: 3,
        createdAt: '2026-12-17T08:05:00Z',
      },
    ]);
    vi.mocked(api.getKubernetesOverview).mockResolvedValue({
      status: 'Healthy',
      nodeCount: 2,
      podCount: 4,
      runningPods: 3,
      failedPods: 1,
    });
  });

  it('renders KPI summary, release deep links, correlated incidents, and filters cleanly', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Dashboard overview')).toBeInTheDocument();
    });

    // Release version links to deployment insights page
    const releaseLink = screen.getByRole('link', { name: 'v3.2.0' });
    expect(releaseLink).toHaveAttribute('href', '/deployments/101');

    // Incident links to incidents view and displays Phase 2 blast radius / alert count
    const incidentLink = screen.getByRole('link', { name: 'High checkout latency' });
    expect(incidentLink).toHaveAttribute('href', '/incidents?incident=77&project=1');
    expect(screen.getByText(/Service · \(3 alerts\)|Service \(3 alerts\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Max blast score 68/i)).toBeInTheDocument();

    // Filter by search query narrows deployments & resources
    const searchInput = screen.getByRole('searchbox', { name: 'Search dashboard' });
    await user.type(searchInput, 'Search Worker');

    expect(screen.queryByRole('link', { name: 'v3.2.0' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'v1.4.0' })).toBeInTheDocument();

    // Reset restores both releases
    await user.click(screen.getByRole('button', { name: /reset filters/i }));
    expect(screen.getByRole('link', { name: 'v3.2.0' })).toBeInTheDocument();
  });

  it('keeps platform failures visible when the current project has no matching resources', async () => {
    localStorage.setItem('opspilot_current_project', '2');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Critical Issues Detected')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'v3.2.0' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'v1.4.0' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /reset filters/i }));
    expect(screen.getByRole('link', { name: 'v3.2.0' })).toBeInTheDocument();
  });

  it('reports unavailable telemetry while still rendering successful results', async () => {
    vi.mocked(api.getLogs).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(api.getResources).mockRejectedValueOnce(new Error('offline'));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('logs');
    expect(screen.getByText('Resource data unavailable')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'v3.2.0' })).toBeInTheDocument();
    expect(screen.queryByText('All Systems Operational')).not.toBeInTheDocument();
  });

  it('shows error banner when critical operational APIs fail', async () => {
    vi.mocked(api.getProjects).mockRejectedValueOnce(new Error('network error'));
    vi.mocked(api.getAllDeployments).mockRejectedValueOnce(new Error('network error'));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Could not retrieve critical operational data/i
      );
    });
  });
});

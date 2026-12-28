import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LiveOperations } from './LiveOperations';
import { api } from '../services/api';
import { ProjectContext, type ProjectContextValue } from '../context/ProjectContext';

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-layout">{children}</div>
  ),
}));

vi.mock('../components/OperationalInsights', () => ({
  OperationalInsights: ({ incomplete }: { incomplete: boolean }) => (
    <div data-testid="operational-insights">incomplete:{String(incomplete)}</div>
  ),
}));

vi.mock('../services/api', () => ({
  api: {
    getResources: vi.fn(),
    getLogs: vi.fn(),
    getEvents: vi.fn(),
    getAlerts: vi.fn(),
    getIncidents: vi.fn(),
    getAllDeployments: vi.fn(),
    getNotifications: vi.fn(),
    getNotificationFeed: vi.fn(),
  },
}));

describe('LiveOperations Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getResources).mockResolvedValue([
      {
        id: 1,
        projectId: 5,
        provider: 'DOCKER',
        providerResourceId: 'r1',
        resourceType: 'container',
        name: 'api-1',
        status: 'HEALTHY',
        createdAt: '2026-12-17T08:00:00Z',
        updatedAt: '2026-12-17T08:00:00Z',
      },
      {
        id: 2,
        projectId: 5,
        provider: 'DOCKER',
        providerResourceId: 'r2',
        resourceType: 'container',
        name: 'api-2',
        status: 'WARNING',
        createdAt: '2026-12-17T08:00:00Z',
        updatedAt: '2026-12-17T08:00:00Z',
      },
    ]);
    vi.mocked(api.getLogs).mockResolvedValue([
      {
        logId: 90,
        sourceService: 'payments',
        logLevel: 'ERROR',
        message: 'Timeout reaching upstream gateway',
        timestamp: '2026-12-17T08:15:00Z',
      },
    ]);
    vi.mocked(api.getEvents).mockResolvedValue([]);
    vi.mocked(api.getAlerts).mockResolvedValue([]);
    vi.mocked(api.getIncidents).mockResolvedValue([
      {
        id: 12,
        title: 'Gateway timeout spike',
        severity: 'HIGH',
        status: 'OPEN',
        environment: 'production',
        blastRadius: 'ENVIRONMENT',
        blastRadiusScore: 72,
        createdAt: '2026-12-17T08:15:00Z',
      },
    ]);
    vi.mocked(api.getAllDeployments).mockResolvedValue([
      {
        id: 44,
        projectId: 5,
        projectName: 'Checkout',
        deployedById: 1,
        deployedByName: 'Ada',
        version: '1.9.2',
        environment: 'production',
        status: 'SUCCESS',
        deployedAt: '2026-12-17T08:10:00Z',
        source: 'MANUAL',
        url: null,
        actor: 'Ada',
      },
    ]);
    vi.mocked(api.getNotificationFeed).mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('renders LIVE stream, fetches newest 10 notifications only, supports project scoping, and toggles pause', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const projectValue: ProjectContextValue = {
      projects: [],
      projectsLoading: false,
      projectsError: false,
      currentProject: null,
      currentProjectId: null,
      selectProject: vi.fn(),
      refreshProjects: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProjectContext.Provider value={projectValue}>
            <LiveOperations />
          </ProjectContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('LIVE')).toBeInTheDocument();
    });
    expect(api.getNotifications).not.toHaveBeenCalled();
    expect(api.getNotificationFeed).toHaveBeenCalledWith(
      { projectId: null, limit: 10 },
      expect.any(AbortSignal),
    );

    expect(screen.getByText('Timeout reaching upstream gateway')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Checkout - v1\.9\.2/i })).toHaveAttribute(
      'href',
      '/deployments/44',
    );
    expect(screen.getByRole('link', { name: /Gateway timeout spike/i })).toHaveAttribute(
      'href',
      '/incidents?incident=12',
    );

    rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProjectContext.Provider value={{ ...projectValue, currentProjectId: 5 }}>
            <LiveOperations />
          </ProjectContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(api.getNotificationFeed).toHaveBeenCalledWith(
        { projectId: 5, limit: 10 },
        expect.any(AbortSignal),
      );
    });

    const toggle = screen.getByRole('button', { name: /pause stream/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(screen.getByText('PAUSED')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resume live stream/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

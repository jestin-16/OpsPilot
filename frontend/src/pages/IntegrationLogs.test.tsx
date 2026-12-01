import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IntegrationLogs } from './IntegrationLogs';

const useProjectLogsMock = vi.fn();

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({
    currentProject: { id: 10, name: 'OpsPilot Core', projectName: 'OpsPilot Core', environment: 'prod' },
    currentProjectId: 10,
    projects: [],
    projectsLoading: false,
    projectsError: null,
    selectProject: vi.fn(),
    refreshProjects: vi.fn(),
  }),
}));

vi.mock('../hooks/useProjectIntegrations', () => ({
  useProjectIntegrations: () => ({
    isLoading: false,
    isError: false,
    data: [
      {
        id: 21,
        projectId: 10,
        provider: 'GITLAB',
        name: 'Core GitLab',
        category: 'SOURCE_CONTROL',
        status: 'CONNECTED',
        config: { projectPath: 'acme/core' },
        credentialKeys: ['token'],
      },
      {
        id: 22,
        projectId: 10,
        provider: 'BITBUCKET',
        name: 'Payments Repo',
        category: 'SOURCE_CONTROL',
        status: 'CONNECTED',
        config: { workspace: 'acme', repoSlug: 'payments' },
        credentialKeys: ['apiToken'],
      },
      {
        id: 23,
        projectId: 10,
        provider: 'APP_LOGS',
        name: 'Billing Service',
        category: 'APPLICATION_LOGS',
        status: 'CONNECTED',
        config: {},
        credentialKeys: [],
        ingestToken: 'op_live_abc123',
      },
    ],
  }),
}));

vi.mock('../hooks/useProjectLogs', () => ({
  useProjectLogs: (opts: unknown) => useProjectLogsMock(opts),
}));

const renderAt = (integrationId: number) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/projects/10/logs/${integrationId}`]}>
        <Routes>
          <Route path="/projects/:id/logs/:integrationId" element={<IntegrationLogs />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('IntegrationLogs', () => {
  beforeEach(() => {
    useProjectLogsMock.mockReset();
  });

  it('renders GitLab Activity Timeline with null history window and commit metadata', () => {
    useProjectLogsMock.mockReturnValue({
      entries: [
        {
          id: 'evt-1',
          projectId: 10,
          integrationId: 21,
          sourceType: 'GITLAB',
          level: 'INFO',
          message: 'feat: add retry backoff',
          timestamp: '2026-12-01T10:00:00Z',
          metadata: { author: 'alice', commit: 'a1b2c3d4e5f6', ref: 'main' },
        },
      ],
      status: 'connected',
      error: null,
      paused: false,
      setPaused: vi.fn(),
      pendingCount: 0,
      droppedCount: 0,
      clear: vi.fn(),
      retry: vi.fn(),
    });

    renderAt(21);

    expect(screen.getByRole('heading', { name: 'Core GitLab' })).toBeInTheDocument();
    expect(screen.getByText('GitLab Activity Timeline')).toBeInTheDocument();
    expect(screen.getByText('feat: add retry backoff')).toBeInTheDocument();
    expect(screen.getByText('by alice')).toBeInTheDocument();
    expect(screen.getByText('#a1b2c3d')).toBeInTheDocument();
    expect(screen.getByText('branch: main')).toBeInTheDocument();
    expect(useProjectLogsMock).toHaveBeenCalledWith(
      expect.objectContaining({ historyWindowMs: null, historySize: 200 }),
    );
  });

  it('renders Bitbucket git empty state without hardcoded GitHub wording', () => {
    useProjectLogsMock.mockReturnValue({
      entries: [],
      status: 'connected',
      error: null,
      paused: false,
      setPaused: vi.fn(),
      pendingCount: 0,
      droppedCount: 0,
      clear: vi.fn(),
      retry: vi.fn(),
    });

    renderAt(22);

    expect(screen.getByText(/No git commit events recorded yet for Bitbucket/i)).toBeInTheDocument();
  });

  it('shows the project-scoped ingest URL in AppLogsPanel', () => {
    useProjectLogsMock.mockReturnValue({
      entries: [],
      status: 'connected',
      error: null,
      paused: false,
      setPaused: vi.fn(),
      pendingCount: 0,
      droppedCount: 0,
      clear: vi.fn(),
      retry: vi.fn(),
    });

    renderAt(23);

    expect(screen.getByText(/\/ingest\/10$/)).toBeInTheDocument();
  });
});

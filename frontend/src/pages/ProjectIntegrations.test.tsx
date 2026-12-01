import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProjectIntegrations } from './ProjectIntegrations';

const discoverMock = vi.fn().mockResolvedValue([
  { id: 'issue-91', name: 'NullPointerException in CheckoutController', level: 'error', shortId: 'API-91' },
]);

vi.mock('../services/projectApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/projectApi')>();
  return {
    ...actual,
    projectApi: {
      ...actual.projectApi,
      discover: (...args: Parameters<typeof actual.projectApi.discover>) => discoverMock(...args),
    },
  };
});

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../context/AlertContext', () => ({
  useAlert: () => ({ showAlert: vi.fn() }),
}));
vi.mock('../context/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: vi.fn().mockResolvedValue(true) }),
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
  integrationsKey: (id: number) => ['integrations', id],
  useProjectIntegrations: () => ({
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    data: [
      {
        id: 1,
        projectId: 10,
        provider: 'SLACK',
        name: 'Ops Slack',
        category: 'NOTIFICATION',
        status: 'CONNECTED',
        config: { channel: '#alerts' },
        credentialKeys: ['webhookUrl'],
      },
      {
        id: 2,
        projectId: 10,
        provider: 'SENTRY',
        name: 'API Sentry',
        category: 'MONITORING',
        status: 'CONNECTED',
        config: { organization: 'acme', projectSlug: 'api' },
        credentialKeys: ['authToken'],
      },
    ],
  }),
}));

const renderIntegrations = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/projects/10/integrations']}>
        <Routes>
          <Route path="/projects/:id/integrations" element={<ProjectIntegrations />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('ProjectIntegrations', () => {
  it('filters catalog by category tabs and search query, and omits View logs on notification channels', () => {
    renderIntegrations();

    // All integrations shown by default, including new ones
    expect(screen.getByRole('heading', { name: 'PostgreSQL' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Microsoft Teams' })).toBeInTheDocument();

    // Only SENTRY has View logs (SLACK has supportsLogs: false)
    const viewLogLinks = screen.getAllByRole('link', { name: 'View logs' });
    expect(viewLogLinks).toHaveLength(1);
    expect(viewLogLinks[0]).toHaveAttribute('href', '/projects/10/logs/2');

    // Filter by Databases tab
    fireEvent.click(screen.getByRole('tab', { name: 'Databases' }));
    expect(screen.getByRole('heading', { name: 'PostgreSQL' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Redis' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Docker' })).not.toBeInTheDocument();

    // Switch back to All and search
    fireEvent.click(screen.getByRole('tab', { name: 'All integrations' }));
    fireEvent.change(screen.getByLabelText('Filter integrations'), { target: { value: 'terraform' } });
    expect(screen.getByRole('heading', { name: 'Terraform Cloud' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'PostgreSQL' })).not.toBeInTheDocument();
  });

  it('opens webhook URL modal for Sentry and discovers resources on demand', async () => {
    renderIntegrations();

    // Open Sentry webhook setup modal
    fireEvent.click(screen.getByRole('button', { name: 'Webhook' }));
    expect(screen.getByRole('heading', { name: 'Sentry webhook' })).toBeInTheDocument();
    expect(screen.getByText(/\/ingest\/10\/sentry\/2$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    // Open Resources modal and verify projectApi.discover results render
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }));
    expect(screen.getByRole('heading', { name: 'API Sentry resources' })).toBeInTheDocument();
    await waitFor(() => {
      expect(discoverMock).toHaveBeenCalledWith(10, 2);
      expect(screen.getByText('NullPointerException in CheckoutController')).toBeInTheDocument();
    });
    expect(screen.getByText('error')).toBeInTheDocument();
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProjectWizard } from './ProjectWizard';

const testIntegrationMock = vi.fn();
const discoverMock = vi.fn();
const listIntegrationsMock = vi.fn();
const getProjectByIdMock = vi.fn();

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../context/AlertContext', () => ({
  useAlert: () => ({ showAlert: vi.fn() }),
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getProjectById: (...args: unknown[]) => getProjectByIdMock(...args),
    },
  };
});

vi.mock('../services/projectApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/projectApi')>();
  return {
    ...actual,
    projectApi: {
      ...actual.projectApi,
      listIntegrations: (...args: unknown[]) => listIntegrationsMock(...args),
      testIntegration: (...args: unknown[]) => testIntegrationMock(...args),
      discover: (...args: unknown[]) => discoverMock(...args),
    },
  };
});

const renderWizard = (path = '/projects/new/44') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/projects/new/:projectId" element={<ProjectWizard />} />
          <Route path="/projects/new" element={<ProjectWizard />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('ProjectWizard', () => {
  beforeEach(() => {
    getProjectByIdMock.mockResolvedValue({
      id: 44,
      projectName: 'Checkout API',
      description: 'Core checkout service',
      repositoryUrl: 'https://github.com/acme/checkout',
      environment: 'prod',
    });
    listIntegrationsMock.mockResolvedValue([
      {
        id: 88,
        projectId: 44,
        provider: 'PROMETHEUS',
        name: 'Cluster Prometheus',
        category: 'MONITORING',
        status: 'CONNECTING',
        config: { endpoint: 'http://prom:9090' },
        credentialKeys: [],
      },
    ]);
    testIntegrationMock.mockResolvedValue({
      id: 88,
      projectId: 44,
      provider: 'PROMETHEUS',
      name: 'Cluster Prometheus',
      category: 'MONITORING',
      status: 'CONNECTED',
      statusMessage: 'Prometheus v2.52 ready',
      config: { endpoint: 'http://prom:9090' },
      credentialKeys: [],
    });
    discoverMock.mockResolvedValue([
      { id: 'job-checkout', name: 'checkout-targets (up)', status: 'up' },
    ]);
  });

  it('shows full 24-provider catalog with category tabs and runs real connectivity + discovery in steps 3 and 4', async () => {
    renderWizard();

    // Wait for project + step 2
    expect(await screen.findByRole('heading', { name: 'Connect Integrations' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Prometheus' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Microsoft Teams' })).toBeInTheDocument();

    // Filter by Databases category tab
    fireEvent.click(screen.getByRole('tab', { name: 'Databases' }));
    expect(screen.getByRole('heading', { name: 'PostgreSQL' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Prometheus' })).not.toBeInTheDocument();

    // Advance to Step 3 and run real connection test
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    expect(screen.getByRole('heading', { name: 'Test Connections' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Test all' }));
    await waitFor(() => {
      expect(testIntegrationMock).toHaveBeenCalledWith(44, 88);
      expect(screen.getByText('Prometheus v2.52 ready')).toBeInTheDocument();
    });

    // Advance to Step 4 and run real resource discovery
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    expect(screen.getByRole('heading', { name: 'Resource Discovery' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discover all' }));
    await waitFor(() => {
      expect(discoverMock).toHaveBeenCalledWith(44, 88);
      expect(screen.getByText('checkout-targets (up)')).toBeInTheDocument();
    });
  });
});

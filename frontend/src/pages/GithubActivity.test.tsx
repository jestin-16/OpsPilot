import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GithubActivity } from './GithubActivity';
import { api } from '../services/api';
import { ProjectContext, type ProjectContextValue } from '../context/ProjectContext';
import { ensureNotificationSyncUser, resetNotificationSyncState } from '../lib/notificationEvents';
import { notificationKeys } from '../hooks/useNotifications';

const mockSelectProject = vi.fn();

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="sidebar-layout">{children}</div>,
}));

const renderGithub = (currentProjectId: number | null = null, queryClient?: QueryClient) => {
  const client = queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const value: ProjectContextValue = {
    projects: [{ id: 1, projectName: 'OpsPilot', status: 'Active', createdAt: '2026-12-01T00:00:00Z' } as never],
    projectsLoading: false,
    projectsError: false,
    currentProject: currentProjectId === 1 ? ({ id: 1, projectName: 'OpsPilot', status: 'Active', createdAt: '2026-12-01T00:00:00Z' } as never) : null,
    currentProjectId,
    selectProject: mockSelectProject,
    refreshProjects: vi.fn().mockResolvedValue(undefined),
  };
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProjectContext.Provider value={value}>
            <GithubActivity />
          </ProjectContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
};

vi.mock('../services/api', () => ({
  api: {
    getCommits: vi.fn(),
    getPullRequests: vi.fn(),
    getProjects: vi.fn(),
    getPipelineRuns: vi.fn(),
    getAllDeployments: vi.fn(),
    getNotifications: vi.fn(),
    getNotificationSummary: vi.fn(),
    syncAllGitHub: vi.fn(),
    analyzePipelineRun: vi.fn(),
    markNotificationRead: vi.fn(),
  },
}));

describe('GithubActivity Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetNotificationSyncState();
    ensureNotificationSyncUser(null);
    vi.mocked(api.getProjects).mockResolvedValue([
      { id: 1, projectName: 'OpsPilot', status: 'Active', createdAt: '2026-12-01T00:00:00Z' } as never,
    ]);
    vi.mocked(api.getCommits).mockResolvedValue([
      {
        commitLogId: 11,
        commitSha: 'abcdef1234567',
        branchName: 'main',
        author: 'jestin',
        message: 'fix: tighten auth token check',
        timestamp: '2026-12-09T08:00:00Z',
        projectId: 1,
        projectName: 'OpsPilot',
      },
    ]);
    vi.mocked(api.getPullRequests).mockResolvedValue([
      {
        id: 21,
        projectId: 1,
        projectName: 'OpsPilot',
        prNumber: 45,
        title: 'Add GitHub Actions AI error mapping',
        state: 'OPEN',
        author: 'jestin',
        sourceBranch: 'feature/ai-ci',
        targetBranch: 'main',
        headSha: 'abcdef1234567',
        checksStatus: 'FAILED',
        updatedAt: '2026-12-09T08:10:00Z',
        createdAt: '2026-12-09T07:00:00Z',
      },
    ]);
    vi.mocked(api.getPipelineRuns).mockResolvedValue([
      {
        runId: 99,
        project: { id: 1, projectName: 'OpsPilot' },
        eventType: 'workflow_run',
        workflowName: 'CI Build & Test',
        branch: 'feature/ai-ci',
        commitSha: 'abcdef1234567',
        commitMessage: 'fix: tighten auth token check',
        author: 'jestin',
        status: 'FAILED',
        exitCode: 1,
        durationMs: 4200,
        buildLogs: '--- Log File: build/1_Run Tests.txt ---\n##[error]Tests failed: expected 200 but was 401',
        aiErrorCategory: 'TEST_FAILURE',
        aiRootCause: 'Automated test execution failed in Run Tests after commit abcdef1.',
        aiRemediation: '1. Run the failing test suite locally.\n2. Fix the auth expectation.',
        createdAt: '2026-12-09T08:05:00Z',
      },
    ]);
    vi.mocked(api.getAllDeployments).mockResolvedValue([]);
    vi.mocked(api.getNotificationSummary).mockResolvedValue({
      totalCount: 1,
      unreadCount: 1,
      unreadAiCount: 1,
      latestUnreadAiAlert: {
        notificationId: 501,
        type: 'PIPELINE_AI_DIAGNOSIS',
        title: 'AI Error Analysis · CI Build & Test (TEST_FAILURE)',
        message: '[TEST_FAILURE] CI Build & Test failed on feature/ai-ci',
        aiExplanation: 'Automated test execution failed in Run Tests after commit abcdef1.',
        aiRemediation: '1. Run the failing test suite locally.',
        pipelineRunId: 99,
        read: false,
        createdAt: '2026-12-09T08:06:00Z',
      },
      toolCounts: { cicd: 1, kubernetes: 0, docker: 0, blackbox: 0, logs: 0, deployments: 0, metrics: 0 },
    });
  });

  it('renders GitHub Actions logs, AI error diagnosis, commits, and pull request tabs', async () => {
    renderGithub();

    expect(await screen.findByRole('link', { name: /1 AI Alert/i })).toHaveAttribute('href', '/notifications');
    expect(api.getNotifications).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Automated test execution failed in Run Tests/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Run the failing test suite locally/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Tests failed: expected 200 but was 401/i)).toBeInTheDocument();

    // Switch to Commit Logs tab
    fireEvent.click(screen.getByRole('button', { name: /Commit Logs/i }));
    expect(screen.getByText('fix: tighten auth token check')).toBeInTheDocument();

    // Switch to Pull Request Logs tab
    fireEvent.click(screen.getByRole('button', { name: /Pull Request Logs/i }));
    expect(screen.getByText('Add GitHub Actions AI error mapping')).toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.tagName === 'TD' && /feature\/ai-ci.*main/.test(node.textContent || ''))).toBeInTheDocument();
  });

  it('triggers unified GitHub activity sync when clicking Sync GitHub Activity', async () => {
    vi.mocked(api.syncAllGitHub).mockResolvedValue({
      synced_count: 3,
      synced_commits: 3,
      synced_pulls: 2,
      synced_runs: 4,
      analyzed_failures: 1,
    });

    renderGithub();

    const syncBtn = await screen.findByRole('button', { name: /Sync GitHub Activity/i });
    await screen.findByRole('link', { name: /1 AI Alert/i });

    fireEvent.click(syncBtn);

    await waitFor(() => {
      expect(api.syncAllGitHub).toHaveBeenCalledWith('ALL');
      expect(screen.getByText(/Synced 3 commits, 2 pull requests, 4 workflow runs/i)).toBeInTheDocument();
    });
  });

  it('opens the Filter bar and filters commits and pull requests by branch', async () => {
    vi.mocked(api.getCommits).mockResolvedValue([
      {
        commitLogId: 11,
        commitSha: 'abcdef1234567',
        branchName: 'main',
        author: 'jestin',
        message: 'fix: main branch patch',
        timestamp: '2026-12-09T08:00:00Z',
        projectId: 1,
        projectName: 'OpsPilot',
      },
      {
        commitLogId: 12,
        commitSha: '1122334455667',
        branchName: 'feature/ai-ci',
        author: 'alex',
        message: 'feat: feature branch commit',
        timestamp: '2026-12-09T08:30:00Z',
        projectId: 1,
        projectName: 'OpsPilot',
      },
    ]);

    renderGithub();

    await screen.findByRole('button', { name: /^Filter$/i });
    await screen.findByText('fix: main branch patch').catch(() => undefined);

    fireEvent.click(screen.getByRole('button', { name: /Commit Logs/i }));
    expect(await screen.findByText('fix: main branch patch')).toBeInTheDocument();
    expect(screen.getByText('feat: feature branch commit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Filter$/i }));
    fireEvent.change(screen.getByLabelText(/Filter by branch/i), { target: { value: 'main' } });

    expect(screen.getByText('fix: main branch patch')).toBeInTheDocument();
    expect(screen.queryByText('feat: feature branch commit')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    expect(screen.getByText('feat: feature branch commit')).toBeInTheDocument();
  });

  it('uses summary.unreadAiCount scoped to active project, updates ProjectContext on dropdown change, and syncs via React Query', async () => {
    const { client } = renderGithub(1);

    await waitFor(() => {
      expect(api.getNotificationSummary).toHaveBeenCalledWith(1, expect.any(AbortSignal));
      expect(screen.getByRole('link', { name: /1 AI Alert/i })).toBeInTheDocument();
    });
    expect(api.getNotifications).not.toHaveBeenCalled();

    // Wait for initial GithubActivity Promise.all data load to settle cleanly before switching state.
    await screen.findByRole('button', { name: /Commit Logs/i });

    act(() => {
      client.setQueryData(notificationKeys.summary(null, 1), {
        totalCount: 1,
        unreadCount: 0,
        unreadAiCount: 0,
        latestUnreadAiAlert: null,
        toolCounts: { cicd: 1, kubernetes: 0, docker: 0, blackbox: 0, logs: 0, deployments: 0, metrics: 0 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /1 AI Alert/i })).not.toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '-1' } });
    expect(mockSelectProject).toHaveBeenCalledWith(null);
    await waitFor(() => {
      expect(api.getNotificationSummary).toHaveBeenCalledWith(null, expect.any(AbortSignal));
    });
  });
});

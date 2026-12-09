import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GithubActivity } from './GithubActivity';
import { api } from '../services/api';

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="sidebar-layout">{children}</div>,
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({ currentProjectId: null, currentProject: null, selectProject: vi.fn() }),
}));

vi.mock('../services/api', () => ({
  api: {
    getCommits: vi.fn(),
    getPullRequests: vi.fn(),
    getProjects: vi.fn(),
    getPipelineRuns: vi.fn(),
    getAllDeployments: vi.fn(),
    getNotifications: vi.fn(),
    syncAllGitHub: vi.fn(),
    analyzePipelineRun: vi.fn(),
    markNotificationRead: vi.fn(),
  },
}));

describe('GithubActivity Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    vi.mocked(api.getNotifications).mockResolvedValue([
      {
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
    ]);
  });

  it('renders GitHub Actions logs, AI error diagnosis, commits, and pull request tabs', async () => {
    render(
      <MemoryRouter>
        <GithubActivity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/GitHub Activity & CI Intelligence/i)).toBeInTheDocument();
    });

    // Header links out to centralized Notification Center + Actions log inspector shows AI diagnosis
    expect(screen.getByRole('link', { name: /1 AI Alert/i })).toHaveAttribute('href', '/notifications');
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

    render(
      <MemoryRouter>
        <GithubActivity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sync GitHub Activity/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Sync GitHub Activity/i }));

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

    render(
      <MemoryRouter>
        <GithubActivity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Filter$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Commit Logs/i }));
    expect(screen.getByText('fix: main branch patch')).toBeInTheDocument();
    expect(screen.getByText('feat: feature branch commit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Filter$/i }));
    fireEvent.change(screen.getByLabelText(/Filter by branch/i), { target: { value: 'main' } });

    expect(screen.getByText('fix: main branch patch')).toBeInTheDocument();
    expect(screen.queryByText('feat: feature branch commit')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    expect(screen.getByText('feat: feature branch commit')).toBeInTheDocument();
  });
});

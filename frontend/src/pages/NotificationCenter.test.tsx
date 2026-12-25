import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotificationCenter } from './NotificationCenter';
import { api } from '../services/api';

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="sidebar-layout">{children}</div>,
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({ currentProjectId: null, currentProject: null, selectProject: vi.fn() }),
}));

vi.mock('../services/api', () => ({
  api: {
    getNotifications: vi.fn(),
    markNotificationRead: vi.fn(),
    markAllNotificationsRead: vi.fn(),
    analyzeNotification: vi.fn(),
  },
}));

describe('NotificationCenter Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getNotifications).mockResolvedValue([
      {
        notificationId: 10,
        projectId: 42,
        incidentId: 9,
        title: 'CI Build Failed · Backend Tests',
        message: '[TEST_FAILURE] CI failed in Run Tests',
        type: 'PIPELINE_AI_DIAGNOSIS',
        sourceType: 'GITHUB_ACTIONS',
        pipelineRunId: 55,
        aiExplanation: 'Automated test suite failed in AuthControllerTest.',
        aiRemediation: '1. Run `./mvnw test` locally.',
        read: false,
        createdAt: '2026-12-09T09:30:00Z',
      },
      {
        notificationId: 11,
        title: 'Kubernetes Pod CrashLoopBackOff',
        message: 'Pod billing-api restarted 5 times',
        type: 'SYSTEM_ALERT',
        sourceType: 'KUBERNETES',
        read: false,
        createdAt: '2026-12-09T09:35:00Z',
      },
    ]);
  });

  it('filters alerts by tool tab and shows AI Root Cause & Rescue in split pane', async () => {
    render(
      <MemoryRouter>
        <NotificationCenter />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/How the error occurred/i)).toBeInTheDocument();
    });

    // Default first selected alert shows AI root cause & rescue
    expect(screen.getByText(/Automated test suite failed in AuthControllerTest/i)).toBeInTheDocument();
    expect(screen.getByText(/AI Rescue Plan/i)).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /View project timeline/ })).toHaveAttribute('href', '/operations?project=42');

    expect(screen.getByRole('link', { name: /Investigate incident #9/ })).toHaveAttribute('href', '/incidents?incident=9&project=42');

    // Filter to Kubernetes tab
    fireEvent.click(screen.getByRole('tab', { name: /Kubernetes/i }));
    expect(screen.queryByText('CI Build Failed · Backend Tests')).not.toBeInTheDocument();
    expect(screen.getAllByText('Kubernetes Pod CrashLoopBackOff').length).toBeGreaterThan(0);
  });

  it('runs on-demand AI analysis on an unmapped alert', async () => {
    vi.mocked(api.analyzeNotification).mockResolvedValue({
      notificationId: 11,
      title: 'Kubernetes Pod CrashLoopBackOff',
      message: 'Pod billing-api restarted 5 times',
      type: 'SYSTEM_ALERT',
      sourceType: 'KUBERNETES',
      aiExplanation: 'Container startup threw BeanCreationException.',
      aiRemediation: '1. Inspect logs with `kubectl logs billing-api --previous`.',
      read: false,
      createdAt: '2026-12-09T09:35:00Z',
    });

    render(
      <MemoryRouter>
        <NotificationCenter />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Kubernetes/i })).toBeInTheDocument();
      expect(screen.getAllByText('Kubernetes Pod CrashLoopBackOff').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('tab', { name: /Kubernetes/i }));
    fireEvent.click(screen.getByRole('button', { name: /Analyze & Generate AI Rescue/i }));

    await waitFor(() => {
      expect(api.analyzeNotification).toHaveBeenCalledWith(11);
      expect(screen.getByText(/BeanCreationException/i)).toBeInTheDocument();
    });
  });
  it.each([
    { type: 'METRIC_ANOMALY', sourceType: undefined },
    { type: 'SYSTEM_ALERT', sourceType: 'PROMETHEUS' },
  ])('opens $type in Metrics with project and incident context', async ({ type, sourceType }) => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 12, incidentId: 18, projectId: 5, message: 'CPU high',
      type, sourceType, createdAt: '2026-12-10T12:00:00Z', read: false,
    }]);
    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('tab', {name: /Metrics/}));
    expect(await screen.findByRole('link',{name:/Inspect metric context/})).toHaveAttribute('href','/operations?project=5');
    expect(screen.getByRole('link',{name:/Investigate incident/})).toHaveAttribute('href','/incidents?incident=18&project=5');
  });
  it('groups only matching project incidents and lets users inspect every notification', async () => {
    vi.mocked(api.getNotifications).mockResolvedValue([1,2,3].map(id => ({
      notificationId: id, incidentId: 15, projectId: id === 3 ? 99 : 42, message: 'Alert ' + id,
      type: 'SYSTEM_ALERT', createdAt: '2026-12-10T12:00:00Z', read: false,
    })));
    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const picker = await screen.findByRole('combobox',{name:/2 linked notifications/});
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.change(picker, {target:{value:'2'}});
    expect(screen.getByRole('heading',{name:'Alert 2'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Grouped by incident'}));
    expect(screen.queryByRole('combobox',{name:/linked notifications/})).toBeNull();
  });

  it('routes a DOCKER notification with contradictory CI/Kubernetes text to Docker tab and destination', async () => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 20,
      projectId: 42,
      incidentId: 9,
      title: 'CONTAINER EXITED · web',
      message: 'GitHub pipeline restarted a pod',
      type: 'SYSTEM_ALERT',
      sourceType: 'DOCKER',
      createdAt: '2026-12-10T12:00:00Z',
      read: false,
    }]);

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const dockerTab = await screen.findByRole('tab', { name: /Docker/i });
    expect(dockerTab).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /CI\/CD & Git/i })).toHaveTextContent('0');
    expect(screen.getByRole('tab', { name: /Kubernetes/i })).toHaveTextContent('0');

    fireEvent.click(dockerTab);
    expect(screen.getByRole('heading', { name: 'CONTAINER EXITED · web' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Docker Containers/i })).toHaveAttribute('href', '/docker');
    expect(screen.getByRole('link', { name: /Investigate incident #9/i })).toHaveAttribute('href', '/incidents?incident=9&project=42');
    expect(screen.getByRole('link', { name: /View project timeline/i })).toHaveAttribute('href', '/operations?project=42');
  });

  it.each([
    {
      sourceType: 'GITHUB_ACTIONS',
      type: 'SYSTEM_ALERT',
      message: 'Container exited 137 on pod worker with blackbox probe failure',
      pipelineRunId: 55,
      projectId: 42,
      tab: /CI\/CD & Git/i,
      linkName: /Inspect Workflow Logs/i,
      href: '/github?tab=actions&runId=55',
    },
    {
      sourceType: 'GITLAB_CI',
      type: 'SYSTEM_ALERT',
      message: 'Container exited 137 on pod worker',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /CI\/CD & Git/i,
      linkName: /Open Pipelines/i,
      href: '/pipelines',
    },
    {
      sourceType: 'JENKINS',
      type: 'SYSTEM_ALERT',
      message: 'Deployment rollout failed in docker',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /CI\/CD & Git/i,
      linkName: /Open Pipelines/i,
      href: '/pipelines',
    },
    {
      sourceType: 'PULL_REQUEST',
      type: 'PULL_REQUEST',
      message: 'Docker pod crash fix PR opened',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /CI\/CD & Git/i,
      linkName: /Open GitHub Activity/i,
      href: '/github',
    },
    {
      sourceType: 'KUBERNETES',
      type: 'SYSTEM_ALERT',
      message: 'GitHub pipeline restarted container with blackbox error',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Kubernetes/i,
      linkName: /Open Kubernetes Workloads/i,
      href: '/kubernetes',
    },
    {
      sourceType: 'DOCKER',
      type: 'METRIC_ANOMALY',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Docker/i,
      linkName: /Open Docker Containers/i,
      href: '/docker',
    },
    {
      sourceType: 'BLACKBOX',
      type: 'SYSTEM_ALERT',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Probes/i,
      linkName: /Open Blackbox Probes/i,
      href: '/blackbox',
    },
    {
      sourceType: 'SYSTEM_LOGS',
      type: 'SYSTEM_ALERT',
      message: 'Incident: GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Logs & Alerts/i,
      linkName: /Open System Logs/i,
      href: '/logs',
    },
    {
      sourceType: 'INCIDENT',
      type: 'INCIDENT_OPENED',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Logs & Alerts/i,
      linkName: /Open Incident Management/i,
      href: '/incidents',
    },
    {
      sourceType: 'PROMETHEUS',
      type: 'SYSTEM_ALERT',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 5,
      tab: /Metrics/i,
      linkName: /Inspect metric context/i,
      href: '/operations?project=5',
    },
    {
      sourceType: 'SLO',
      type: 'SLO_BREACH',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 5,
      tab: /Metrics/i,
      linkName: /Inspect metric context/i,
      href: '/operations?project=5',
    },
    {
      sourceType: 'DEPLOYMENT',
      type: 'SYSTEM_ALERT',
      message: 'GitHub pipeline restarted a pod',
      pipelineRunId: undefined,
      projectId: 42,
      tab: /Deployments/i,
      linkName: /Open Deployments/i,
      href: '/deployments',
    },
  ])('routes recognized sourceType $sourceType by source, ignoring contradictory text', async ({
    sourceType, type, message, pipelineRunId, projectId, tab, linkName, href,
  }) => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 30,
      projectId,
      incidentId: 9,
      pipelineRunId,
      title: 'Alert for ' + sourceType,
      message,
      type,
      sourceType,
      createdAt: '2026-12-10T12:00:00Z',
      read: false,
    }]);

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const targetTab = await screen.findByRole('tab', { name: tab });
    expect(targetTab).toHaveTextContent('1');
    fireEvent.click(targetTab);
    expect(screen.getByRole('link', { name: linkName })).toHaveAttribute('href', href);
    expect(screen.getByRole('link', { name: /Investigate incident #9/i })).toHaveAttribute(
      'href',
      `/incidents?incident=9&project=${projectId}`,
    );
  });

  it.each([
    {
      label: 'missing sourceType',
      sourceType: undefined,
      message: 'Container exited 137',
      pipelineRunId: undefined,
      tab: /Docker/i,
      linkName: /Open Docker Containers/i,
      href: '/docker',
    },
    {
      label: 'unknown sourceType',
      sourceType: 'LEGACY_CUSTOM',
      message: 'GitHub pipeline failed',
      pipelineRunId: 77,
      tab: /CI\/CD & Git/i,
      linkName: /Inspect Workflow Logs/i,
      href: '/github?tab=actions&runId=77',
    },
  ])('preserves legacy inference when $label', async ({
    sourceType, message, pipelineRunId, tab, linkName, href,
  }) => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 40,
      pipelineRunId,
      message,
      type: 'SYSTEM_ALERT',
      sourceType,
      createdAt: '2026-12-10T12:00:00Z',
      read: false,
    }]);

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const targetTab = await screen.findByRole('tab', { name: tab });
    expect(targetTab).toHaveTextContent('1');
    fireEvent.click(targetTab);
    expect(screen.getByRole('link', { name: linkName })).toHaveAttribute('href', href);
  });

  it.each([
    {
      sourceType: 'GITLAB_CI',
      message: 'GitHub workflow failed inside mirror',
      pipelineRunId: 142,
      linkName: /Inspect Pipeline Run/i,
      href: '/pipelines/142',
    },
    {
      sourceType: 'GITLAB',
      message: 'Pipeline failed on main',
      pipelineRunId: undefined,
      linkName: /Open Pipelines/i,
      href: '/pipelines',
    },
    {
      sourceType: 'GITHUB_ACTIONS',
      message: 'GitLab mirror note in log',
      pipelineRunId: 77,
      linkName: /Inspect Workflow Logs/i,
      href: '/github?tab=actions&runId=77',
    },
    {
      sourceType: 'JENKINS',
      message: 'Jenkins build #12 failed',
      pipelineRunId: 301,
      linkName: /Inspect Pipeline Run/i,
      href: '/pipelines/301',
    },
  ])('routes $sourceType on CI/CD tab to the provider-appropriate internal run view', async ({
    sourceType, message, pipelineRunId, linkName, href,
  }) => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 91,
      projectId: 10,
      pipelineRunId,
      title: 'Pipeline Failure · ' + sourceType,
      message,
      type: 'PIPELINE_AI_DIAGNOSIS',
      sourceType,
      createdAt: '2026-12-10T12:00:00Z',
      read: false,
    }]);

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const tab = await screen.findByRole('tab', { name: /CI\/CD & Git/i });
    expect(tab).toHaveTextContent('1');
    fireEvent.click(tab);
    expect(screen.getByRole('link', { name: linkName })).toHaveAttribute('href', href);
  });

  it.each([
    {
      sourceType: 'BLACKBOX',
      projectId: 42,
      incidentId: 14,
      tab: /Probes/i,
      linkName: /Open Blackbox Probes/i,
      href: '/blackbox',
    },
    {
      sourceType: 'PROMETHEUS',
      projectId: 42,
      incidentId: undefined,
      tab: /Metrics/i,
      linkName: /Inspect metric context/i,
      href: '/operations?project=42',
    },
  ])('routes SLO_BREACH with sourceType=$sourceType to its matching view', async ({
    sourceType, projectId, incidentId, tab, linkName, href,
  }) => {
    vi.mocked(api.getNotifications).mockResolvedValue([{
      notificationId: 120,
      projectId,
      incidentId,
      title: 'SLO Breach · Checkout Availability (AVAILABILITY)',
      message: 'observed 98.500 % vs target 99.900 %',
      type: 'SLO_BREACH',
      sourceType,
      createdAt: '2026-12-24T06:00:00Z',
      read: false,
    }]);

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    const targetTab = await screen.findByRole('tab', { name: tab });
    expect(targetTab).toHaveTextContent('1');
    fireEvent.click(targetTab);
    expect(screen.getByRole('link', { name: linkName })).toHaveAttribute('href', href);
    if (incidentId != null) {
      expect(screen.getByRole('link', { name: /Investigate incident #14/i }))
        .toHaveAttribute('href', '/incidents?incident=14&project=42');
      expect(screen.getByRole('link', { name: /Open Guided Remediation/i }))
        .toHaveAttribute('href', '/incidents?incident=14&project=42&section=remediation');
      expect(screen.getByRole('button', { name: /Fix with AI Copilot/i })).toBeInTheDocument();
    } else {
      expect(screen.queryByRole('link', { name: /Investigate incident/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Open Guided Remediation/i })).not.toBeInTheDocument();
    }
  });

  it('ignores a stale poll response that started before AI Rescue refresh finished', async () => {
    const baseItem = {
      notificationId: 77,
      projectId: 10,
      title: 'Alert · webhook:7',
      message: 'Repeated errors',
      type: 'SYSTEM_ALERT',
      sourceType: 'SYSTEM_LOGS',
      createdAt: '2026-12-24T06:00:00Z',
      read: false,
    };
    let resolveStalePoll!: (rows: typeof baseItem[]) => void;
    vi.mocked(api.getNotifications)
      .mockResolvedValueOnce([baseItem])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveStalePoll = resolve; }));
    vi.mocked(api.analyzeNotification).mockResolvedValueOnce({
      ...baseItem,
      aiExplanation: 'Fresh AI root cause',
      aiRemediation: 'Fresh AI rescue plan',
    });

    render(<MemoryRouter><NotificationCenter /></MemoryRouter>);
    await screen.findByText('Alert · webhook:7');

    // Kick off a slow refresh poll before running AI Rescue.
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /Generate AI Rescue/i })[0]);
    await screen.findByText('Fresh AI root cause');

    // Late stale poll resolves without AI fields and must not clobber the newer AI Rescue output.
    resolveStalePoll([baseItem]);
    await waitFor(() => expect(screen.getByText('Fresh AI root cause')).toBeInTheDocument());
    expect(screen.getByText('Fresh AI rescue plan')).toBeInTheDocument();
    expect(api.getNotifications).toHaveBeenCalledTimes(2);
  });
});

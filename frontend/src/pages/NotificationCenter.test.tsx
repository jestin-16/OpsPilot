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
});

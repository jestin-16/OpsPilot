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
});

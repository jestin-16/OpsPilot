import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LiveOperations } from './LiveOperations';
import { api } from '../services/api';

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
    vi.mocked(api.getNotifications).mockResolvedValue([]);
  });

  it('renders LIVE stream, clickable deployment/incident links, and pause toggle', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LiveOperations />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('LIVE')).toBeInTheDocument();
    });

    expect(screen.getByText('Timeout reaching upstream gateway')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Checkout - v1\.9\.2/i })).toHaveAttribute(
      'href',
      '/deployments/44'
    );
    expect(screen.getByRole('link', { name: /Gateway timeout spike/i })).toHaveAttribute(
      'href',
      '/incidents?incident=12'
    );

    const toggle = screen.getByRole('button', { name: /pause stream/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(screen.getByText('PAUSED')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resume live stream/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });
});

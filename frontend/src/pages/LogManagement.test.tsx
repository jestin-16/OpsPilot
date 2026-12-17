import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LogManagement } from './LogManagement';
import { api } from '../services/api';
import * as copilotEvents from '../lib/copilotEvents';

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-layout">{children}</div>
  ),
}));

vi.mock('../services/api', () => ({
  api: {
    getLogs: vi.fn(),
    getProjects: vi.fn(),
    classifyLogsBatch: vi.fn(),
  },
}));

describe('LogManagement Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const nowIso = new Date().toISOString();
    vi.mocked(api.getProjects).mockResolvedValue([
      { id: 1, projectName: 'Billing API', environment: 'production' },
    ] as never);
    vi.mocked(api.getLogs).mockResolvedValue([
      {
        logId: 401,
        sourceService: 'billing-worker',
        logLevel: 'ERROR',
        message: 'cgroup out of memory: Killed process 412 (java)',
        timestamp: nowIso,
        project: { id: 1, projectName: 'Billing API' },
      },
      {
        logId: 402,
        sourceService: 'billing-api',
        logLevel: 'INFO',
        message: 'Health probe succeeded',
        timestamp: nowIso,
        project: { id: 1, projectName: 'Billing API' },
      },
    ]);
  });

  it('classifies visible severe logs with AI batch API and dispatches Copilot triage', async () => {
    const user = userEvent.setup();
    const copilotSpy = vi.spyOn(copilotEvents, 'openAiCopilot');
    vi.mocked(api.classifyLogsBatch).mockResolvedValueOnce({
      engineMode: 'ONNX-INT8',
      inferenceTimeMs: 1,
      results: [
        { category: 'KUBERNETES_OOM_KILLED', severity: 'HIGH', confidence: 0.99 },
      ],
    });

    render(
      <MemoryRouter>
        <LogManagement />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/cgroup out of memory/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /classify errors/i }));

    await waitFor(() => {
      expect(api.classifyLogsBatch).toHaveBeenCalledWith([
        'cgroup out of memory: Killed process 412 (java)',
      ]);
      expect(screen.getByText('KUBERNETES_OOM_KILLED')).toBeInTheDocument();
    });

    // Click log row to inspect details & trigger AI diagnosis
    await user.click(screen.getByText(/cgroup out of memory/i));
    await user.click(screen.getByRole('button', { name: /diagnose with sovereign ai/i }));
    expect(copilotSpy).toHaveBeenCalledWith(
      expect.stringContaining('cgroup out of memory: Killed process 412 (java)')
    );
    copilotSpy.mockRestore();
  });
});

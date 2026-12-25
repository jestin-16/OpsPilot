import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AdminDashboard } from './AdminDashboard';
import { api } from '../services/api';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Admin Ops', email: 'admin@opspilot.dev', roles: ['ADMIN'] } }),
}));

vi.mock('../components/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-layout">{children}</div>
  ),
}));

vi.mock('../services/api', () => ({
  api: {
    getAdminOverview: vi.fn(),
    getAuditLogs: vi.fn(),
    getAiHealth: vi.fn(),
    getAiModelInfo: vi.fn(),
    getAiMetrics: vi.fn(),
    checkAiDrift: vi.fn(),
  },
}));

describe('AdminDashboard Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAdminOverview).mockResolvedValue({
      userCount: 12,
      activeUserCount: 9,
      projectCount: 5,
      integrationCount: 14,
      auditEventCount: 33,
    });
    vi.mocked(api.getAuditLogs).mockResolvedValue([
      {
        id: 1,
        timestamp: '2026-12-17T08:00:00Z',
        actorName: 'Admin Ops',
        actorEmail: 'admin@opspilot.dev',
        action: 'SLO_CREATED',
        resourceType: 'SLO',
        details: 'Created checkout SLO',
      },
    ]);
    vi.mocked(api.getAiHealth).mockResolvedValue({
      status: 'UP',
      service: 'opspilot-ai-service',
      ready: true,
      model: 'OpsPilot-NeuralTransformer-v2',
      engine_mode: 'ONNX-INT8',
      classes: 22,
    });
    vi.mocked(api.getAiModelInfo).mockResolvedValue({
      model_name: 'OpsPilot-NeuralTransformer-v2 (Deep Dual-Pooling)',
      architecture: 'Deep Transformer Encoder',
      accuracy: '99.88% test accuracy',
      device: 'cpu',
      privacy: '100% On-Premise',
      engine_mode: 'ONNX-INT8',
      classes: 22,
    });
    vi.mocked(api.getAiMetrics).mockResolvedValue({
      engine_mode: 'ONNX-INT8',
      ready: true,
      remediation_ready: true,
      vocab_size: 3801,
      classes: 22,
      test_accuracy: 99.88,
      macro_f1: 99.72,
      benchmark: {
        onnxruntime_int8: { mean_ms: 1.32, p95_ms: 1.61, throughput_req_per_sec: 756.6, model_size_mb: 2.44 },
      },
    });
    vi.mocked(api.checkAiDrift).mockResolvedValue({
      sample_count: 12,
      oov_rate_pct: 1.5,
      avg_confidence_pct: 96.2,
      drift_status: 'STABLE',
      recommendation: 'Vocabulary coverage and prediction confidence remain healthy.',
    });
  });

  it('renders platform highlights, audit events, and live Sovereign AI Engine status + drift check', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Sovereign AI Engine')).toBeInTheDocument();
      expect(screen.getByText('ONNX-INT8 · UP')).toBeInTheDocument();
    });

    expect(screen.getByText(/22 telemetry classes · 3801 tokens · 1\.32ms INT8/i)).toBeInTheDocument();
    expect(screen.getByText('SLO_CREATED')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /live operations/i })).toHaveAttribute('href', '/operations');
    expect(screen.getByRole('link', { name: /governance/i })).toHaveAttribute('href', '/admin');
    expect(screen.getByRole('link', { name: /users/i })).toHaveAttribute('href', '/users');

    await user.click(screen.getByRole('button', { name: /check log drift/i }));
    await waitFor(() => {
      expect(screen.getByText('STABLE')).toBeInTheDocument();
      expect(screen.getByText(/1\.5% OOV across 12 sample\(s\)/i)).toBeInTheDocument();
    });
  });
});

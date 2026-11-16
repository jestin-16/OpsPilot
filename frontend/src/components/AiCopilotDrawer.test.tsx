import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AiCopilotDrawer } from './AiCopilotDrawer';
import { api } from '../services/api';

vi.mock('../services/api', () => ({
  api: {
    queryAiAssistant: vi.fn(),
  },
}));

describe('AiCopilotDrawer Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mock scrollIntoView
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it('renders the floating action button with 1ms SLM indicator', () => {
    render(<AiCopilotDrawer />);
    expect(screen.getByRole('button', { name: /open ai copilot/i })).toBeInTheDocument();
    expect(screen.getByText('AIOps Copilot')).toBeInTheDocument();
    expect(screen.getByText('1ms SLM')).toBeInTheDocument();
  });

  it('opens drawer and displays welcome message and quick prompt chips', async () => {
    const user = userEvent.setup();
    render(<AiCopilotDrawer />);

    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));

    expect(screen.getByRole('complementary', { name: /opspilot sovereign ai copilot/i })).toBeInTheDocument();
    expect(screen.getByText('OpsPilot Sovereign Copilot')).toBeInTheDocument();
    expect(screen.getByText(/Dual-Pooling Neural Transformer/i)).toBeInTheDocument();
    expect(screen.getByText(/Diagnose active pod CrashLoopBackOff errors/i)).toBeInTheDocument();
  });

  it('submits a user prompt, calls api.queryAiAssistant, and renders response', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockResolvedValueOnce({
      query: 'Diagnose HikariCP timeout',
      rootCause: 'Connection pool saturation',
      confidence: 'High (98%)',
      summary: 'HikariCP connection pool exhausted by unindexed queries.',
      suggestedRemediation: '1. Increase maximum pool size.\n2. Review slow queries.',
      correlatedDeploymentId: null,
      correlatedDeploymentVersion: null,
      correlatedLogs: [],
      engineModel: 'OpsPilot-NeuralTransformer-v2 (ONNX-INT8)',
      inferenceLatencyMs: 1,
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));

    const textarea = screen.getByPlaceholderText(/ask sovereign model/i);
    await user.type(textarea, 'Diagnose HikariCP timeout');
    await user.click(screen.getByRole('button', { name: /send query/i }));

    await waitFor(() => {
      expect(api.queryAiAssistant).toHaveBeenCalledWith({
        prompt: 'Diagnose HikariCP timeout',
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/HikariCP connection pool exhausted by unindexed queries/i)).toBeInTheDocument();
      expect(screen.getAllByText(/OpsPilot-NeuralTransformer-v2 \(ONNX-INT8\)/i).length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('1ms').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('closes the drawer when close button is clicked', async () => {
    const user = userEvent.setup();
    render(<AiCopilotDrawer />);

    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    expect(screen.getByRole('complementary')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /close copilot/i }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
});

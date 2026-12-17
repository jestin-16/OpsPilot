import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AiCopilotDrawer } from './AiCopilotDrawer';
import { api } from '../services/api';
import { openAiCopilot } from '../lib/copilotEvents';
import { ProjectContext } from '../context/ProjectContext';

vi.mock('../services/api', () => ({
  api: {
    queryAiAssistant: vi.fn(),
    getAiHealth: vi.fn(),
    getAiModelInfo: vi.fn(),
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
      incidentId: 5,
      projectId: 10,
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

    expect(await screen.findByRole('link', {name: 'Incident #5'})).toHaveAttribute('href', '/incidents?incident=5&project=10');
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

  it('opens and queries automatically when openAiCopilot is dispatched', async () => {
    vi.mocked(api.queryAiAssistant).mockResolvedValueOnce({
      query: 'Diagnose Incident #42',
      rootCause: 'Kafka partition rebalance loop',
      confidence: 'High (99%)',
      summary: 'Kafka consumers failing heartbeat deadline.',
      suggestedRemediation: 'Increase max.poll.interval.ms.',
      correlatedDeploymentId: null,
      correlatedDeploymentVersion: null,
      correlatedLogs: [],
      engineModel: 'OpsPilot-NeuralTransformer-v2 (ONNX-INT8)',
      inferenceLatencyMs: 1,
    });

    render(<AiCopilotDrawer />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

    act(() => {
      openAiCopilot('Diagnose Incident #42');
    });

    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: /opspilot sovereign ai copilot/i })).toBeInTheDocument();
      expect(api.queryAiAssistant).toHaveBeenCalledWith({
        prompt: 'Diagnose Incident #42',
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/Kafka consumers failing heartbeat deadline/i)).toBeInTheDocument();
    });
  });

  it('renders clickable pipeline, monitoring, kubernetes, and project deep links', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockResolvedValueOnce({
      query: 'Why did pipeline #7 fail?',
      rootCause: 'Pipeline #7 failed [TEST_FAILURE]',
      confidence: 'Deterministic platform evidence (AI service unavailable)',
      summary: 'Pipeline #7 · status=FAILED · branch=main',
      suggestedRemediation: '1. Run failing test suite locally.',
      projectId: 1,
      pipelineRunId: 7,
      links: [
        { label: 'Pipeline #7', path: '/pipelines/7' },
        { label: 'Project logs', path: '/projects/1/logs' },
        { label: 'Kubernetes pods', path: '/kubernetes' },
        { label: 'Live monitoring', path: '/monitoring' },
      ],
      correlatedDeploymentId: null,
      correlatedDeploymentVersion: null,
      correlatedLogs: [],
      engineModel: 'OpsPilot-RuleBased-Fallback',
      inferenceLatencyMs: 0,
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'Why did pipeline #7 fail?');
    await user.click(screen.getByRole('button', { name: /send query/i }));

    expect(await screen.findByRole('link', { name: 'Pipeline #7' })).toHaveAttribute('href', '/pipelines/7');
    expect(screen.getByRole('link', { name: 'Project logs' })).toHaveAttribute('href', '/projects/1/logs');
    expect(screen.getByRole('link', { name: 'Kubernetes pods' })).toHaveAttribute('href', '/kubernetes');
    expect(screen.getByRole('link', { name: 'Live monitoring' })).toHaveAttribute('href', '/monitoring');
    expect(screen.getByRole('link', { name: 'Project timeline' })).toHaveAttribute('href', '/operations?project=1');
  });

  it('displays server scope/access errors without claiming ai-service is offline', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockRejectedValueOnce({
      response: {
        status: 403,
        data: { message: 'You do not have permission to view logs for this project' },
      },
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'How is CPU and memory for project #9?');
    await user.click(screen.getByRole('button', { name: /send query/i }));

    expect(await screen.findByText(/You do not have permission to view logs for this project/i)).toBeInTheDocument();
    expect(screen.queryByText(/Unable to query local neural engine/i)).not.toBeInTheDocument();
  });

  it('offers project-scoped SLO and AWS billing starter prompts when a project is active', async () => {
    const user = userEvent.setup();
    render(
      <ProjectContext.Provider value={{
        projects: [],
        projectsLoading: false,
        projectsError: false,
        currentProject: null,
        currentProjectId: 12,
        selectProject: vi.fn(),
        refreshProjects: vi.fn(),
      }}>
        <AiCopilotDrawer />
      </ProjectContext.Provider>
    );

    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    expect(screen.getByText('What is the SLO and error budget status for project #12?')).toBeInTheDocument();
    expect(screen.getByText('What is our AWS billing cost for project #12?')).toBeInTheDocument();
  });

  it('displays live ONNX engine health and expandable model telemetry specs', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getAiHealth).mockResolvedValueOnce({
      status: 'UP',
      service: 'opspilot-ai-service',
      ready: true,
      model: 'OpsPilot-NeuralTransformer-v2',
      engine_mode: 'ONNX-INT8',
      classes: 15,
    });
    vi.mocked(api.getAiModelInfo).mockResolvedValueOnce({
      model_name: 'OpsPilot-NeuralTransformer-v2 (Deep Dual-Pooling)',
      architecture: 'Deep Transformer Encoder (8 Heads, 2 Layers, Dual-Pooling Fusion)',
      accuracy: '99.57% test accuracy on 32,769 real production logs',
      device: 'cpu',
      privacy: '100% On-Premise Zero Data Exfiltration',
      engine_mode: 'ONNX-INT8',
      classes: 15,
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));

    expect(await screen.findByText('ONNX-INT8 · LIVE')).toBeInTheDocument();
    expect(screen.getByText('ONNX-INT8 · 15 Fault Classes')).toBeInTheDocument();

    const specsButton = screen.getByRole('button', { name: /inspect sovereign model specs/i });
    await user.click(specsButton);
    expect(screen.getByText(/Deep Transformer Encoder/i)).toBeInTheDocument();
    expect(screen.getByText(/99\.57% test accuracy/i)).toBeInTheDocument();
  });
});

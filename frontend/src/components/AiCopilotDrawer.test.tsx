import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AiCopilotDrawer } from './AiCopilotDrawer';
import { api } from '../services/api';
import { openAiCopilot } from '../lib/copilotEvents';
import { ProjectContext } from '../context/ProjectContext';

vi.mock('../services/api', () => ({
  api: {
    queryAiAssistant: vi.fn(),
    getAiHealth: vi.fn(),
    getAiCapabilities: vi.fn(),
    getAiModelInfo: vi.fn(),
    executeRemediation: vi.fn(),
    investigate: vi.fn(),
  },
}));

describe('AiCopilotDrawer Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mock scrollIntoView
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it('renders the floating action without fabricated telemetry', () => {
    render(<AiCopilotDrawer />);
    expect(screen.getByRole('button', { name: /open ai copilot/i })).toBeInTheDocument();
    expect(screen.getByText('AIOps Copilot')).toBeInTheDocument();
    expect(screen.queryByText('1ms SLM')).not.toBeInTheDocument();
  });

  it('opens drawer and displays welcome message and quick prompt chips', async () => {
    const user = userEvent.setup();
    render(<AiCopilotDrawer />);

    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));

    expect(screen.getByRole('complementary', { name: /opspilot sovereign ai copilot/i })).toBeInTheDocument();
    expect(screen.getByText('OpsPilot Sovereign Copilot')).toBeInTheDocument();
    expect(screen.getByText(/Ask about project health/i)).toBeInTheDocument();
    expect(await screen.findByText('Status unknown')).toBeInTheDocument();
    expect(screen.queryByText('1ms')).not.toBeInTheDocument();
    expect(screen.getByText(/Diagnose active pod CrashLoopBackOff errors/i)).toBeInTheDocument();
  });

  it('discards late replies and history when switching projects', async () => {
    const user = userEvent.setup();
    let finish!: (value: Awaited<ReturnType<typeof api.queryAiAssistant>>) => void;
    vi.mocked(api.queryAiAssistant).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const drawer = (currentProjectId: number) => (
      <ProjectContext.Provider value={{
        projects: [], projectsLoading: false, projectsError: false, currentProject: null,
        currentProjectId, selectProject: vi.fn(), refreshProjects: vi.fn(),
      }}>
        <AiCopilotDrawer />
      </ProjectContext.Provider>
    );
    const { rerender } = render(drawer(8));
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'Old project query');
    await user.click(screen.getByRole('button', { name: /send query/i }));
    rerender(drawer(9));
    await act(async () => finish({
      query: 'Old project query', summary: 'Old project reply', rootCause: '', confidence: '',
      suggestedRemediation: '', correlatedDeploymentId: null, correlatedDeploymentVersion: null, correlatedLogs: [],
    }));
    expect(screen.queryByText(/Old project/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/ask sovereign model/i)).toBeEnabled();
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

    render(<MemoryRouter><AiCopilotDrawer /></MemoryRouter>);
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
      expect(screen.getAllByText(/OpsPilot-NeuralTransformer-v2 \(ONNX-INT8\)/i).length).toBe(1);
      expect(screen.getByText('1ms')).toBeInTheDocument();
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

    render(<MemoryRouter><AiCopilotDrawer /></MemoryRouter>);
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

  it('reports gateway/startup unavailability without referencing localhost:8086 on 502 errors', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockRejectedValueOnce({
      response: {
        status: 502,
      },
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'hi');
    await user.click(screen.getByRole('button', { name: /send query/i }));

    expect(await screen.findByText(/temporarily unreachable or starting up/i)).toBeInTheDocument();
    expect(screen.queryByText(/localhost:8086/i)).not.toBeInTheDocument();
    expect(screen.getByText('Service Unavailable')).toBeInTheDocument();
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
    vi.mocked(api.getAiCapabilities).mockResolvedValueOnce({
      ready: true, remediation_ready: false, engine_mode: 'ONNX-INT8', classes_count: 22,
      feature_map: {
        logs: { feature: 'Log classification', endpoints: ['/classify'], models: ['Transformer'], classes: 'ALL_22_CLASSES' },
      },
    });
    vi.mocked(api.getAiHealth).mockResolvedValueOnce({
      status: 'UP',
      service: 'opspilot-ai-service',
      ready: true,
      model: 'OpsPilot-NeuralTransformer-v2',
      engine_mode: 'ONNX-INT8',
      classes: 22,
    });
    vi.mocked(api.getAiModelInfo).mockResolvedValueOnce({
      model_name: 'OpsPilot-NeuralTransformer-v2 (Deep Dual-Pooling)',
      architecture: 'Deep Transformer Encoder (8 Heads, 2 Layers, Dual-Pooling Fusion)',
      accuracy: '99.57% test accuracy on 32,769 real production logs',
      device: 'cpu',
      privacy: '100% On-Premise Zero Data Exfiltration',
      engine_mode: 'ONNX-INT8',
      classes: 22,
    });

    render(<AiCopilotDrawer />);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));

    expect(await screen.findByText('ONNX-INT8 · LIVE')).toBeInTheDocument();
    expect(screen.getByText('22 telemetry classes')).toBeInTheDocument();

    const specsButton = screen.getByRole('button', { name: /inspect sovereign model specs/i });
    await user.click(specsButton);
    await user.click(await screen.findByText(/mapped features/));
    expect(screen.getByText('Log classification')).toBeInTheDocument();
    expect(screen.getByText('ALL 22 CLASSES')).toBeInTheDocument();
    expect(screen.getByText(/Deep Transformer Encoder/i)).toBeInTheDocument();
    expect(screen.getByText(/99\.57% test accuracy/i)).toBeInTheDocument();
  });

  it('forwards active projectId, renders tool trace and italic text, and executes approved action proposals', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockResolvedValueOnce({
      query: 'Check pods and propose rescue',
      rootCause: 'Pod OOMKilled',
      confidence: 'Hybrid Agent',
      summary: 'Inspected *payments-web-1* and detected `KUBERNETES_OOM_KILLED`.',
      suggestedRemediation: '',
      projectId: 12,
      incidentId: 5,
      correlatedDeploymentId: null,
      correlatedDeploymentVersion: null,
      correlatedLogs: [],
      agentSteps: [
        { tool: 'get_project_pods', summary: 'Inspected pods for Project #12', ok: true },
      ],
      actionProposals: [
        {
          proposalId: 'remediate-5-K8S_POD_RESTART',
          actionKind: 'EXECUTE_REMEDIATION',
          title: 'Restart Failing Pod (Incident #5)',
          description: 'Execute K8S_RESTART_POD on payments-web-1.',
          projectId: 12,
          incidentId: 5,
          payload: {
            incidentId: 5,
            runbookId: 'K8S_POD_RESTART',
            actionType: 'K8S_RESTART_POD',
            targetProvider: 'KUBERNETES',
            targetResource: 'payments-web-1',
          },
          requiresApproval: true,
        },
      ],
      engineModel: 'qwen2.5:1.5b + ONNX-INT8',
      inferenceLatencyMs: 14,
    });
    vi.mocked(api.executeRemediation).mockResolvedValueOnce({
      id: 1,
      incidentId: 5,
      projectId: 12,
      runbookId: 'K8S_POD_RESTART',
      actionType: 'K8S_RESTART_POD',
      targetProvider: 'KUBERNETES',
      targetResource: 'payments-web-1',
      expectedImpact: 'Restarts pod',
      requiredRole: 'OWNER',
      approved: true,
      approvedById: 1,
      approvedByName: 'Jestin',
      status: 'SUCCEEDED',
      beforeState: 'CrashLoopBackOff',
      afterState: 'Running',
      outcomeMessage: 'Pod restarted cleanly',
      executedAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter>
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
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'Check pods and propose rescue');
    await user.click(screen.getByRole('button', { name: /send query/i }));

    await waitFor(() => {
      expect(api.queryAiAssistant).toHaveBeenCalledWith({
        prompt: 'Check pods and propose rescue',
        projectId: 12,
      });
    });

    expect(await screen.findByText('get_project_pods')).toBeInTheDocument();
    expect(screen.getByText('payments-web-1')).toBeInTheDocument();
    expect(screen.queryByText(/\*payments-web-1\*/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /approve & execute/i }));
    await waitFor(() => {
      expect(api.executeRemediation).toHaveBeenCalledWith(5, expect.objectContaining({
        approved: true,
        actionType: 'K8S_RESTART_POD',
        targetResource: 'payments-web-1',
      }));
    });
    expect(await screen.findByText(/SUCCEEDED: Pod restarted cleanly/i)).toBeInTheDocument();
  });

  it('rejects malformed remediation proposals without fabricating default targets', async () => {
    const user = userEvent.setup();
    vi.mocked(api.queryAiAssistant).mockResolvedValueOnce({
      query: 'Fix incident #5',
      rootCause: 'Unknown',
      confidence: 'Hybrid Agent',
      summary: 'Malformed proposal returned.',
      suggestedRemediation: '',
      incidentId: 5,
      correlatedDeploymentId: null,
      correlatedDeploymentVersion: null,
      correlatedLogs: [],
      actionProposals: [
        {
          proposalId: 'bad-proposal',
          actionKind: 'EXECUTE_REMEDIATION',
          title: 'Incomplete proposal',
          description: 'Missing target fields.',
          incidentId: 5,
          payload: { incidentId: 5 },
          requiresApproval: true,
        },
      ],
    });

    render(<MemoryRouter><AiCopilotDrawer /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.type(screen.getByPlaceholderText(/ask sovereign model/i), 'Fix incident #5');
    await user.click(screen.getByRole('button', { name: /send query/i }));
    await user.click(await screen.findByRole('button', { name: /approve & execute/i }));

    expect(await screen.findByText(/missing required remediation target details/i)).toBeInTheDocument();
    expect(api.executeRemediation).not.toHaveBeenCalled();
  });

  it('reports unavailable capability feature map when registry request fails', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getAiHealth).mockResolvedValueOnce({
      status: 'UP', service: 'opspilot-ai-service', ready: true,
      model: 'OpsPilot-NeuralTransformer-v2', engine_mode: 'ONNX-INT8', classes: 22,
    });
    vi.mocked(api.getAiModelInfo).mockResolvedValueOnce({
      model_name: 'OpsPilot-NeuralTransformer-v2', architecture: 'Pre-LN Transformer',
      accuracy: '99%', device: 'cpu', privacy: 'On-premise', engine_mode: 'ONNX-INT8', classes: 22,
    });
    vi.mocked(api.getAiCapabilities).mockRejectedValueOnce(new Error('boom'));

    render(<MemoryRouter><AiCopilotDrawer /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /open ai copilot/i }));
    await user.click(await screen.findByRole('button', { name: /inspect sovereign model specs/i }));

    expect(await screen.findByText(/Capability feature map unavailable/i)).toBeInTheDocument();
  });
});

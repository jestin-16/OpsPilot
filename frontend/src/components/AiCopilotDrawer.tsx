import React, { useState, useRef, useEffect, useCallback, useContext } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, X, Send, Copy, Check, Terminal, Shield, RotateCcw, Cpu, Wrench } from 'lucide-react';
import {
  api,
  type AiActionProposal,
  type AiAgentStep,
  type AiDeepLink,
  type AiDiagnosisResponse,
  type AiHistoryItem,
} from '../services/api';
import { errorMessage } from '../services/projectApi';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { OPEN_COPILOT_EVENT, TOGGLE_COPILOT_EVENT, type OpenCopilotDetail } from '../lib/copilotEvents';
import { RichInlineText } from './git/PipelineLogInspector';
import { ProjectContext } from '../context/ProjectContext';

interface AiCopilotDrawerProps {
  hideFloatingTrigger?: boolean;
}

interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  rootCause?: string;
  remediation?: string;
  engineModel?: string;
  latencyMs?: number;
  projectId?: number | null;
  incidentId?: number | null;
  deploymentId?: number | null;
  pipelineRunId?: number | null;
  links?: AiDeepLink[];
  agentSteps?: AiAgentStep[];
  actionProposals?: AiActionProposal[];
  timestamp: string;
}

function isSafeInternalPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\');
}

function buildMessageLinks(msg: Message): AiDeepLink[] {
  const seen = new Set<string>();
  const out: AiDeepLink[] = [];
  const add = (label: string, path: string) => {
    if (!path || !isSafeInternalPath(path) || seen.has(path)) return;
    seen.add(path);
    out.push({ label, path });
  };

  for (const link of msg.links ?? []) {
    if (link?.label && link?.path) {
      add(link.label, link.path);
    }
  }
  if (msg.projectId) {
    add('Project timeline', `/operations?project=${msg.projectId}`);
  }
  if (msg.incidentId && msg.projectId) {
    add(`Incident #${msg.incidentId}`, `/incidents?incident=${msg.incidentId}&project=${msg.projectId}`);
  }
  if (msg.deploymentId) {
    add(`Deployment #${msg.deploymentId}`, `/deployments/${msg.deploymentId}`);
  }
  if (msg.pipelineRunId) {
    add(`Pipeline #${msg.pipelineRunId}`, `/pipelines/${msg.pipelineRunId}`);
  }
  return out;
}

const QUICK_PROMPTS = [
  'Diagnose active pod CrashLoopBackOff errors',
  'Analyze HikariCP connection pool saturation',
  'Explain Kubernetes OOMKilled SIGKILL 137',
  'Remediate PostgreSQL transaction deadlocks',
];

function CopilotMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-xs leading-relaxed">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        if (trimmed === '---') return <hr key={idx} className="my-2 border-op-border" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} className="pt-1 text-[12.5px] font-semibold text-op-fg">
              <RichInlineText text={trimmed.slice(4)} />
            </h4>
          );
        }
        if (trimmed.startsWith('- ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-op-sage" />
              <div className="min-w-0 flex-1">
                <RichInlineText text={trimmed.slice(2)} />
              </div>
            </div>
          );
        }
        const numbered = trimmed.match(/^(\d+\.)\s+(.+)$/);
        if (numbered) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="shrink-0 font-mono text-[11px] font-semibold text-op-sage">
                {numbered[1]}
              </span>
              <div className="min-w-0 flex-1">
                <RichInlineText text={numbered[2]} />
              </div>
            </div>
          );
        }
        return (
          <p key={idx} className="leading-relaxed">
            <RichInlineText text={line} />
          </p>
        );
      })}
    </div>
  );
}

const INITIAL_WELCOME: Message = {
  id: 'welcome-1',
  sender: 'assistant',
  text: 'Welcome to **OpsPilot Copilot**.\n\nAsk about project health, inspect unhealthy pods, or diagnose a failed deployment. I can use evidence from the projects you can access. Remediation actions require approval.',
  timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
};

export const AiCopilotDrawer: React.FC<AiCopilotDrawerProps> = ({ hideFloatingTrigger = false }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([INITIAL_WELCOME]);
  const [proposalStates, setProposalStates] = useState<Record<string, { status: 'idle' | 'running' | 'done' | 'error'; message?: string }>>({});
  const [aiHealth, setAiHealth] = useState<Awaited<ReturnType<typeof api.getAiHealth>> | null>();
  const [aiModelInfo, setAiModelInfo] = useState<Awaited<ReturnType<typeof api.getAiModelInfo>> | null>(null);
  const [featureMap, setFeatureMap] = useState<Awaited<ReturnType<typeof api.getAiCapabilities>>['feature_map']>({});
  const [capabilitiesState, setCapabilitiesState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [showModelDetails, setShowModelDetails] = useState(false);

  const projectCtx = useContext(ProjectContext);
  const startQuery = useLatestRequest();
  const conversationGenRef = useRef(0);
  const runningProposalsRef = useRef<Set<string>>(new Set());
  const resetConversation = useCallback(() => {
    conversationGenRef.current += 1;
    runningProposalsRef.current.clear();
    startQuery();
    setMessages([INITIAL_WELCOME]);
    setLoading(false);
    setInput('');
    setProposalStates({});
  }, [startQuery]);

  useEffect(resetConversation, [projectCtx?.currentProjectId, resetConversation]);

  const starterPrompts = projectCtx?.currentProjectId != null
    ? [
        `How is CPU and memory for project #${projectCtx.currentProjectId}?`,
        `Which pods are unhealthy in project #${projectCtx.currentProjectId}?`,
        `What is the SLO and error budget status for project #${projectCtx.currentProjectId}?`,
        `What is our AWS billing cost for project #${projectCtx.currentProjectId}?`,
      ]
    : QUICK_PROMPTS;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const handleSend = useCallback(async (customPrompt?: string) => {
    const promptToSend = (customPrompt || input).trim();
    if (!promptToSend || loading) return;

    const isCurrent = startQuery();
    const priorHistory: AiHistoryItem[] = messages
      .filter((m) => !m.id.startsWith('welcome-') && !m.id.startsWith('err-'))
      .slice(-6)
      .map((m) => ({ role: m.sender, content: m.text }));

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: promptToSend,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMessage]);
    if (!customPrompt) setInput('');
    setLoading(true);

    try {
      const payload: {
        prompt: string;
        projectId?: number;
        history?: AiHistoryItem[];
      } = { prompt: promptToSend };
      if (projectCtx?.currentProjectId != null) {
        payload.projectId = projectCtx.currentProjectId;
      }
      if (priorHistory.length > 0) {
        payload.history = priorHistory;
      }

      const response: AiDiagnosisResponse = await api.queryAiAssistant(payload);
      if (!isCurrent()) return;

      let responseText = response.summary || response.rootCause || 'Analysis complete.';
      if (
        response.suggestedRemediation &&
        response.suggestedRemediation !== 'No remediation required. Container metrics and pod status are healthy.'
      ) {
        responseText += `\n\n**Prescriptive Remediation**:\n${response.suggestedRemediation}`;
      }

      const assistantMessage: Message = {
        id: `ai-${Date.now()}`,
        sender: 'assistant',
        text: responseText,
        projectId: response.projectId,
        incidentId: response.incidentId,
        deploymentId: response.correlatedDeploymentId,
        pipelineRunId: response.pipelineRunId,
        links: response.links,
        agentSteps: response.agentSteps,
        actionProposals: response.actionProposals,
        rootCause: response.rootCause,
        remediation: response.suggestedRemediation,
        engineModel: response.engineModel || 'OpsPilot Copilot',
        latencyMs: response.inferenceLatencyMs,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err: unknown) {
      if (!isCurrent()) return;
      const httpErr = err as { response?: { status?: number; data?: { message?: string } } };
      const status = httpErr?.response?.status;
      const serverMsg = httpErr?.response?.data?.message;
      const isPolicyOrScopeError = Boolean(serverMsg && (status === 400 || status === 403 || status === 404));
      const isGatewayOrNetworkError = !httpErr?.response || status === 502 || status === 503 || status === 504;
      const text = isPolicyOrScopeError
        ? serverMsg!
        : isGatewayOrNetworkError
          ? 'Copilot backend (`observability-service`) is temporarily unreachable or starting up. Please retry in a few seconds.'
          : serverMsg || 'Unable to query Copilot API (`observability-service`). Check backend service logs and retry.';
      const errorMessage: Message = {
        id: `err-${Date.now()}`,
        sender: 'assistant',
        text,
        engineModel: isPolicyOrScopeError ? 'Scope & Access Policy' : 'Service Unavailable',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [input, loading, messages, projectCtx?.currentProjectId, startQuery]);

  const handleApproveProposal = useCallback(async (proposal: AiActionProposal) => {
    const pid = proposal.proposalId;
    if (runningProposalsRef.current.has(pid)) return;
    const gen = conversationGenRef.current;
    runningProposalsRef.current.add(pid);
    setProposalStates((prev) => ({ ...prev, [pid]: { status: 'running' } }));
    try {
      const payload = proposal.payload ?? {};
      const incidentId = proposal.incidentId ?? (typeof payload.incidentId === 'number' ? payload.incidentId : undefined);
      if (proposal.actionKind === 'RUN_INVESTIGATION' && incidentId != null) {
        const report = await api.investigate(incidentId);
        if (conversationGenRef.current !== gen) return;
        setProposalStates((prev) => ({
          ...prev,
          [pid]: { status: 'done', message: `Investigation saved: ${report.finding || 'Completed'}` },
        }));
        return;
      }
      if (proposal.actionKind === 'EXECUTE_REMEDIATION' && incidentId != null) {
        const runbookId = typeof payload.runbookId === 'string' && payload.runbookId.trim() ? payload.runbookId.trim() : '';
        const actionType = typeof payload.actionType === 'string' && payload.actionType.trim() ? payload.actionType.trim() : '';
        const targetProvider = typeof payload.targetProvider === 'string' && payload.targetProvider.trim() ? payload.targetProvider.trim() : '';
        const targetResource = typeof payload.targetResource === 'string' && payload.targetResource.trim() ? payload.targetResource.trim() : '';
        if (!actionType || !targetProvider || !targetResource) {
          setProposalStates((prev) => ({
            ...prev,
            [pid]: { status: 'error', message: 'Proposal is missing required remediation target details.' },
          }));
          return;
        }
        const rawParams = payload.parameters;
        const parameters: Record<string, string> = {};
        if (rawParams && typeof rawParams === 'object') {
          for (const [k, v] of Object.entries(rawParams as Record<string, unknown>)) {
            if (v != null) parameters[k] = String(v);
          }
        }
        const record = await api.executeRemediation(incidentId, {
          approved: true,
          runbookId: runbookId || 'MANUAL-ACTION',
          actionType,
          targetProvider,
          targetResource,
          parameters,
        });
        if (conversationGenRef.current !== gen) return;
        setProposalStates((prev) => ({
          ...prev,
          [pid]: { status: 'done', message: `${record.status}: ${record.outcomeMessage}` },
        }));
        return;
      }
      setProposalStates((prev) => ({
        ...prev,
        [pid]: { status: 'error', message: 'Unsupported action proposal payload.' },
      }));
    } catch (err) {
      if (conversationGenRef.current !== gen) return;
      setProposalStates((prev) => ({
        ...prev,
        [pid]: { status: 'error', message: errorMessage(err, 'Action failed or permission denied.') },
      }));
    } finally {
      runningProposalsRef.current.delete(pid);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
      const prefersReducedMotion = typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      messagesEndRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
  }, [isOpen, messages]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setAiHealth(undefined);
    setAiModelInfo(null);
    const refresh = async () => {
      if (typeof document !== 'undefined' && document.hidden) {
        timer = setTimeout(refresh, 30_000);
        return;
      }
      const [health, info] = await Promise.all([
        Promise.resolve(api.getAiHealth()).catch(() => null),
        Promise.resolve(api.getAiModelInfo()).catch(() => null),
      ]);
      if (!active) return;
      setAiHealth(health ?? null);
      setAiModelInfo(info?.engine_mode === 'Offline' ? null : info ?? null);
      timer = setTimeout(refresh, 30_000);
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !showModelDetails || !aiHealth?.ready) return;
    let active = true;
    setCapabilitiesState('loading');
    setFeatureMap({});
    api.getAiCapabilities().then(data => {
      if (!active) return;
      setFeatureMap(data.feature_map ?? {});
      setCapabilitiesState('ready');
    }).catch(() => {
      if (active) setCapabilitiesState('error');
    });
    return () => { active = false; };
  }, [isOpen, showModelDetails, aiHealth?.ready, aiHealth?.engine_mode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  useEffect(() => {
    const onOpenCopilot = (e: Event) => {
      const customEvent = e as CustomEvent<OpenCopilotDetail>;
      setIsOpen(true);
      if (customEvent.detail?.prompt) {
        handleSend(customEvent.detail.prompt);
      }
    };
    const onToggleCopilot = () => {
      setIsOpen((prev) => !prev);
    };
    window.addEventListener(OPEN_COPILOT_EVENT, onOpenCopilot);
    window.addEventListener(TOGGLE_COPILOT_EVENT, onToggleCopilot);
    return () => {
      window.removeEventListener(OPEN_COPILOT_EVENT, onOpenCopilot);
      window.removeEventListener(TOGGLE_COPILOT_EVENT, onToggleCopilot);
    };
  }, [handleSend]);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <>
      {!hideFloatingTrigger && (
        <div className="fixed bottom-5 right-5 z-50">
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            className={`flex items-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-medium shadow-lg transition-all duration-200 ${
              isOpen
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'border border-op-border bg-op-accent text-op-accent-fg hover:bg-op-accent-hover'
            }`}
            aria-label={isOpen ? 'Close AI Copilot' : 'Open AI Copilot'}
          >
            {isOpen ? (
              <>
                <X className="h-4 w-4" />
                <span>Close Copilot</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-op-accent-fg" />
                <span className="font-semibold tracking-tight">AIOps Copilot</span>
              </>
            )}
          </button>
        </div>
      )}

      {isOpen && (
        <>
          <div
            onClick={() => setIsOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px] transition-opacity"
          />

          <aside
            role="complementary"
            aria-label="OpsPilot Sovereign AI Copilot"
            className="copilot-drawer fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-op-border bg-op-surface text-op-fg shadow-[0_24px_64px_-16px_rgba(0,0,0,0.32)] sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border"
          >
            {/* Clean Editorial Header */}
            <header className="flex items-center justify-between gap-3 border-b border-op-border px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-op-border bg-op-sage-soft text-op-sage">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-sm font-semibold text-op-fg">
                      OpsPilot Sovereign Copilot
                    </h2>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${
                        !aiHealth?.ready
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30'
                          : 'git-badge-pass'
                      }`}
                    >
                      {aiHealth === undefined ? 'Checking' : !aiHealth ? 'Status unknown'
                        : aiHealth.ready ? `${aiHealth.engine_mode || 'Model'} · LIVE` : 'FALLBACK'}
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-op-muted">
                    <Shield className="h-3 w-3 shrink-0 text-op-sage" />
                    <span className="truncate">
                      {aiHealth?.ready && aiHealth.classes
                        ? `${aiHealth.classes} telemetry classes`
                        : 'Project-scoped assistance'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {aiModelInfo && (
                  <button
                    type="button"
                    onClick={() => setShowModelDetails((prev) => !prev)}
                    aria-expanded={showModelDetails}
                    className="rounded-lg p-1.5 text-op-muted transition-colors hover:bg-op-raised hover:text-op-fg"
                    title="Inspect Sovereign Model Specs"
                    aria-label="Inspect Sovereign Model Specs"
                  >
                    <Cpu className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetConversation}
                  className="rounded-lg p-1.5 text-op-muted transition-colors hover:bg-op-raised hover:text-op-fg"
                  title="Clear Chat History"
                  aria-label="Clear Chat History"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-lg p-1.5 text-op-muted transition-colors hover:bg-op-raised hover:text-op-fg"
                  aria-label="Close Copilot"
                  title="Close (Esc)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {showModelDetails && aiModelInfo && (
              <div className="max-h-[35dvh] overflow-y-auto border-b border-op-border bg-op-raised/60 px-5 py-2.5 text-[11px] text-op-muted space-y-1">
                <div className="flex items-center justify-between gap-2 font-mono text-op-fg">
                  <span className="truncate font-semibold">{aiModelInfo.model_name}</span>
                  <span>{aiModelInfo.device}</span>
                </div>
                <p className="truncate" title={aiModelInfo.architecture}>{aiModelInfo.architecture}</p>
                <p className="font-mono text-[10px] text-op-sage">
                  {aiModelInfo.accuracy} · {aiModelInfo.privacy}
                </p>
                {aiHealth?.ready && capabilitiesState === 'error' && (
                  <p className="text-[10.5px] text-amber-700 dark:text-amber-300">
                    Capability feature map unavailable.
                  </p>
                )}
                {aiHealth?.ready && capabilitiesState === 'ready' && Object.keys(featureMap).length === 0 && (
                  <p className="text-[10.5px] text-op-muted">
                    No mapped features reported by service.
                  </p>
                )}
                {aiHealth?.ready && Object.keys(featureMap).length > 0 && (
                  <details>
                    <summary className="cursor-pointer font-medium text-op-fg">
                      {Object.keys(featureMap).length} mapped features
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {Object.entries(featureMap).map(([id, item]) => (
                        <li key={id}>
                          <div className="font-semibold text-op-fg">{item.feature}</div>
                          <div>{item.models.join(' · ')}</div>
                          <div className="break-words">{Array.isArray(item.classes)
                            ? item.classes.join(', ') : item.classes.replaceAll('_', ' ')}</div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {aiModelInfo.agent_runtime && (
                  <p className="font-mono text-[10px] text-op-muted">
                    Agent: {aiModelInfo.agent_runtime}
                  </p>
                )}
              </div>
            )}

            {/* Messages Thread */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {msg.sender === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-op-accent px-3.5 py-2.5 text-xs leading-relaxed text-op-accent-fg shadow-xs">
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl rounded-bl-sm border border-op-border bg-op-raised/65 px-4 py-3 text-op-fg">
                      {msg.agentSteps && msg.agentSteps.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap gap-1.5">
                          {msg.agentSteps.map((step, sIdx) => (
                            <span
                              key={`${msg.id}-step-${sIdx}`}
                              title={step.summary}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${
                                step.ok
                                  ? 'border-op-border bg-op-surface text-op-muted'
                                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                              }`}
                            >
                              <Wrench className="h-2.5 w-2.5 text-op-sage" />
                              <span>{step.tool}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      <CopilotMarkdown content={msg.text} />

                      {msg.actionProposals && msg.actionProposals.length > 0 && (
                        <div className="mt-3 space-y-2 border-t border-op-border pt-2.5">
                          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-op-subtle">
                            Proposed Actions (Approval Required)
                          </span>
                          {msg.actionProposals.map((proposal) => {
                            const state = proposalStates[proposal.proposalId] ?? { status: 'idle' };
                            return (
                              <div
                                key={proposal.proposalId}
                                className="rounded-xl border border-op-border bg-op-surface p-2.5 text-xs space-y-1.5"
                              >
                                <div className="font-semibold text-op-fg">{proposal.title}</div>
                                <p className="text-[11px] text-op-muted">{proposal.description}</p>
                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                  {state.status === 'done' ? (
                                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                      {state.message}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={state.status === 'running'}
                                      onClick={() => void handleApproveProposal(proposal)}
                                      className="rounded-lg bg-op-accent px-2.5 py-1 text-[11px] font-semibold text-op-accent-fg transition-colors hover:bg-op-accent-hover disabled:opacity-50"
                                    >
                                      {state.status === 'running' ? 'Executing...' : 'Approve & Execute'}
                                    </button>
                                  )}
                                  {state.status === 'error' && (
                                    <span className="text-[11px] text-rose-500">{state.message}</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {(() => {
                        const links = buildMessageLinks(msg);
                        if (links.length === 0) return null;
                        return (
                          <div className="mt-2.5 flex flex-wrap gap-3 text-xs font-semibold underline">
                            {links.map((link) => (
                              <Link key={link.path} to={link.path} className="text-op-accent hover:opacity-80">
                                {link.label}
                              </Link>
                            ))}
                          </div>
                        );
                      })()}

                      {msg.engineModel && (
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-op-border pt-2 text-[10px] font-mono text-op-subtle">
                          <span className="flex items-center gap-1.5 truncate">
                            <Terminal className="h-3 w-3 shrink-0 text-op-sage" />
                            <span className="truncate">{msg.engineModel}</span>
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            {msg.latencyMs != null && msg.latencyMs > 0 && (
                              <span className="rounded border border-op-border bg-op-surface px-1.5 py-0.5 text-op-muted">
                                {msg.latencyMs}ms
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => copyToClipboard(msg.text, msg.id)}
                              className="rounded p-0.5 text-op-muted transition-colors hover:text-op-fg"
                              title="Copy message"
                              aria-label="Copy message"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-op-sage" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <span className="mt-1 px-1 font-mono text-[10px] text-op-subtle">
                    {msg.timestamp}
                  </span>
                </div>
              ))}

              {/* Wrapped Starter Prompts (only before user sends a prompt — zero overflow clipping) */}
              {messages.length === 1 && !loading && (
                <div className="space-y-2 pt-1">
                  <span className="block px-0.5 text-[10px] font-semibold uppercase tracking-wider text-op-subtle">
                    Suggested Diagnostics
                  </span>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSend(prompt)}
                        className="rounded-xl border border-op-border bg-op-surface px-3 py-2 text-left text-[11.5px] font-medium leading-snug text-op-muted transition-colors hover:border-op-border-strong hover:bg-op-raised hover:text-op-fg"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {loading && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-op-border bg-op-raised px-3 py-2 font-mono text-xs text-op-muted">
                  <span className="h-2 w-2 rounded-full bg-op-sage animate-pulse" />
                  <span>Evaluating telemetry...</span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Unified Composer Bar (zero double focus ring) */}
            <div className="border-t border-op-border bg-op-surface p-3.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className="rounded-2xl border border-op-border bg-op-raised/65 p-2 transition-colors focus-within:border-op-border-strong focus-within:bg-op-surface"
              >
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Ask sovereign model (e.g., 'Diagnose error logs', 'Check OOM', 'Flyway error')..."
                  rows={2}
                  className="w-full resize-none border-0 bg-transparent px-2 py-1 text-xs text-op-fg placeholder:text-op-subtle outline-none font-sans"
                />
                <div className="mt-1 flex items-center justify-between gap-2 px-1">
                  <span className="font-mono text-[10px] text-op-subtle">
                    Enter to send · Shift+Enter newline
                  </span>
                  <button
                    type="submit"
                    disabled={!input.trim() || loading}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-op-accent px-3 text-[11px] font-semibold text-op-accent-fg transition-colors hover:bg-op-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Send query"
                  >
                    <Send className="h-3 w-3" />
                    <span>Send</span>
                  </button>
                </div>
              </form>
            </div>
          </aside>
        </>
      )}
    </>
  );
};

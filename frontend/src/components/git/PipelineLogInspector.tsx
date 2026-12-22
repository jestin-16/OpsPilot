import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { pipelineOutcome } from '../../lib/dashboardUtils';
import type { PipelineRun } from '../../services/api';
import { openAiCopilot } from '../../lib/copilotEvents';

export interface ParsedJobStep {
  number: number;
  name: string;
  status: string;
  conclusion?: string | null;
}

export interface ParsedJob {
  id?: number;
  name: string;
  status: string;
  conclusion?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  steps?: ParsedJobStep[];
}

export interface LogSection {
  title: string;
  lines: string[];
  errorCount: number;
  warnCount: number;
}

const ERROR_LINE_RE = /(##\[error\]|\berror\b[:\s]|\bfatal\b|exception|\bfailed\b|npm err!|assertionerror|traceback|exit code [1-9]|cannot find symbol|\berror ts\d+)/i;
const WARN_LINE_RE = /(##\[warning\]|\bwarn(?:ing)?\b[:\s])/i;

/** Renders lightweight **bold**, *italic*, and `inline code` tokens from AI diagnosis strings without raw markdown symbols. */
export const RichInlineText: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={idx} className="font-semibold text-op-fg">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <em key={idx} className="italic text-op-fg/90">
              {part.slice(1, -1)}
            </em>
          );
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          return (
            <code key={idx} className="git-inline-code">
              {part.slice(1, -1)}
            </code>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </span>
  );
};

function parseJobsSummary(raw?: string): ParsedJob[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseLogSections(rawLogs?: string): LogSection[] {
  if (!rawLogs || !rawLogs.trim()) return [];
  const sections: LogSection[] = [];
  let currentTitle = 'Execution Output';
  let currentLines: string[] = [];

  const flush = () => {
    if (currentLines.length === 0) return;
    let errorCount = 0;
    let warnCount = 0;
    for (const line of currentLines) {
      if (ERROR_LINE_RE.test(line)) errorCount++;
      else if (WARN_LINE_RE.test(line)) warnCount++;
    }
    sections.push({ title: currentTitle, lines: currentLines, errorCount, warnCount });
  };

  for (const line of rawLogs.split(/\r?\n/)) {
    const match = line.match(/^---\s*Log File:\s*(.+?)\s*---$/);
    if (match) {
      flush();
      const fullName = match[1].trim();
      currentTitle = fullName.split('/').pop()?.replace(/\.txt$/i, '') || fullName;
      currentLines = [];
      continue;
    }
    currentLines.push(line);
  }
  flush();
  return sections;
}

interface PipelineLogInspectorProps {
  run: PipelineRun;
  logsText?: string;
  onAnalyze?: (runId: number) => void;
  analyzing?: boolean;
  compact?: boolean;
  embedded?: boolean;
}

export const PipelineLogInspector: React.FC<PipelineLogInspectorProps> = ({
  run,
  logsText,
  onAnalyze,
  analyzing = false,
  compact = false,
  embedded = false,
}) => {
  const effectiveLogs = logsText ?? run.buildLogs ?? '';
  const jobs = useMemo(() => parseJobsSummary(run.jobsSummaryJson), [run.jobsSummaryJson]);
  const sections = useMemo(() => parseLogSections(effectiveLogs), [effectiveLogs]);

  const defaultSectionIdx = useMemo(() => {
    const errIdx = sections.findIndex((s) => s.errorCount > 0);
    return errIdx >= 0 ? errIdx : 0;
  }, [sections]);

  const [activeSectionIdx, setActiveSectionIdx] = useState(defaultSectionIdx);
  const [expandedJobIdx, setExpandedJobIdx] = useState<number | null>(null);
  const [logSearch, setLogSearch] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setActiveSectionIdx(defaultSectionIdx);
    const failedJobIdx = jobs.findIndex((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out');
    setExpandedJobIdx(failedJobIdx >= 0 ? failedJobIdx : null);
  }, [run.runId, defaultSectionIdx, jobs]);

  const activeSection = sections[activeSectionIdx] ?? sections[0];
  const filteredLines = useMemo(() => {
    if (!activeSection) return [];
    return activeSection.lines.filter((line) => {
      if (errorsOnly && !ERROR_LINE_RE.test(line) && !WARN_LINE_RE.test(line)) return false;
      if (logSearch.trim() && !line.toLowerCase().includes(logSearch.trim().toLowerCase())) return false;
      return true;
    });
  }, [activeSection, errorsOnly, logSearch]);

  const isFailed = pipelineOutcome(run) === 'failed';
  const hasAiDiagnosis = Boolean(run.aiRootCause || run.aiRemediation);

  const handleCopyLogs = () => {
    if (!effectiveLogs) return;
    navigator.clipboard.writeText(effectiveLogs);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className={embedded ? 'divide-y divide-op-border' : 'rounded-2xl border border-op-border bg-op-surface overflow-hidden divide-y divide-op-border'}>
      {/* AI Error Mapping Callout (flat architectural strip, zero heavy cards) */}
      {(isFailed || hasAiDiagnosis) && (
        <div className="git-ai-callout px-4 py-3.5 sm:px-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Sparkles className="h-4 w-4 shrink-0 text-rose-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-op-fg">
                AI Error Diagnosis
              </span>
              {run.aiErrorCategory && (
                <span className="git-badge-fail rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold">
                  {run.aiErrorCategory}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {onAnalyze && (
                <button
                  type="button"
                  onClick={() => onAnalyze(run.runId)}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-2.5 py-1 text-xs font-semibold text-op-fg hover:bg-op-raised transition-colors disabled:opacity-50"
                >
                  <Sparkles className={`h-3.5 w-3.5 text-op-sage ${analyzing ? 'animate-spin' : ''}`} />
                  <span>{analyzing ? 'Analyzing...' : hasAiDiagnosis ? 'Re-analyze' : 'Analyze with AI'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  openAiCopilot(
                    `Analyze CI/CD pipeline run #${run.runId} (${run.workflowName || run.eventType}) on branch ${run.branch} (${run.commitSha.slice(0, 7)}). Error category: ${run.aiErrorCategory || 'FAILED'}. Root cause: ${run.aiRootCause || effectiveLogs.slice(0, 500)}`
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-op-border bg-op-surface px-2.5 py-1 text-xs font-semibold text-op-muted hover:text-op-fg transition-colors"
              >
                Ask Copilot
              </button>
            </div>
          </div>

          {hasAiDiagnosis ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-500">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>How the error occurred</span>
                </div>
                <p className="leading-relaxed text-op-fg whitespace-pre-wrap">
                  <RichInlineText text={run.aiRootCause || ''} />
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-op-sage">
                  <Wrench className="h-3.5 w-3.5" />
                  <span>How to rectify it</span>
                </div>
                <p className="leading-relaxed text-op-fg whitespace-pre-wrap">
                  <RichInlineText text={run.aiRemediation || ''} />
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-op-muted">
              Click <strong>Analyze with AI</strong> to map this failure to root cause, rectification steps, and a notification.
            </p>
          )}
        </div>
      )}

      {/* Horizontal Job / Step Pipeline Rail */}
      {jobs.length > 0 && (
        <div className="bg-op-raised/40 px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-op-subtle mr-1">
                Jobs
              </span>
              {jobs.map((job, idx) => {
                const jFail = job.conclusion === 'failure' || job.conclusion === 'timed_out';
                const jPass = job.conclusion === 'success';
                const isExpanded = expandedJobIdx === idx;
                return (
                  <button
                    key={job.id ?? idx}
                    type="button"
                    onClick={() => setExpandedJobIdx(isExpanded ? null : idx)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      isExpanded
                        ? 'border-op-border-strong bg-op-surface text-op-fg'
                        : 'border-op-border bg-op-surface/70 text-op-muted hover:text-op-fg'
                    }`}
                  >
                    {jFail ? (
                      <XCircle className="h-3.5 w-3.5 text-rose-500" />
                    ) : jPass ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-op-sage" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    <span className="truncate max-w-[180px]">{job.name}</span>
                  </button>
                );
              })}
            </div>
            {run.htmlUrl && (
              <a
                href={run.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-op-sage hover:underline"
              >
                <span>GitHub Run</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          {expandedJobIdx !== null && jobs[expandedJobIdx]?.steps && jobs[expandedJobIdx].steps!.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {jobs[expandedJobIdx].steps!.map((step) => {
                const sFail = step.conclusion === 'failure' || step.conclusion === 'timed_out';
                const sPass = step.conclusion === 'success';
                return (
                  <span
                    key={step.number}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-mono ${
                      sFail
                        ? 'git-badge-fail font-semibold'
                        : sPass
                        ? 'border border-op-border bg-op-surface text-op-muted'
                        : 'git-badge-warn'
                    }`}
                  >
                    <span>{step.number}.</span>
                    <span>{step.name}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Terminal Toolbar & Section Tabs */}
      <div className="bg-op-raised/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 overflow-x-auto">
          <Terminal className="h-4 w-4 shrink-0 text-op-sage" />
          {sections.length > 1 ? (
            <div className="flex items-center gap-1">
              {sections.map((sec, idx) => (
                <button
                  key={`${sec.title}-${idx}`}
                  type="button"
                  onClick={() => setActiveSectionIdx(idx)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    activeSectionIdx === idx
                      ? 'bg-op-accent text-op-accent-fg'
                      : 'border border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                  }`}
                >
                  <span className="truncate max-w-[160px]">{sec.title}</span>
                  {sec.errorCount > 0 && (
                    <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[9px] font-bold text-white">
                      {sec.errorCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs font-semibold text-op-fg">Execution Console</span>
          )}
          {run.exitCode !== undefined && run.exitCode !== null && (
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                run.exitCode === 0 ? 'git-badge-pass' : 'git-badge-fail'
              }`}
            >
              exit {run.exitCode}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-muted" />
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search logs..."
              className="w-40 rounded-lg border border-op-border bg-op-input pl-8 pr-2.5 py-1 text-xs text-op-fg focus:border-op-border-strong focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setErrorsOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
              errorsOnly
                ? 'git-badge-fail'
                : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
            }`}
          >
            Errors Only
          </button>

          {effectiveLogs && (
            <button
              type="button"
              onClick={handleCopyLogs}
              className="inline-flex items-center gap-1 rounded-lg border border-op-border bg-op-surface px-2.5 py-1 text-xs font-medium text-op-muted hover:text-op-fg"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-op-sage" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Theme-Aware Terminal Output */}
      <div
        className={`git-console overflow-x-auto overflow-y-auto p-4 text-xs leading-relaxed ${
          compact ? 'max-h-[340px]' : 'max-h-[540px]'
        }`}
      >
        {!activeSection || filteredLines.length === 0 ? (
          <div className="py-10 text-center git-console-muted italic">
            {effectiveLogs
              ? 'No log lines match the current filter.'
              : 'No logs captured yet for this run. Click Sync GitHub Activity or connect a GitHub webhook with GITHUB_TOKEN.'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredLines.map((line, i) => {
              const isErr = ERROR_LINE_RE.test(line);
              const isWarn = !isErr && WARN_LINE_RE.test(line);
              const isGroup = line.includes('##[group]') || line.includes('##[endgroup]');
              return (
                <div
                  key={i}
                  className={`flex gap-3 rounded px-1.5 py-0.5 ${
                    isErr
                      ? 'git-console-err'
                      : isWarn
                      ? 'git-console-warn'
                      : isGroup
                      ? 'git-console-group'
                      : 'git-console-row'
                  }`}
                >
                  <span className="w-8 shrink-0 select-none text-right text-[10px] git-console-muted">
                    {i + 1}
                  </span>
                  <span className="whitespace-pre-wrap break-all">{line}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

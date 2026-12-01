import React, { useState } from 'react';
import { GitCommit, Play, RefreshCw, X, Box, Terminal, Layers, Copy, Check } from 'lucide-react';
import { TYPE_BY_KEY } from '../../lib/integrationTypes';
import { ingestUrl } from '../../lib/urls';
import type { ProjectIntegration, ProjectLogEntry } from '../../services/projectApi';
import { formatTime } from './logUtils';

export interface DockerPanelProps {
  integration: ProjectIntegration;
  container: string;
  onContainer: (c: string) => void;
}

export const DockerPanel: React.FC<DockerPanelProps> = ({ integration, container, onContainer }) => {
  const containers = typeof integration.config.containers === 'string'
    ? integration.config.containers.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-op-border bg-op-raised p-2.5 text-xs text-op-muted">
      <Box className="h-4 w-4 text-op-accent" />
      <span className="font-semibold text-op-fg">Docker Host:</span>
      <span className="font-mono text-op-fg">{String(integration.config.host || 'Engine API')}</span>

      {containers.length > 0 && (
        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-op-muted">Filter container:</span>
          <select
            value={container}
            onChange={(e) => onContainer(e.target.value)}
            className="rounded border border-op-border bg-op-surface px-2 py-1 text-op-fg"
          >
            <option value="">All Containers</option>
            {containers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

export interface KubernetesPanelProps {
  integration: ProjectIntegration;
  namespace: string;
  pod: string;
  onNamespace: (ns: string) => void;
  onPod: (pod: string) => void;
  snapshot: boolean;
}

export const KubernetesPanel: React.FC<KubernetesPanelProps> = ({
  integration,
  namespace,
  pod,
  onNamespace,
  onPod,
}) => {
  const configuredNs = String(integration.config.namespace || 'default');

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-op-border bg-op-raised p-2.5 text-xs">
      <Layers className="h-4 w-4 text-op-accent" />
      <span className="font-semibold text-op-fg">Cluster:</span>
      <span className="max-w-xs truncate font-mono text-op-muted">{String(integration.config.apiServer || '')}</span>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-op-muted">
          <span>Namespace:</span>
          <input
            type="text"
            placeholder={configuredNs}
            value={namespace}
            onChange={(e) => onNamespace(e.target.value)}
            className="w-28 rounded border border-op-border bg-op-surface px-2 py-1 font-mono text-xs text-op-fg placeholder:text-op-subtle"
          />
        </label>
        <label className="flex items-center gap-1 text-op-muted">
          <span>Pod:</span>
          <input
            type="text"
            placeholder="all pods"
            value={pod}
            onChange={(e) => onPod(e.target.value)}
            className="w-28 rounded border border-op-border bg-op-surface px-2 py-1 font-mono text-xs text-op-fg placeholder:text-op-subtle"
          />
        </label>
      </div>
    </div>
  );
};

export interface AppLogsPanelProps {
  integration: ProjectIntegration;
}

export const AppLogsPanel: React.FC<AppLogsPanelProps> = ({ integration }) => {
  const [copied, setCopied] = useState(false);
  const token = integration.ingestToken;

  const copyToken = () => {
    if (!token) return;
    navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-xl border border-op-border bg-op-raised p-3 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-op-accent" />
          <span className="font-semibold text-op-fg">HTTP Ingest Endpoint</span>
        </div>
        {token && (
          <button
            type="button"
            onClick={copyToken}
            className="flex items-center gap-1 rounded border border-op-border bg-op-surface px-2 py-1 font-medium text-op-fg shadow-op-sm hover:bg-op-raised"
          >
            {copied ? <Check className="h-3 w-3 text-op-sage" /> : <Copy className="h-3 w-3 text-op-muted" />}
            {copied ? 'Copied Token' : 'Copy Ingest Token'}
          </button>
        )}
      </div>
      <p className="mt-1 text-op-muted">
        Push JSON or NDJSON log lines to <code className="rounded bg-op-surface px-1 py-0.5 font-mono text-op-fg">{ingestUrl(integration.projectId)}</code> using Bearer token authorization.
      </p>
    </div>
  );
};

export interface GitTimelineProps {
  entries: ProjectLogEntry[];
  loading: boolean;
  integration: ProjectIntegration;
}

export const GitTimeline: React.FC<GitTimelineProps> = ({ entries, loading, integration }) => {
  const providerLabel = TYPE_BY_KEY[integration.provider]?.label ?? 'Git repository';

  if (loading) {
    return <div className="h-48 animate-pulse rounded-2xl bg-op-raised" />;
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border border-op-border bg-op-surface p-8 text-center text-sm text-op-muted shadow-op-sm">
        No git commit events recorded yet for {providerLabel}. Connect a webhook or wait for polling to capture commits and merge events.
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-op-border bg-op-surface p-4 shadow-op-sm">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-op-fg">
        <GitCommit className="h-4 w-4 text-op-accent" /> {providerLabel} Activity Timeline
      </h3>
      <div className="divide-y divide-op-border">
        {entries.map((e) => (
          <div key={e.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
            <div>
              <p className="font-medium text-op-fg">{e.message}</p>
              {e.metadata && Object.keys(e.metadata).length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2 font-mono text-[11px] text-op-muted">
                  {e.metadata.author && <span>by {e.metadata.author}</span>}
                  {e.metadata.commit && <span>#{e.metadata.commit.slice(0, 7)}</span>}
                  {e.metadata.ref && <span>branch: {e.metadata.ref}</span>}
                </div>
              )}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-op-subtle">{formatTime(e.timestamp)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export interface CicdRunsProps {
  integration: ProjectIntegration;
  entries: ProjectLogEntry[];
}

export const CicdRuns: React.FC<CicdRunsProps> = ({ entries }) => {
  return (
    <div className="space-y-3 rounded-2xl border border-op-border bg-op-surface p-4 shadow-op-sm">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-op-fg">
        <Play className="h-4 w-4 text-op-sage" /> CI/CD Pipeline Runs
      </h3>
      {entries.length === 0 ? (
        <p className="text-xs text-op-muted">No workflow or pipeline runs detected yet.</p>
      ) : (
        <div className="divide-y divide-op-border">
          {entries.map((e) => (
            <div key={e.id} className="flex items-center justify-between py-2 text-xs">
              <span className="font-medium text-op-fg">{e.message}</span>
              <span className="font-mono text-[11px] text-op-subtle">{formatTime(e.timestamp)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export interface SnapshotListProps {
  title: string;
  entries?: ProjectLogEntry[];
  loading: boolean;
  error?: unknown;
  onRefresh: () => void;
  onClose: () => void;
}

export const SnapshotList: React.FC<SnapshotListProps> = ({
  title,
  entries = [],
  loading,
  error,
  onRefresh,
  onClose,
}) => {
  return (
    <div className="space-y-3 rounded-2xl border border-op-border bg-op-surface p-4 shadow-op-sm">
      <div className="flex items-center justify-between border-b border-op-border pb-2.5">
        <h3 className="text-sm font-semibold text-op-fg">{title}</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            className="flex items-center gap-1 rounded p-1 text-op-muted hover:bg-op-raised hover:text-op-fg"
            title="Refresh snapshot"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 rounded p-1 text-op-muted hover:bg-op-raised hover:text-op-fg"
            title="Close snapshot"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-32 animate-pulse rounded bg-op-raised" />
      ) : error ? (
        <div className="text-xs text-rose-600 dark:text-rose-400">Failed to load snapshot.</div>
      ) : entries.length === 0 ? (
        <div className="text-xs text-op-muted">No logs found in this snapshot.</div>
      ) : (
        <div className="max-h-96 space-y-1 overflow-y-auto font-mono text-xs">
          {entries.map((e) => (
            <div key={e.id} className="flex items-start gap-2 py-0.5">
              <span className="select-none text-op-subtle">{formatTime(e.timestamp)}</span>
              <span className="text-op-fg">{e.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

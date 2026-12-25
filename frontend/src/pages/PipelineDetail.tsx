import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { pipelineOutcome } from '../lib/dashboardUtils';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { api } from '../services/api';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PipelineLogInspector } from '../components/git/PipelineLogInspector';
import { 
  ArrowLeft, RefreshCw, Terminal, GitPullRequest, GitBranch, GitCommit,
  Clock, AlertCircle, ExternalLink, Sparkles
} from 'lucide-react';

export const PipelineDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['pipeline-run', user?.id, Number(id)];
  const detail = useQuery({ queryKey: key, queryFn: () => api.getPipelineRun(Number(id)) });
  const output = useQuery({
    queryKey: ['pipeline-output', user?.id, Number(id)],
    queryFn: () => api.getPipelineRunLogs(Number(id)),
  });
  const { mutate: handleAnalyze, isPending: analyzing, isError: analysisFailed } = useMutation({
    mutationFn: api.analyzePipelineRun,
    onSuccess: (updated) => client.setQueryData(['pipeline-run', user?.id, updated.runId], updated),
  });
  const run = detail.data;
  const logs = output.data;
  const loading = detail.isLoading;
  const refreshing = detail.isRefetching || output.isRefetching;
  const refresh = () => { void detail.refetch(); void output.refetch(); };

  if (loading) {
    return (
      <SidebarLayout>
        <div className="flex h-full items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-op-accent"></div>
        </div>
      </SidebarLayout>
    );
  }

  if (!run) {
    return (
      <SidebarLayout>
        <div className="p-8 text-center text-op-muted">Unable to load this pipeline run. <button onClick={refresh} className="underline">Retry</button></div>
      </SidebarLayout>
    );
  }

  const outcome = pipelineOutcome(run);
  const isSuccess = outcome === 'success';
  const isFailed = outcome === 'failed';

  return (
    <SidebarLayout>
      <div className="p-8 max-w-[1400px] mx-auto space-y-8 animate-fade-in-up">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate('/pipelines')} className="p-2 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-op-fg">
                  {run.workflowName ? `${run.workflowName} ` : 'Pipeline '}#{run.runId}
                </h1>
                <Badge variant={isSuccess ? 'success' : isFailed ? 'error' : 'warning'}>{run.status}</Badge>
                {run.aiErrorCategory && (
                  <Badge variant="error">{run.aiErrorCategory}</Badge>
                )}
              </div>
              <p className="text-sm font-medium text-op-subtle mt-1 flex items-center gap-2">
                Triggered by <span className="text-op-fg">{run.author}</span> on {new Date(run.createdAt).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {isFailed && (
              <Button variant="secondary" onClick={() => handleAnalyze(run.runId)} isLoading={analyzing}>
                <Sparkles className="w-4 h-4 mr-2 text-rose-500" />
                {run.aiRootCause ? 'Re-analyze Error' : 'Analyze Error with AI'}
              </Button>
            )}
            <Button variant="secondary" onClick={refresh} isLoading={refreshing}>
              <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>
        </div>

        {(detail.isError || output.isError || analysisFailed) && (
          <div role="alert" className="text-sm text-rose-600">
            {detail.isError && 'Run details are out of date. '}
            {output.isError && 'Execution logs unavailable. '}
            {analysisFailed && 'Could not analyze this run.'}
          </div>
        )}

        {/* Overview Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Repository Info</span>
            <div className="flex items-center gap-2 text-op-fg font-medium">
              <GitPullRequest className="w-4 h-4 text-op-accent" />
              {run.repoUrl || 'Unknown Repository'}
            </div>
            <div className="flex items-center gap-2 text-sm text-op-subtle mt-2">
              <GitBranch className="w-4 h-4" /> {run.branch}
            </div>
          </Card>
          
          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Commit Detail</span>
            <div className="flex items-center gap-2 text-op-fg font-mono text-sm">
              <GitCommit className="w-4 h-4 text-op-accent" />
              {run.commitSha}
            </div>
            <div className="text-sm text-op-subtle mt-2 truncate" title={run.commitMessage}>
              "{run.commitMessage}"
            </div>
          </Card>

          <Card className="flex flex-col gap-2 relative overflow-hidden">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Execution Summary</span>
            <div className="flex items-center gap-2 text-op-fg font-medium">
              <Clock className="w-4 h-4 text-op-accent" />
              Duration: {run.durationMs != null ? `${(run.durationMs / 1000).toFixed(2)}s` : 'N/A'}
            </div>
            <div className="flex items-center gap-2 text-sm text-op-subtle mt-2">
              <Terminal className="w-4 h-4" /> Exit Code: {logs?.exitCode ?? run.exitCode ?? '—'}
            </div>
            {isFailed && (
              <div className="absolute top-0 right-0 w-16 h-16 bg-rose-500/10 rounded-bl-full flex items-start justify-end p-3">
                <AlertCircle className="w-5 h-5 text-rose-500" />
              </div>
            )}
          </Card>
        </div>

        {/* Links to Projects / Deployments / GitHub Activity */}
        <div className="flex flex-wrap gap-3">
          {run.project?.id && (
            <Link to={`/projects/${run.project.id}`}>
              <Button variant="secondary">
                <ExternalLink className="w-4 h-4 mr-2" /> Open Project
              </Button>
            </Link>
          )}
          {!(run.eventType?.toLowerCase().includes('gitlab') || run.eventType?.toLowerCase().includes('jenkins') || run.repoUrl?.toLowerCase().includes('gitlab')) && (
            <Link to={`/github?tab=actions&runId=${run.runId}`}>
              <Button variant="secondary">
                <GitBranch className="w-4 h-4 mr-2" /> Open in GitHub Activity
              </Button>
            </Link>
          )}
          <Link to="/deployments">
            <Button variant="secondary">
              <ExternalLink className="w-4 h-4 mr-2" /> Open Deployments
            </Button>
          </Link>
        </div>

        {/* AI Error Diagnosis, Jobs/Steps & Execution Logs */}
        <PipelineLogInspector
          key={run.runId}
          run={run}
          logsText={logs?.logs}
          onAnalyze={handleAnalyze}
          analyzing={analyzing}
        />

      </div>
    </SidebarLayout>
  );
};

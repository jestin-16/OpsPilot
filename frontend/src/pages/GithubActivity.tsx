import React, { useCallback, useEffect, useState } from 'react';
import { useProject } from '../context/ProjectContext';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type Project, type CommitLog, type PipelineRun, type Deployment } from '../services/api';
import { 
  GitCommit, RefreshCw, AlertCircle, X, CheckCircle, 
  GitBranch, Clock, User, ArrowRight, PlayCircle, Rocket
} from 'lucide-react';
import { errorMessage } from '../services/projectApi';
import { isSuccessfulDeployment } from '../lib/deployments';

export const GithubActivity: React.FC = () => {
  const [commits, setCommits] = useState<CommitLog[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRun[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const { currentProjectId } = useProject();
  const [projectId, setProjectId] = useState<number>(currentProjectId ?? -1);
  const [selectedCommit, setSelectedCommit] = useState<CommitLog | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [commitsData, projectsData, pipelinesData, deploymentsData] = await Promise.all([
        api.getCommits(projectId === -1 ? 'ALL' : projectId),
        api.getProjects().catch(() => []),
        api.getPipelineRuns().catch(() => []),
        api.getAllDeployments().catch(() => [])
      ]);
      setCommits(commitsData);
      
      setProjects((prev) => (prev.length === 0 ? projectsData : prev));
      setPipelines(pipelinesData);
      setDeployments(deploymentsData);
    } catch (err) {
      setError(errorMessage(err, 'Failed to load GitHub activity'));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSync = async () => {
    setSyncing(true);
    setWarning('');
    setSuccessMsg('');
    setError('');
    try {
      const res = await api.syncCommits(projectId === -1 ? 'ALL' : projectId);
      if (res.warning) {
        setWarning(`Synced ${res.synced_count} commits with warning: ${res.warning}`);
      } else {
        setSuccessMsg(`Successfully synced ${res.synced_count} commits.`);
      }
      loadData();
    } catch (err) {
      setError(errorMessage(err, 'Failed to sync commits'));
    } finally {
      setSyncing(false);
      setTimeout(() => { setWarning(''); setSuccessMsg(''); }, 8000);
    }
  };

  const getPipelineForCommit = (sha: string, projId?: number) => {
    return pipelines.find(p => p.commitSha === sha && (!projId || p.project?.id === projId));
  };

  const getDeploymentForCommit = (sha: string, projId?: number) => {
    const pipeline = getPipelineForCommit(sha, projId);
    if (!pipeline) return null;
    return deployments.find(d => 
      d.projectId === (projId || pipeline.project?.id) && 
      d.version === sha.substring(0, 7) // Simple heuristic, matching by tag/sha prefix
    );
  };

  return (
    <SidebarLayout>
      <div className="github-activity-page dashboard-page">
        
        {/* Main Content */}
        <div className={`github-activity-main ${selectedCommit ? 'has-selected-commit' : ''}`}>
          <header className="github-activity-header">
            <div className="github-activity-heading">
              <div className="github-activity-mark"><GitBranch className="h-5 w-5" /></div>
              <div>
                <div className="github-activity-eyebrow"><span /> Source control · Activity stream</div>
                <h1>GitHub Activity</h1>
                <p>Commit synchronization and end-to-end trace.</p>
              </div>

            </div>
            <div className="github-activity-actions">
              <label className="github-project-filter">
                <span>Project scope</span>
                <select 
                  value={projectId} 
                  onChange={(e) => setProjectId(Number(e.target.value))}
                  className="bg-op-raised border border-op-border text-op-fg text-sm rounded-xl px-3.5 py-2.5 outline-none focus:border-op-accent"
                >
                  <option value={-1}>All Projects</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.projectName}</option>
                  ))}
                </select>
              </label>

              <button
                onClick={handleSync}
                disabled={syncing}
                className="github-sync-button px-4 py-2.5 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync history'}
              </button>
            </div>
          </header>

          <div className="github-activity-content">
            {/* Alerts */}
            {error && (
              <div className="github-activity-alert mb-4 p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl flex items-center gap-3 text-rose-500 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {warning && (
              <div className="github-activity-alert mb-4 p-4 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-center gap-3 text-amber-500 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{warning}</span>
              </div>
            )}
            {successMsg && (
              <div className="github-activity-alert mb-4 p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center gap-3 text-emerald-500 text-sm">
                <CheckCircle className="w-5 h-5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

          <section className="github-history-panel">
            <div className="github-history-heading">
              <div>
                <span className="github-history-eyebrow">Repository signal</span>
                <h2>Commit history</h2>
                <p>Recent changes connected to their delivery lifecycle.</p>
              </div>
              <span className="github-commit-count"><GitCommit className="h-3.5 w-3.5" /> {commits.length} commits</span>
            </div>
            {loading ? (
              <div className="github-activity-loading"><span /><span>Loading commit history</span></div>
            ) : commits.length === 0 ? (
              <div className="github-empty-state">
                <div className="github-empty-art" aria-hidden="true">
                  <span className="github-empty-line" />
                  <span className="github-empty-node github-empty-node-start" />
                  <span className="github-empty-node github-empty-node-end" />
                  <GitCommit className="h-6 w-6" />
                </div>
                <span className="github-empty-kicker">Nothing in the stream yet</span>
                <h3>No commits found</h3>
                <p>Sync your repository history to see commits, pipeline runs, and deployments together.</p>
                <button type="button" onClick={handleSync} disabled={syncing} className="github-empty-action">
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing history...' : 'Sync repository history'}
                </button>
              </div>
            ) : (
              <div className="github-commit-list">
                {commits.map((commit, idx) => {
                  const pipeline = getPipelineForCommit(commit.commitSha, commit.projectId);
                  const isSelected = selectedCommit?.commitLogId === commit.commitLogId;
                  
                  return (
                    <div 
                      key={commit.commitLogId || idx} 
                      onClick={() => setSelectedCommit(commit)}
                      className={`github-commit-card p-4 rounded-xl border transition-all cursor-pointer ${
                        isSelected 
                          ? 'bg-op-raised border-op-accent' 
                          : 'bg-op-surface border-op-border hover:border-op-accent/50 hover:bg-op-raised/50'
                      }`}
                    >
                      <div className="flex justify-between items-start mb-3">
                        <div className="flex items-center gap-3">
                          <div className="bg-op-accent/10 text-op-accent p-2 rounded-lg">
                            <GitCommit className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="font-bold text-op-fg text-base">{commit.message}</div>
                            <div className="flex items-center gap-3 text-xs text-op-muted mt-1">
                              <span className="font-mono text-op-accent">{commit.commitSha.substring(0, 7)}</span>
                              <span>•</span>
                              <span className="flex items-center gap-1"><User className="w-3 h-3" /> {commit.author}</span>
                              <span>•</span>
                              <span className="flex items-center gap-1"><GitBranch className="w-3 h-3" /> {commit.branchName}</span>
                              <span>•</span>
                              <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {new Date(commit.timestamp).toLocaleString()}</span>
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-bold text-op-muted bg-op-raised px-3 py-1 rounded-full border border-op-border">
                          {commit.projectName}
                        </div>
                      </div>

                      {/* Visual Flow Indicator */}
                      {pipeline && (
                        <div className="mt-4 pt-4 border-t border-op-border flex items-center gap-4 text-xs font-bold text-op-muted">
                          <div className="flex items-center gap-2 text-op-accent">
                            <GitCommit className="w-4 h-4" /> Commit
                          </div>
                          <ArrowRight className="w-4 h-4 opacity-50" />
                          <div className={`flex items-center gap-2 ${pipeline.status === 'SUCCESS' ? 'text-emerald-700' : pipeline.status === 'FAILED' ? 'text-rose-700' : 'text-amber-700'}`}>
                            <PlayCircle className="w-4 h-4" /> Pipeline {pipeline.status}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          </div>
        </div>

        {/* Detail Sidebar */}
        <div className={`github-detail-panel fixed right-4 top-20 bottom-4 w-full max-w-[420px] bg-op-surface border border-op-border shadow-2xl transition-transform duration-300 transform ${selectedCommit ? 'translate-x-0' : 'translate-x-full'} overflow-y-auto z-20 flex flex-col text-op-fg`}>
          {selectedCommit && (() => {
            const pipeline = getPipelineForCommit(selectedCommit.commitSha, selectedCommit.projectId);
            const deployment = getDeploymentForCommit(selectedCommit.commitSha, selectedCommit.projectId);
            
            return (
              <>
                <div className="flex items-center justify-between p-5 border-b border-op-border sticky top-0 bg-op-surface z-10">
                  <h3 className="text-lg font-bold flex items-center gap-2">
                    <GitCommit className="w-5 h-5 text-op-accent" /> Commit Details
                  </h3>
                  <button onClick={() => setSelectedCommit(null)} className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
                    <X className="w-5 h-5" />
                  </button>
                </div>
                
                <div className="p-5 flex-1 space-y-8">
                  {/* Summary */}
                  <div>
                    <h4 className="font-bold text-lg mb-2">{selectedCommit.message}</h4>
                    <div className="flex flex-col gap-2 text-sm text-op-muted bg-op-raised p-4 rounded-xl border border-op-border">
                      <div className="flex justify-between"><span>SHA</span><span className="font-mono text-op-accent">{selectedCommit.commitSha}</span></div>
                      <div className="flex justify-between"><span>Project</span><span className="font-bold text-op-muted">{selectedCommit.projectName}</span></div>
                      <div className="flex justify-between"><span>Author</span><span>{selectedCommit.author}</span></div>
                      <div className="flex justify-between"><span>Branch</span><span>{selectedCommit.branchName}</span></div>
                      <div className="flex justify-between"><span>Date</span><span>{new Date(selectedCommit.timestamp).toLocaleString()}</span></div>
                    </div>
                  </div>

                  {/* Flow View */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-4">Lifecycle Trace</h4>
                    
                    <div className="relative pl-6 space-y-6">
                      <div className="absolute left-[11px] top-2 bottom-2 w-0.5 bg-op-border"></div>
                      
                      {/* Step 1: Commit */}
                      <div className="relative">
                        <div className="absolute -left-[29px] bg-op-accent w-5 h-5 rounded-full border-4 border-op-surface"></div>
                        <div className="font-bold text-sm text-op-accent">Code Committed</div>
                        <div className="text-xs text-op-muted">{new Date(selectedCommit.timestamp).toLocaleString()}</div>
                      </div>

                      {/* Step 2: Pipeline */}
                      {pipeline ? (
                        <div className="relative">
                          <div className={`absolute -left-[29px] w-5 h-5 rounded-full border-4 border-op-surface ${
                            pipeline.status === 'SUCCESS' ? 'bg-emerald-500' : pipeline.status === 'FAILED' ? 'bg-rose-500' : 'bg-amber-500'
                          }`}></div>
                          <div className="font-bold text-sm flex items-center gap-2">
                            <PlayCircle className="w-4 h-4" /> Pipeline Run #{pipeline.runId}
                          </div>
                          <div className="text-xs text-op-muted mt-1">{pipeline.status} • {pipeline.durationMs ? `${pipeline.durationMs}ms` : 'N/A'}</div>
                        </div>
                      ) : (
                        <div className="relative opacity-50">
                          <div className="absolute -left-[29px] bg-slate-600 w-5 h-5 rounded-full border-4 border-op-surface"></div>
                          <div className="font-bold text-sm text-op-muted">No Pipeline Run Found</div>
                        </div>
                      )}

                      {/* Step 3: Deployment */}
                      {deployment ? (
                        <div className="relative">
                          <div className={`absolute -left-[29px] w-5 h-5 rounded-full border-4 border-op-surface ${
                            isSuccessfulDeployment(deployment.status) ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}></div>
                          <div className="font-bold text-sm flex items-center gap-2">
                            <Rocket className="w-4 h-4" /> Deployment #{deployment.id}
                          </div>
                          <div className="text-xs text-op-muted mt-1">Environment: {deployment.environment}</div>
                          <div className="text-xs text-op-muted">Status: {deployment.status}</div>
                        </div>
                      ) : (
                        <div className="relative opacity-50">
                          <div className="absolute -left-[29px] bg-slate-600 w-5 h-5 rounded-full border-4 border-op-surface"></div>
                          <div className="font-bold text-sm text-op-muted">No Deployment Found</div>
                        </div>
                      )}

                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </div>

      </div>
    </SidebarLayout>
  );
};

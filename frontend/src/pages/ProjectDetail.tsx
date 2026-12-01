import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type Project, type Deployment, type PipelineRun, type CommitLog, type Incident } from '../services/api';
import type { ProjectIntegration } from '../services/projectApi';
import { deploymentStatusVariant } from '../lib/deployments';
import { FolderGit2, Rocket, FileText, Activity, Server, GitCommit, AlertTriangle, PlayCircle, Undo2, ChevronLeft } from 'lucide-react';
import { Badge } from '../components/Badge';

export const ProjectDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const projectId = Number(id);

  const [project, setProject] = useState<Project | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRun[]>([]);
  const [commits, setCommits] = useState<CommitLog[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [integrations, setIntegrations] = useState<ProjectIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('Overview');

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [proj, deps, runs, projCommits, projIncidents, projIntegrations] = await Promise.all([
          api.getProjectById(projectId).catch(() => null),
          api.getDeployments(projectId).catch(() => []),
          api.getPipelineRuns().catch(() => []),
          api.getCommits(projectId).catch(() => []),
          api.getIncidents(projectId).catch(() => []),
          api.getIntegrationsByProject(projectId).catch(() => [] as ProjectIntegration[])
        ]);

        if (proj) setProject(proj);
        setDeployments(deps);
        setPipelines(runs.filter(r => r.project?.id === projectId));
        setCommits(projCommits);
        setIncidents(projIncidents);
        setIntegrations(projIntegrations);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    if (projectId) fetchData();
  }, [projectId]);

  if (loading) {
    return (
      <SidebarLayout>
        <div className="flex justify-center py-20 text-op-muted animate-pulse">Loading project details...</div>
      </SidebarLayout>
    );
  }

  if (!project) {
    return (
      <SidebarLayout>
        <div className="flex justify-center py-20 text-rose-500">Project not found.</div>
      </SidebarLayout>
    );
  }

  const latestDeployment = deployments[0];
  const latestPipeline = pipelines[0];
  const latestCommit = commits[0];
  const activeIncidents = incidents.filter(i => i.status !== 'RESOLVED');

  const tabs = [
    'Overview', 'Deployments', 'Pipelines', 'Docker', 
    'Kubernetes', 'Logs', 'Monitoring', 'Commits', 'Incidents'
  ];

  return (
    <SidebarLayout>
      <div className="p-8 max-w-7xl mx-auto animate-fade-in-up">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <Link to="/projects" className="text-op-subtle hover:text-op-accent transition-colors">
                <ChevronLeft className="w-6 h-6" />
              </Link>
              <div className="w-10 h-10 rounded-xl bg-op-accent flex items-center justify-center text-op-accent-fg shadow-op-sm">
                <FolderGit2 className="w-5 h-5" />
              </div>
              <h1 className="text-3xl font-bold text-op-fg">{project.projectName}</h1>
              <Badge variant={project.status === 'Active' ? 'success' : 'neutral'}>{project.status}</Badge>
            </div>
            <p className="text-sm text-op-muted ml-12">{project.description}</p>
          </div>
          <div className="flex items-center gap-3">
            <button className="px-4 py-2 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-bold rounded-lg flex items-center gap-2 shadow-op-sm transition-colors">
              <PlayCircle className="w-4 h-4" /> Deploy
            </button>
            <button className="px-4 py-2 bg-op-surface border border-op-border hover:bg-op-raised text-op-fg text-sm font-bold rounded-lg flex items-center gap-2 transition-colors">
              <Undo2 className="w-4 h-4 text-rose-500" /> Rollback
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex overflow-x-auto border-b border-op-border mb-8 pb-px no-scrollbar">
          {tabs.map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-3 text-sm font-bold whitespace-nowrap border-b-2 transition-colors ${
                activeTab === tab 
                  ? 'border-op-accent text-op-accent' 
                  : 'border-transparent text-op-muted hover:text-op-fg hover:border-op-border-strong'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        {activeTab === 'Overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="col-span-2 space-y-6">
              {/* Project Meta */}
              <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-op-sm flex flex-col gap-4">
                <h3 className="font-bold text-op-fg text-lg border-b border-op-border pb-2">Project Details</h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-op-muted block mb-1">Repository</span>
                    <a href={project.repositoryUrl} target="_blank" rel="noreferrer" className="text-op-accent hover:underline font-medium break-all">
                      {project.repositoryUrl}
                    </a>
                  </div>
                  <div>
                    <span className="text-op-muted block mb-1">Owner</span>
                    <span className="font-medium text-op-fg">{project.ownerName} ({project.ownerEmail})</span>
                  </div>
                  <div>
                    <span className="text-op-muted block mb-1">Created At</span>
                    <span className="text-op-fg font-medium">{new Date(project.createdAt).toLocaleDateString()}</span>
                  </div>
                  <div>
                    <span className="text-op-muted block mb-1">Health Status</span>
                    <span className="flex items-center gap-2 font-bold text-op-sage"><span className="w-2 h-2 rounded-full bg-op-sage animate-pulse" /> Healthy</span>
                  </div>
                </div>
              </div>

              {/* Quick Actions Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Link to="/pipelines" className="bg-op-surface border border-op-border rounded-xl p-4 shadow-op-sm hover:border-op-border-strong transition-colors flex items-center justify-between group">
                  <div className="flex items-center gap-3">
                    <Rocket className="w-5 h-5 text-op-accent" />
                    <span className="font-bold text-op-fg group-hover:text-op-accent">View Pipeline</span>
                  </div>
                </Link>
                <Link to={`/projects/${project.id}/logs`} className="bg-op-surface border border-op-border rounded-xl p-4 shadow-op-sm hover:border-op-border-strong transition-colors flex items-center justify-between group">
                  <div className="flex items-center gap-3">
                    <FileText className="w-5 h-5 text-op-accent" />
                    <span className="font-bold text-op-fg group-hover:text-op-accent">View Logs</span>
                  </div>
                </Link>
                <Link to="/kubernetes" className="bg-op-surface border border-op-border rounded-xl p-4 shadow-op-sm hover:border-op-border-strong transition-colors flex items-center justify-between group">
                  <div className="flex items-center gap-3">
                    <Server className="w-5 h-5 text-op-accent" />
                    <span className="font-bold text-op-fg group-hover:text-op-accent">View Kubernetes</span>
                  </div>
                </Link>
                <Link to={`/projects/${project.id}/integrations`} className="bg-op-surface border border-op-border rounded-xl p-4 shadow-op-sm hover:border-op-border-strong transition-colors flex items-center justify-between group">
                  <div className="flex items-center gap-3">
                    <Server className="w-5 h-5 text-op-accent" />
                    <span className="font-bold text-op-fg group-hover:text-op-accent">Manage Integrations</span>
                  </div>
                </Link>
              </div>
            </div>

            <div className="space-y-6">
              {/* Summary Stats */}
              <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-op-sm flex flex-col gap-4">
                <h3 className="font-bold text-op-fg text-lg border-b border-op-border pb-2">Status Summary</h3>
                <div className="space-y-4 text-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-op-muted flex items-center gap-2"><GitCommit className="w-4 h-4"/> Latest Commit</span>
                    <span className="font-mono bg-op-raised border border-op-border px-2 py-0.5 rounded text-op-fg">{latestCommit ? latestCommit.commitSha.substring(0,7) : 'None'}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-op-muted flex items-center gap-2"><Rocket className="w-4 h-4"/> Latest Deployment</span>
                    {latestDeployment ? (
                      <Badge variant={deploymentStatusVariant(latestDeployment.status)}>{latestDeployment.version} · {latestDeployment.status}</Badge>
                    ) : <span className="text-op-subtle">None</span>}
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-op-muted flex items-center gap-2"><Activity className="w-4 h-4"/> Pipeline Status</span>
                    {latestPipeline ? (
                      <Badge variant={latestPipeline.status === 'SUCCESS' ? 'success' : latestPipeline.status === 'FAILED' ? 'error' : 'neutral'}>{latestPipeline.status}</Badge>
                    ) : <span className="text-op-subtle">None</span>}
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-op-muted flex items-center gap-2"><Server className="w-4 h-4"/> Connected Integrations</span>
                    <span className="font-bold text-op-fg">
                      {integrations.filter(i => i.status === 'CONNECTED').length} / {integrations.length}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-op-muted flex items-center gap-2"><AlertTriangle className="w-4 h-4"/> Error Count</span>
                    <span className="font-bold text-rose-500">{activeIncidents.length}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Other Tabs (Placeholder for simplicity, reusing existing views is ideal but we map to lists here) */}
        {activeTab !== 'Overview' && (
          <div className="bg-op-surface border border-op-border rounded-xl p-8 shadow-op-sm text-center">
            <h3 className="text-lg font-bold text-op-fg mb-2">{activeTab}</h3>
            <p className="text-op-muted mb-4">View {activeTab.toLowerCase()} related to {project.projectName}.</p>
            <Link to={`/${activeTab.toLowerCase()}`} className="text-op-accent font-bold hover:underline">
              Go to full {activeTab} view &rarr;
            </Link>
          </div>
        )}
      </div>
    </SidebarLayout>
  );
};

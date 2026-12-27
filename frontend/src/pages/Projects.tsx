import { DeploymentRisk } from '../components/DeploymentRisk';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { CreateProjectModal } from '../components/project/CreateProjectModal';
import { useAuth } from '../context/AuthContext';
import { api, type Project, type Deployment, type DeploymentStatus } from '../services/api';
import { DEPLOYMENT_SOURCE_LABEL, deployedBy, deploymentStatusVariant } from '../lib/deployments';
import { Badge } from '../components/Badge';
import { FolderGit2, Plus, Rocket, Trash2, ExternalLink, AlertCircle, Play, Globe, FileText, XCircle, Activity, TriangleAlert } from 'lucide-react';
import { errorMessage } from '../services/projectApi';
import { DeploymentFormSchema, DeploymentCheckSchema, validationMessage } from '../lib/formValidation';

export const Projects: React.FC = () => {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Deployments dialog state (records deployments; OpsPilot does not run them)
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [version, setVersion] = useState('v1.0.0');
  const [environment, setEnvironment] = useState('Production');
  const [service, setService] = useState('');
  const [deploymentStatus, setDeploymentStatus] = useState<DeploymentStatus>('Succeeded');
  const [triggering, setTriggering] = useState(false);
  const [deploymentError, setDeploymentError] = useState('');
  const [savingCheck, setSavingCheck] = useState(false);
  const [checkMessage, setCheckMessage] = useState('');
  const [checkError, setCheckError] = useState('');
  const [projectPendingDeletion, setProjectPendingDeletion] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [creating, setCreating] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();

  const fetchProjects = async () => {
    try {
      const data = await api.getProjects();
      setProjects(data);
    } catch (err) {
      setError(errorMessage(err, 'Failed to fetch projects'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProjects();
  }, []);

  // The sidebar's "Add Project" link arrives as /projects?create=1
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setCreating(true);
      const next = new URLSearchParams(searchParams);
      next.delete('create');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleDeleteProject = async () => {
    if (!projectPendingDeletion || deletingProject) return;
    setDeletingProject(true);
    setDeleteError('');
    try {
      await api.deleteProject(projectPendingDeletion.id);
      await fetchProjects();
      setProjectPendingDeletion(null);
    } catch (err) {
      setDeleteError(errorMessage(err, 'Failed to delete project'));
    } finally {
      setDeletingProject(false);
    }
  };

  const openDeployModal = async (project: Project) => {
    setDeploymentError('');
    setCheckError('');
    setCheckMessage('');
    setService('');
    setDeployments([]);
    setSelectedProject(project);
    try {
      const history = await api.getDeployments(project.id);
      setDeployments(history);
    } catch (err) {
      setDeploymentError(errorMessage(err, 'Failed to load deployment history'));
    }
  };

  const handleSaveRiskCheck = async () => {
    if (!selectedProject || savingCheck || triggering) return;
    const trimmedService = service.trim();
    const result = DeploymentCheckSchema.safeParse({
      version,
      environment,
      ...(trimmedService ? { service: trimmedService } : {}),
    });
    if (!result.success) {
      setDeploymentError('');
      setCheckMessage('');
      setCheckError(validationMessage(result.error));
      return;
    }
    setDeploymentError('');
    setCheckError('');
    setCheckMessage('');
    setSavingCheck(true);
    try {
      const saved = await api.saveDeploymentRiskCheck(selectedProject.id, result.data);
      const scopeLabel = saved.service ? `${saved.environment} · ${saved.service}` : saved.environment;
      const scoreLabel = saved.level === 'Incomplete' ? saved.level : `${saved.level} · ${saved.score}/100`;
      setCheckMessage(`Saved pre-deploy check for ${saved.version} (${scopeLabel}): ${scoreLabel}.`);
    } catch (err) {
      setCheckError(errorMessage(err, 'Failed to save pre-deploy check'));
    } finally {
      setSavingCheck(false);
    }
  };

  const handleTriggerDeployment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || triggering || savingCheck) return;
    const trimmedService = service.trim();
    const result = DeploymentFormSchema.safeParse({
      version,
      environment,
      status: deploymentStatus,
      ...(trimmedService ? { service: trimmedService } : {}),
    });
    if (!result.success) { setCheckError(''); setDeploymentError(validationMessage(result.error)); return; }
    setDeploymentError('');
    setCheckError('');
    setTriggering(true);
    try {
      await api.recordDeployment(selectedProject.id, result.data);
      const updatedHistory = await api.getDeployments(selectedProject.id);
      setDeployments(updatedHistory);
      setCheckMessage('');
    } catch (err) {
      setDeploymentError(errorMessage(err, 'Failed to record deployment'));
    } finally {
      setTriggering(false);
    }
  };

  const canEdit = (ownerId: number) => {
    if (!user) return false;
    const isOwner = user.id === ownerId;
    const isAdmin = user.roles.includes('ADMIN') || user.roles.includes('Admin');
    return isOwner || isAdmin;
  };

  return (
    <SidebarLayout>
      <div className="p-8 max-w-[1500px] mx-auto space-y-8 animate-fade-in-up">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-center gap-4">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-op-accent flex items-center justify-center text-op-accent-fg shadow-op-sm">
                <FolderGit2 className="w-5 h-5" />
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-op-fg">Projects & Deployments</h1>
            </div>
            <p className="text-sm font-medium text-op-muted mt-2">
              Manage your microservices, trigger pipelines, and inspect active deployment status
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="px-5 py-2.5 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-bold rounded-xl transition-all cursor-pointer flex items-center gap-2 shadow-op-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Create Project</span>
          </button>
        </div>

        {error && (
          <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-lg flex items-center gap-3 text-rose-700 dark:text-rose-300 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Projects Grid */}
        {loading ? (
          <div className="text-center py-16 text-op-subtle font-medium text-sm animate-pulse">Loading projects...</div>
        ) : projects.length === 0 ? (
          <div className="text-center py-16 border-2 border-dashed border-op-border rounded-xl bg-op-raised/50">
            <FolderGit2 className="w-10 h-10 text-op-subtle mx-auto mb-3" />
            <h3 className="text-sm font-bold text-op-fg">No projects registered yet</h3>
            <p className="text-xs font-medium text-op-muted mt-1">Create a project, then connect Docker, Kubernetes, Git, CI/CD and app logs to watch them in one place.</p>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mt-4 px-4 py-2 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-bold rounded-xl shadow-op-sm transition-colors inline-block cursor-pointer"
            >
              Create Project
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 @min-[670px]:grid-cols-2 @min-[1050px]:grid-cols-3 gap-8">
            {projects.map((project) => (
              <div
                key={project.id}
                className="op-card bg-op-surface border border-op-border rounded-[20px] p-6 hover:border-op-border-strong transition-colors duration-200 flex flex-col justify-between group shadow-op-sm"
              >
                <div>
                  <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
                    <Link to={`/projects/${project.id}`}>
                      <h3 className="text-lg font-bold text-op-fg truncate group-hover:text-op-accent hover:underline transition-colors">{project.projectName}</h3>
                    </Link>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {project.environment && (
                        <span className="px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-op-raised text-op-muted border border-op-border">{project.environment}</span>
                      )}
                      <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                        {project.status}
                      </span>
                    </span>
                  </div>
                  <p className="text-sm text-op-muted mb-5 font-medium line-clamp-2 leading-relaxed min-h-[2.75rem]">{project.description || 'No description provided'}</p>
                  
                  <div className="text-[11px] font-bold text-op-muted flex flex-col gap-2.5 mb-6 bg-op-raised/70 p-4 rounded-xl border border-op-border overflow-hidden">
                    <div className="flex items-center gap-2 min-w-0">
                      <ExternalLink className="w-3.5 h-3.5 text-op-accent shrink-0" />
                      <a
                        href={project.repositoryUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={project.repositoryUrl}
                        className="hover:text-op-accent hover:underline transition-colors truncate block flex-1 min-w-0"
                      >
                        {project.repositoryUrl}
                      </a>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-4 h-4 rounded-full bg-op-accent flex items-center justify-center text-op-accent-fg text-[8px] shrink-0">
                        {(project.ownerName || 'U').charAt(0)}
                      </div>
                      <span className="truncate min-w-0" title={`Owner: ${project.ownerName} (${project.ownerEmail})`}>
                        Owner: {project.ownerName} ({project.ownerEmail})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-5 border-t border-op-border">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      onClick={() => openDeployModal(project)}
                      className="flex-1 px-4 py-2.5 bg-op-accent/10 hover:bg-op-accent text-op-accent hover:text-op-accent-fg text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Rocket className="w-4 h-4" />
                      <span>Deployments</span>
                    </button>

                    {project.repositoryUrl && (
                      <a
                        href={project.repositoryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 px-4 py-2.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                      >
                        <Globe className="w-4 h-4" />
                        <span>Repository</span>
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <Link
                      to={`/projects/${project.id}/logs`}
                      className="flex-1 px-4 py-2.5 bg-op-surface border border-op-border hover:border-op-accent/40 hover:bg-op-raised text-op-muted hover:text-op-accent text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <FileText className="w-4 h-4 text-op-accent" />
                      <span>Logs</span>
                    </Link>

                    <Link
                      to={`/projects/${project.id}/integrations`}
                      className="flex-1 px-4 py-2.5 bg-op-surface border border-op-border hover:border-op-border-strong hover:bg-op-raised text-op-muted hover:text-op-fg text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Activity className="w-4 h-4 text-op-accent" />
                      <span>Integrations</span>
                    </Link>

                    {canEdit(project.ownerId) && (
                      <button
                        type="button"
                        onClick={() => { setDeleteError(''); setProjectPendingDeletion(project); }}
                        title="Delete project"
                        aria-label={`Delete project ${project.projectName}`}
                        className="p-2.5 text-op-subtle hover:text-rose-600 hover:bg-rose-500/10 transition-colors cursor-pointer rounded-xl border border-transparent hover:border-rose-500/30"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Delete Project Confirmation */}
        {projectPendingDeletion && createPortal(
          <div
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-project-title"
            aria-describedby="delete-project-description"
          >
            <div className="w-full max-w-md overflow-hidden rounded-3xl border border-op-border bg-op-surface shadow-op-lg">
              <div className="p-6 sm:p-7">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                    <TriangleAlert className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-rose-600 dark:text-rose-400">Permanent action</p>
                    <h2 id="delete-project-title" className="mt-1 text-xl font-bold text-op-fg">Delete project?</h2>
                    <p id="delete-project-description" className="mt-3 text-sm leading-6 text-op-muted">
                      You are about to permanently delete <span className="font-bold text-op-fg">{projectPendingDeletion.projectName}</span>, including its deployment history and linked resources.
                    </p>
                    {deleteError && <p role="alert" className="mt-3 text-xs font-semibold text-rose-600 dark:text-rose-400">{deleteError}</p>}
                  </div>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-3 border-t border-op-border bg-op-raised px-6 py-5 sm:flex-row sm:justify-end sm:px-7">
                <button
                  type="button"
                  onClick={() => setProjectPendingDeletion(null)}
                  disabled={deletingProject}
                  className="rounded-xl border border-op-border bg-op-surface px-4 py-2.5 text-sm font-bold text-op-fg transition hover:bg-op-raised disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Keep project
                </button>
                <button
                  type="button"
                  onClick={handleDeleteProject}
                  disabled={deletingProject}
                  className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white shadow-op-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {deletingProject ? 'Deleting…' : 'Delete permanently'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

        {/* Deployments dialog */}
        {selectedProject && createPortal(
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="deployments-dialog-title">
            <div className="fixed inset-0 bg-black/60 backdrop-blur-md" onClick={() => setSelectedProject(null)} aria-hidden="true" />
            <div className="relative z-10 glass-panel rounded-3xl max-w-2xl w-full p-8 shadow-op-lg space-y-6 max-h-[90vh] overflow-y-auto animate-fade-in-up border border-op-border bg-op-surface">
              <div className="flex justify-between items-center border-b border-op-border pb-4">
                <div>
                  <h3 id="deployments-dialog-title" className="text-xl font-bold text-op-fg">
                    Deployments of <span className="text-op-accent">{selectedProject.projectName}</span>
                  </h3>
                  <span className="text-sm font-medium text-op-muted mt-1 block">
                    OpsPilot records deployments; it doesn't run them. Deployments made through GitHub environments are
                    captured automatically by a Git integration. Other CI systems can report them with an App Logs
                    integration's ingest token: POST /api/v1/ingest/{selectedProject.id}/deployments. Or record one here.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedProject(null)}
                  aria-label="Close dialog"
                  className="text-op-subtle hover:text-op-fg transition-colors cursor-pointer p-1 rounded-lg hover:bg-op-raised"
                >
                  <XCircle className="w-6 h-6" />
                </button>
              </div>

              <section className="space-y-2 rounded-xl border border-op-border bg-op-surface p-4">
                <h3 className="font-semibold">Release risk assessment</h3>
                <DeploymentRisk key={selectedProject.id + ':' + environment + ':' + service.trim() + ':' + deployments.length}
                  project={selectedProject.id} environment={environment} service={service} />
              </section>

              {/* Trigger Form */}
              <form onSubmit={handleTriggerDeployment} noValidate className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end bg-op-raised p-6 rounded-2xl border border-op-border">
                {(deploymentError || checkError) && (
                  <p role="alert" className="sm:col-span-4 text-sm font-semibold text-rose-600 dark:text-rose-400">
                    {deploymentError || checkError}
                  </p>
                )}
                {checkMessage && (
                  <p role="status" className="sm:col-span-4 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                    {checkMessage}
                  </p>
                )}
                <div>
                  <label className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2 ml-1">
                    Environment
                  </label>
                  <select
                    value={environment}
                    onChange={(e) => { setEnvironment(e.target.value); setCheckMessage(''); setCheckError(''); }}
                    className="w-full px-4 py-3 bg-op-surface border border-op-border rounded-xl text-op-fg font-medium text-sm focus:outline-none focus:border-op-accent focus:ring-2 focus:ring-op-accent/20"
                  >
                    <option value="Production">Production</option>
                    <option value="Staging">Staging</option>
                    <option value="QA">QA</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2 ml-1">
                    Version Tag
                  </label>
                  <input
                    type="text"
                    required
                    value={version}
                    onChange={(e) => { setVersion(e.target.value); setCheckMessage(''); setCheckError(''); }}
                    placeholder="v1.0.0"
                    className="w-full px-4 py-3 bg-op-surface border border-op-border rounded-xl text-op-fg font-medium text-sm focus:outline-none focus:border-op-accent focus:ring-2 focus:ring-op-accent/20"
                  />
                </div>

                <div>
                  <label htmlFor="deployment-service" className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2 ml-1">
                    Service (optional)
                  </label>
                  <input
                    id="deployment-service"
                    type="text"
                    list="project-deployment-services"
                    value={service}
                    onChange={(e) => { setService(e.target.value); setCheckMessage(''); setCheckError(''); }}
                    placeholder="e.g. payments-api"
                    className="w-full px-4 py-3 bg-op-surface border border-op-border rounded-xl text-op-fg font-medium text-sm focus:outline-none focus:border-op-accent focus:ring-2 focus:ring-op-accent/20"
                  />
                  <datalist id="project-deployment-services">
                    {[...new Set(deployments.map((d) => d.service).filter((s): s is string => Boolean(s)))].map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2 ml-1">
                    Outcome
                  </label>
                  <select
                    value={deploymentStatus}
                    onChange={(e) => setDeploymentStatus(e.target.value as DeploymentStatus)}
                    className="w-full px-4 py-3 bg-op-surface border border-op-border rounded-xl text-op-fg font-medium text-sm focus:outline-none focus:border-op-accent focus:ring-2 focus:ring-op-accent/20"
                  >
                    <option value="Succeeded">Succeeded</option>
                    <option value="Failed">Failed</option>
                    <option value="In progress">In progress</option>
                  </select>
                </div>

                <div className="sm:col-span-4 flex flex-wrap items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={handleSaveRiskCheck}
                    disabled={savingCheck || triggering}
                    className="px-4 py-3 rounded-xl border border-op-border bg-op-surface hover:bg-op-raised text-op-fg font-bold text-sm cursor-pointer disabled:opacity-50 transition-colors h-[46px]"
                  >
                    {savingCheck ? 'Saving check…' : 'Save pre-deploy check'}
                  </button>
                  <button
                    type="submit"
                    disabled={triggering || savingCheck}
                    className="px-5 py-3 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg font-bold text-sm rounded-xl shadow-op-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors h-[46px]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{triggering ? 'Recording...' : 'Record deployment'}</span>
                  </button>
                </div>
              </form>

              {/* Deployment History Table */}
              <div className="space-y-4 pt-4 border-t border-op-border">
                <h4 className="text-sm font-bold text-op-fg flex items-center justify-between">
                  <span>Deployment History</span>
                  <span className="bg-op-raised text-op-muted border border-op-border px-2.5 py-1 rounded-lg text-xs">{deployments.length} Records</span>
                </h4>
                {deployments.length === 0 ? (
                  <div className="text-center py-10 text-sm font-medium text-op-muted border-2 border-dashed border-op-border rounded-xl bg-op-raised/50">
                    No deployments recorded for this project yet.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto border border-op-border rounded-xl">
                    <table className="w-full text-left text-sm text-op-fg">
                      <thead className="bg-op-raised text-op-muted uppercase text-xs font-bold tracking-wider border-b border-op-border sticky top-0 z-10">
                        <tr>
                          <th className="py-3 px-5">Version</th>
                          <th className="py-3 px-5">Service</th>
                          <th className="py-3 px-5">Env</th>
                          <th className="py-3 px-5">Status</th>
                          <th className="py-3 px-5">Deployed By</th>
                          <th className="py-3 px-5">Source</th>
                          <th className="py-3 px-5 text-right">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-op-border bg-op-surface">
                        {deployments.map((d) => (
                          <tr key={d.id} className="hover:bg-op-raised/60 transition-colors">
                            <td className="py-3 px-5 font-mono text-op-accent font-bold text-xs">{d.version}</td>
                            <td className="py-3 px-5 font-mono text-op-muted text-xs">{d.service || '—'}</td>
                            <td className="py-3 px-5 font-semibold text-op-fg text-xs">{d.environment}</td>
                            <td className="py-3 px-5">
                              <Badge variant={deploymentStatusVariant(d.status)}>{d.status}</Badge>
                            </td>
                            <td className="py-3 px-5 font-medium text-op-muted text-xs">{deployedBy(d)}</td>
                            <td className="py-3 px-5 text-xs text-op-muted">{DEPLOYMENT_SOURCE_LABEL[d.source]}</td>
                            <td className="py-3 px-5 text-op-subtle font-mono text-xs text-right">
                              {new Date(d.deployedAt).toLocaleString(undefined, {
                                month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                              })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
      <CreateProjectModal isOpen={creating} onClose={() => setCreating(false)} />
    </SidebarLayout>
  );
};

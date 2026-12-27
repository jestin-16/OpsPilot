import { useSearchParams } from 'react-router-dom';
import { IncidentInvestigations } from '../components/IncidentInvestigations';
import { GuidedRemediation } from '../components/GuidedRemediation';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { useProject } from '../context/ProjectContext';
import { api, type Project, type Incident } from '../services/api';
import { 
  AlertTriangle, ShieldAlert, AlertOctagon, Info,
  Plus, CheckCircle, RefreshCw, X, PlayCircle, Rocket, Sparkles
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../services/projectApi';
import { IncidentFormSchema, validationMessage } from '../lib/formValidation';
import { openAiCopilot } from '../lib/copilotEvents';

export const IncidentManagement: React.FC = () => {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [revision, setRevision] = useState(0);
  const loadData = useCallback(() => setRevision(value => value + 1), []);
  
  const { currentProjectId } = useProject();
  const [params, setParams] = useSearchParams();
  const rawProjectParam = params.get('project');
  const projectId = Number(rawProjectParam) || currentProjectId || -1;
  const section = params.get('section');
  const selectedIncident = incidents.find(row => row.id === Number(params.get('incident')) &&
    (projectId === -1 || row.project?.id === projectId) &&
    (rawProjectParam == null || row.project?.id === Number(rawProjectParam)));
  const remediationHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusedRemediationKeyRef = useRef<string | null>(null);
  const selectIncident = (incident?: Incident) => {
    setStatusError('');
    const next = new URLSearchParams(params);
    next.delete('section');
    if (incident) next.set('incident', String(incident.id));
    else next.delete('incident');
    setParams(next, { replace: true });
  };

  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const [newIncident, setNewIncident] = useState({
    title: '', description: '', severity: 'MEDIUM', projectId: -1, affectedService: ''
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    Promise.allSettled([api.getIncidents(projectId), api.getProjects()]).then(([rows, options]) => {
      if (!active) return;
      setIncidents(rows.status === 'fulfilled' ? rows.value : []);
      setProjects(options.status === 'fulfilled' ? options.value : []);
      if (rows.status === 'rejected') setLoadError(errorMessage(rows.reason, 'Failed to load incidents'));
      else if (options.status === 'rejected') setLoadError('Project list unavailable. Refresh to try again.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [projectId, revision]);

  useEffect(() => {
    if (section !== 'remediation') {
      focusedRemediationKeyRef.current = null;
      return;
    }
    if (loading || !selectedIncident || !selectedIncident.project) return;
    const focusKey = `${selectedIncident.project.id}:${selectedIncident.id}:${section}`;
    if (focusedRemediationKeyRef.current === focusKey) return;
    const heading = remediationHeadingRef.current ?? document.getElementById('guided-remediation-heading');
    if (!heading) return;
    focusedRemediationKeyRef.current = focusKey;
    const prefersReducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    heading.focus?.({ preventScroll: true });
    heading.scrollIntoView?.({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
  }, [loading, section, selectedIncident]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const result = IncidentFormSchema.safeParse(newIncident);
    if (!result.success) { setCreateError(validationMessage(result.error)); return; }
    if (!projects.some(project => project.id === result.data.projectId)) { setCreateError('Select an available project'); return; }
    setCreateError('');
    setCreating(true);
    try {
      await api.createIncident(result.data);
      setIsCreating(false);
      setNewIncident({ title: '', description: '', severity: 'MEDIUM', projectId: projects[0]?.id || -1, affectedService: '' });
      loadData();
    } catch (err) {
      setCreateError(errorMessage(err, 'Failed to report incident'));
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateStatus = async (id: number, status: string) => {
    if (updating) return;
    setUpdating(true);
    setStatusError('');
    try {
      await api.updateIncidentStatus(id, status);
      loadData();
    } catch (err) {
      setStatusError(errorMessage(err, 'Unable to update incident status'));
    } finally {
      setUpdating(false);
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch(severity) {
      case 'CRITICAL': return <AlertOctagon className="w-5 h-5 text-rose-500" />;
      case 'HIGH': return <ShieldAlert className="w-5 h-5 text-orange-500" />;
      case 'MEDIUM': return <AlertTriangle className="w-5 h-5 text-amber-500" />;
      default: return <Info className="w-5 h-5 text-blue-500" />;
    }
  };
  
  const getStatusColor = (status: string) => {
    switch(status) {
      case 'OPEN': return 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/30';
      case 'INVESTIGATING': return 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30';
      case 'MITIGATED': return 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30';
      case 'RESOLVED': return 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
      default: return 'bg-slate-500/20 text-op-muted border-slate-500/30';
    }
  };

  useEffect(() => {
    if (!selectedIncident && !isCreating) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isCreating) {
        setIsCreating(false);
      } else if (selectedIncident) {
        setStatusError('');
        const next = new URLSearchParams(params);
        next.delete('section');
        next.delete('incident');
        setParams(next, { replace: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIncident, isCreating, params, setParams]);

  return (
    <SidebarLayout>
      <div className="flex w-full rounded-2xl border border-op-border bg-op-surface relative">
        <div className={`flex flex-col min-w-0 flex-1 rounded-2xl overflow-hidden transition-all duration-300 ${selectedIncident ? '@min-[1120px]:pr-[400px]' : ''}`}>
          
          <div className="p-4 sm:p-6 border-b border-op-border">
            <div className="flex flex-wrap gap-4 justify-between items-center">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-op-fg flex items-center gap-3">
                  <AlertTriangle className="w-6 h-6 text-rose-500" /> Incident Management
                </h1>
                <p className="text-sm font-medium text-op-muted mt-1">
                  Track, investigate, and resolve system anomalies.
                </p>
              </div>
              
              <div className="flex max-w-full flex-wrap items-center gap-2">
                <select 
                  value={projectId} 
                  onChange={(e) => setParams({project: e.target.value})}
                  className="bg-op-raised border border-op-border text-op-fg text-sm rounded-lg px-4 py-2 outline-none focus:border-op-accent"
                >
                  <option value={-1}>All Projects</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.projectName}</option>
                  ))}
                </select>

                <button
                  onClick={loadData}
                  className="p-2 bg-op-raised hover:bg-op-accent/20 hover:text-op-accent text-op-muted rounded-lg transition-colors border border-op-border"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>

                <button
                  onClick={() => {
                    setCreateError('');
                    setNewIncident(prev => ({ ...prev, projectId: projectId === -1 ? projects[0]?.id ?? -1 : projectId }));
                    setIsCreating(true);
                  }}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold rounded-lg transition-colors flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Report Incident
                </button>
              </div>
            </div>
          </div>

          <div className="min-w-0 overflow-auto p-4 sm:p-6">
            {loadError && <p role="alert" className="p-4 text-sm text-rose-600">{loadError}</p>}
            {loading ? (
              <div className="flex justify-center py-20 text-op-muted">Loading incidents...</div>
            ) : incidents.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-op-muted bg-op-raised/30 rounded-xl border border-op-border border-dashed">
                <CheckCircle className="w-12 h-12 text-emerald-500 mb-4 opacity-50" />
                <p>No incidents reported. All systems go.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {incidents.map((incident) => (
                  <div 
                    key={incident.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectIncident(incident)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selectIncident(incident);
                      }
                    }}
                    className={`p-5 rounded-xl border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-op-accent ${
                      selectedIncident?.id === incident.id 
                        ? 'bg-op-raised border-rose-500/50' 
                        : 'bg-op-surface border-op-border hover:border-op-accent/50 hover:bg-op-raised/50'
                    }`}
                  >
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex items-start gap-4">
                        <div className="mt-1">
                          {getSeverityIcon(incident.severity)}
                        </div>
                        <div>
                          <h3 className="font-bold text-lg text-op-fg">{incident.title}</h3>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-op-muted mt-2">
                            <span>#{incident.id}</span>
                            <span>•</span>
                            <span>{new Date(incident.createdAt).toLocaleString()}</span>
                            <span>•</span>
                            <span className="font-bold text-op-muted">{incident.project?.projectName}</span>
                            {incident.environment && (
                              <>
                                <span>•</span>
                                <span className="rounded bg-op-raised px-1.5 py-0.5 font-semibold text-op-fg">{incident.environment}</span>
                              </>
                            )}
                            {incident.affectedService && (
                              <>
                                <span>•</span>
                                <span>Service: {incident.affectedService}</span>
                              </>
                            )}
                            {incident.blastRadius && (
                              <>
                                <span>•</span>
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                                  {incident.blastRadius}{incident.blastRadiusScore != null ? ` (${incident.blastRadiusScore})` : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAiCopilot(`Diagnose Incident #${incident.id} [${incident.severity}]: "${incident.title}". Service: ${incident.affectedService || 'Unknown'}. Project: ${incident.project?.projectName || 'N/A'}`);
                          }}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs font-semibold transition"
                          title="Diagnose with Sovereign AI Copilot"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-300" />
                          <span>AI Diagnose</span>
                        </button>
                        <div className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusColor(incident.status)}`}>
                          {incident.status}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Detail Sidebar */}
        <div
          role={selectedIncident ? 'dialog' : undefined}
          aria-label={selectedIncident ? `Incident #${selectedIncident.id} details` : undefined}
          className={`fixed right-0 top-0 bottom-0 w-full max-w-[400px] bg-op-surface border-l border-op-border shadow-2xl transition-transform duration-300 transform ${selectedIncident ? 'translate-x-0' : 'translate-x-full'} overflow-y-auto z-40 flex flex-col text-op-fg`}
        >
          {selectedIncident && (
            <>
              <div className="flex items-center justify-between p-5 border-b border-op-border sticky top-0 bg-op-surface z-10">
                <h3 className="text-lg font-bold flex items-center gap-2">
                  Incident #{selectedIncident.id}
                </h3>
                <button onClick={() => selectIncident()} className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-5 flex-1 space-y-6">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="font-bold text-xl">{selectedIncident.title}</h4>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <span className={`px-2 py-1 rounded text-xs font-bold border ${getStatusColor(selectedIncident.status)}`}>
                      {selectedIncident.status}
                    </span>
                    <span className="px-2 py-1 rounded text-xs font-bold bg-op-raised border border-op-border text-op-muted">
                      Severity: {selectedIncident.severity}
                    </span>
                    {selectedIncident.environment && (
                      <span className="px-2 py-1 rounded text-xs font-bold bg-op-raised border border-op-border text-op-fg">
                        Env: {selectedIncident.environment}
                      </span>
                    )}
                    {selectedIncident.blastRadius && (
                      <span className="px-2 py-1 rounded text-xs font-bold bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300">
                        {selectedIncident.blastRadius}{selectedIncident.blastRadiusScore != null ? ` · score ${selectedIncident.blastRadiusScore}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-op-raised p-4 rounded-xl border border-op-border space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-op-muted">Project</span>
                    <span className="font-bold">{selectedIncident.project?.projectName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-op-muted">Reported By</span>
                    <span>{selectedIncident.createdBy?.name || 'System'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-op-muted">Created</span>
                    <span>{new Date(selectedIncident.createdAt).toLocaleString()}</span>
                  </div>
                  {selectedIncident.resolvedAt && (
                    <div className="flex justify-between">
                      <span className="text-op-muted">Resolved</span>
                      <span className="text-emerald-700">{new Date(selectedIncident.resolvedAt).toLocaleString()}</span>
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-2">Description</h4>
                  <div className="bg-op-raised/50 p-4 rounded-lg text-sm border border-op-border text-op-muted whitespace-pre-wrap">
                    {selectedIncident.description || 'No description provided.'}
                  </div>
                </div>

                {selectedIncident.project && (
                  <>
                    <IncidentInvestigations key={selectedIncident.id} incidentId={selectedIncident.id} />
                    <GuidedRemediation key={`rem-${selectedIncident.id}`} incidentId={selectedIncident.id} headingRef={remediationHeadingRef} />
                  </>
                )}

                {(selectedIncident.relatedPipelineRun || selectedIncident.relatedDeployment) && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-2">Related Entities</h4>
                    <div className="space-y-2">
                      {selectedIncident.relatedPipelineRun && (
                        <div className="flex items-center gap-3 p-3 rounded-lg border border-op-accent/30 bg-op-accent/10 text-op-accent text-sm">
                          <PlayCircle className="w-5 h-5" />
                          <div>
                            <div className="font-bold">Pipeline Run #{selectedIncident.relatedPipelineRun.runId}</div>
                            <div className="text-xs opacity-75">{selectedIncident.relatedPipelineRun.commitMessage}</div>
                          </div>
                        </div>
                      )}
                      {selectedIncident.relatedDeployment && (
                        <div className="flex items-center gap-3 p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 text-sm">
                          <Rocket className="w-5 h-5" />
                          <div>
                            <div className="font-bold">Deployment #{selectedIncident.relatedDeployment.id}</div>
                            <div className="text-xs opacity-75">v{selectedIncident.relatedDeployment.version} in {selectedIncident.relatedDeployment.environment}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="pt-4 border-t border-op-border">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-3">Update Status</h4>
                  <div className="grid grid-cols-2 gap-2">
                    {statusError && <p role="alert" className="col-span-2 text-sm text-rose-600">{statusError}</p>}
                    <button disabled={updating} onClick={() => handleUpdateStatus(selectedIncident.id, 'INVESTIGATING')} className="px-3 py-2 bg-amber-500/20 text-amber-700 dark:text-amber-300 hover:bg-amber-500/30 border border-amber-500/30 rounded-lg text-sm font-bold transition-colors">
                      Investigating
                    </button>
                    <button disabled={updating} onClick={() => handleUpdateStatus(selectedIncident.id, 'MITIGATED')} className="px-3 py-2 bg-blue-500/20 text-blue-700 dark:text-blue-300 hover:bg-blue-500/30 border border-blue-500/30 rounded-lg text-sm font-bold transition-colors">
                      Mitigated
                    </button>
                    <button disabled={updating} onClick={() => handleUpdateStatus(selectedIncident.id, 'RESOLVED')} className="px-3 py-2 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/30 border border-emerald-500/30 rounded-lg text-sm font-bold transition-colors col-span-2">
                      Mark as Resolved
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

      </div>

      {/* Create Modal */}
      {isCreating && createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="report-incident-title">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-md" onClick={() => setIsCreating(false)} aria-hidden="true" />
          <div className="relative z-10 bg-op-surface border border-op-border rounded-2xl shadow-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto animate-fade-in-up">
            <div className="flex justify-between items-center p-6 border-b border-op-border bg-op-raised/50">
              <h2 id="report-incident-title" className="text-xl font-bold text-op-fg">Report Incident</h2>
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                aria-label="Close dialog"
                className="text-op-muted hover:text-op-fg transition-colors p-1.5 rounded-lg hover:bg-op-raised cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleCreate} noValidate className="p-6 space-y-5">
              {createError && <p role="alert" className="text-sm font-semibold text-rose-600">{createError}</p>}
              <div>
                <label className="block text-sm font-medium text-op-muted mb-1">Project</label>
                <select 
                  required
                  value={newIncident.projectId}
                  onChange={e => setNewIncident({...newIncident, projectId: Number(e.target.value)})}
                  className="w-full bg-op-raised border border-op-border text-op-fg rounded-lg px-4 py-2.5 outline-none focus:border-op-accent"
                >
                  <option value={-1} disabled>Select a project</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.projectName}</option>)}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-op-muted mb-1">Incident Title</label>
                <input 
                  required
                  type="text"
                  value={newIncident.title}
                  onChange={e => setNewIncident({...newIncident, title: e.target.value})}
                  className="w-full bg-op-raised border border-op-border text-op-fg rounded-lg px-4 py-2.5 outline-none focus:border-op-accent"
                  placeholder="e.g., High latency in payment gateway"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-op-muted mb-1">Severity</label>
                  <select 
                    value={newIncident.severity}
                    onChange={e => setNewIncident({...newIncident, severity: e.target.value})}
                    className="w-full bg-op-raised border border-op-border text-op-fg rounded-lg px-4 py-2.5 outline-none focus:border-op-accent"
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="CRITICAL">Critical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-op-muted mb-1">Affected Service</label>
                  <input 
                    type="text"
                    value={newIncident.affectedService}
                    onChange={e => setNewIncident({...newIncident, affectedService: e.target.value})}
                    className="w-full bg-op-raised border border-op-border text-op-fg rounded-lg px-4 py-2.5 outline-none focus:border-op-accent"
                    placeholder="e.g., auth-service"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-op-muted mb-1">Description</label>
                <textarea 
                  rows={4}
                  value={newIncident.description}
                  onChange={e => setNewIncident({...newIncident, description: e.target.value})}
                  className="w-full bg-op-raised border border-op-border text-op-fg rounded-lg px-4 py-2.5 outline-none focus:border-op-accent resize-none"
                  placeholder="Provide details about the incident..."
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button 
                  type="button" 
                  onClick={() => setIsCreating(false)}
                  className="px-5 py-2.5 text-sm font-bold text-op-muted hover:text-op-fg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold rounded-lg transition-colors flex items-center gap-2 shadow-lg shadow-rose-500/20 cursor-pointer"
                >
                  <AlertTriangle className="w-4 h-4" /> Report Incident
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

    </SidebarLayout>
  );
};

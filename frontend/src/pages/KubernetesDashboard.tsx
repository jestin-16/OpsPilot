import React, { useEffect, useState } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { api } from '../services/api';
import type {
  KubernetesClusterOverview,
  KubernetesNode,
  KubernetesEnhancedPod,
  KubernetesServiceItem,
  KubernetesNamespace,
  KubernetesPodDetails,
  KubernetesContainerSpec,
  KubernetesEvent
} from '../services/api';
import { 
  Server, Box, Activity, Network, HardDrive, RefreshCw, AlertCircle, X, Terminal
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from '../components/Card';
import { errorMessage } from '../services/projectApi';

const TABS = [
  { id: 'overview', icon: Activity, label: 'Overview' },
  { id: 'nodes', icon: HardDrive, label: 'Nodes' },
  { id: 'pods', icon: Box, label: 'Pods' },
  { id: 'services', icon: Network, label: 'Services' },
  { id: 'namespaces', icon: Server, label: 'Namespaces' },
] as const;

type DashboardTab = (typeof TABS)[number]['id'];

const formatDate = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
};

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleString();
};

export const KubernetesDashboard: React.FC = () => {
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  
  const [overview, setOverview] = useState<KubernetesClusterOverview | null>(null);
  const [nodes, setNodes] = useState<KubernetesNode[]>([]);
  const [pods, setPods] = useState<KubernetesEnhancedPod[]>([]);
  const [services, setServices] = useState<KubernetesServiceItem[]>([]);
  const [namespaces, setNamespaces] = useState<KubernetesNamespace[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [selectedPod, setSelectedPod] = useState<KubernetesEnhancedPod | null>(null);
  const [podDetails, setPodDetails] = useState<KubernetesPodDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  const fetchOverview = async () => {
    try {
      const data = await api.getKubernetesOverview();
      setOverview(data);
    } catch (err) {
      setError(errorMessage(err, 'Failed to load overview'));
    }
  };

  const fetchNodes = async () => {
    try {
      setNodes(await api.getKubernetesNodes());
    } catch (err) {
      setError(errorMessage(err, 'Failed to load nodes'));
    }
  };

  const fetchPods = async () => {
    try {
      setPods(await api.getEnhancedPods());
    } catch (err) {
      setError(errorMessage(err, 'Failed to load pods'));
    }
  };

  const fetchServices = async () => {
    try {
      setServices(await api.getKubernetesServices());
    } catch (err) {
      setError(errorMessage(err, 'Failed to load services'));
    }
  };

  const fetchNamespaces = async () => {
    try {
      setNamespaces(await api.getKubernetesNamespaces());
    } catch (err) {
      setError(errorMessage(err, 'Failed to load namespaces'));
    }
  };

  const loadData = async (tab: string) => {
    setLoading(true);
    setError('');
    
    if (tab === 'overview') await fetchOverview();
    else if (tab === 'nodes') await fetchNodes();
    else if (tab === 'pods') await fetchPods();
    else if (tab === 'services') await fetchServices();
    else if (tab === 'namespaces') await fetchNamespaces();
    
    setLoading(false);
  };

  useEffect(() => {
    loadData(activeTab);
  }, [activeTab]);

  const handlePodSelect = async (pod: KubernetesEnhancedPod) => {
    setSelectedPod(pod);
    setLoadingDetails(true);
    try {
      const details = await api.getKubernetesPodDetails(pod.namespace, pod.name);
      setPodDetails(details);
    } catch (err) {
      console.error('Failed to load pod details', err);
    } finally {
      setLoadingDetails(false);
    }
  };

  const getStatusColor = (status: string) => {
    const s = status.toLowerCase();
    if (s === 'running' || s === 'ready' || s === 'active') return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20';
    if (s === 'failed' || s === 'notready' || s === 'error') return 'bg-rose-500/10 text-rose-500 border-rose-500/20';
    if (s === 'pending') return 'bg-amber-500/10 text-amber-500 border-amber-500/20';
    return 'bg-slate-500/10 text-op-subtle border-slate-500/20';
  };

  return (
    <SidebarLayout>
      <div className="flex w-full rounded-2xl border border-op-border bg-op-surface">
        
        {/* Main Area */}
        <div className={`flex flex-col min-w-0 flex-1 rounded-2xl overflow-hidden transition-all duration-300 ${selectedPod ? '@min-[1120px]:pr-[500px]' : ''}`}>
          <div className="p-4 sm:p-6 border-b border-op-border">
            <div className="flex flex-wrap gap-4 justify-between items-center mb-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-op-fg flex items-center gap-3">
                  <Server className="w-6 h-6 text-op-accent" /> Kubernetes Cluster
                </h1>
                <p className="text-sm font-medium text-op-muted mt-1">
                  Inspect cluster health, nodes, pods, services, and namespaces.
                </p>
              </div>
              <div className="flex max-w-full flex-wrap items-center gap-2">
                <Link
                  to="/kubernetes/logs"
                  className="px-4 py-2 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 border border-cyan-500/30 text-sm font-bold rounded-lg transition-colors flex items-center gap-2"
                >
                  <Terminal className="w-4 h-4" /> Open live pod logs
                </Link>
                <button
                  onClick={() => loadData(activeTab)}
                  className="px-4 py-2 bg-op-raised hover:bg-op-border text-op-fg text-sm font-bold rounded-lg transition-colors flex items-center gap-2"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex overflow-x-auto whitespace-nowrap gap-1 [scrollbar-width:thin] border-b border-op-border">
              {TABS.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-2 px-3 py-3 border-b-2 font-bold text-sm transition-colors ${
                    activeTab === tab.id 
                      ? 'border-op-accent text-op-accent' 
                      : 'border-transparent text-op-muted hover:text-op-fg hover:border-op-border'
                  }`}
                >
                  <tab.icon className="w-4 h-4" /> {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0 overflow-auto p-4 sm:p-6">
            {error && (
              <div className="mb-6 p-4 bg-rose-500/10 border border-rose-500/20 rounded-lg flex items-center gap-3 text-rose-500 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {loading ? (
              <div className="flex justify-center py-20 text-op-muted">Loading data...</div>
            ) : (
              <>
                {/* Overview Tab */}
                {activeTab === 'overview' && overview && (
                  <div className="flex flex-col gap-6">
                    <div className="grid grid-cols-1 @min-[580px]:grid-cols-2 @min-[1010px]:grid-cols-[1fr_0.8fr_0.8fr_1.25fr] gap-4">
                      <Card className="min-w-0 p-4">
                        <div className="text-sm font-bold text-op-muted uppercase tracking-wider mb-2">Cluster Status</div>
                        <div className="text-3xl font-bold text-op-fg flex items-center gap-3">
                          <div className={`w-3 h-3 rounded-full shrink-0 ${
                            overview.status === 'Healthy' 
                              ? 'bg-emerald-500' 
                              : overview.status === 'Disconnected' 
                              ? 'bg-amber-500' 
                              : overview.status === 'Disabled'
                              ? 'bg-slate-500'
                              : 'bg-rose-500'
                          }`}></div>
                          <span className="truncate" title={overview.status}>{overview.status}</span>
                        </div>
                      </Card>
                      <Card className="min-w-0 p-4">
                        <div className="text-sm font-bold text-op-muted uppercase tracking-wider mb-2">Nodes</div>
                        <div className="text-3xl font-bold text-op-fg">{overview.nodeCount}</div>
                      </Card>
                      <Card className="min-w-0 p-4">
                        <div className="text-sm font-bold text-op-muted uppercase tracking-wider mb-2">Total Pods</div>
                        <div className="text-3xl font-bold text-op-fg">{overview.podCount}</div>
                      </Card>
                      <Card className="min-w-0 p-4">
                        <div className="text-sm font-bold text-op-muted uppercase tracking-wider mb-2">Pod Health</div>
                        <div className="flex flex-wrap gap-3">
                          <div className="flex flex-col">
                            <span className="text-2xl font-bold text-emerald-500">{overview.runningPods}</span>
                            <span className="text-xs text-op-muted uppercase font-bold">Running</span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-2xl font-bold text-rose-500">{overview.failedPods}</span>
                            <span className="text-xs text-op-muted uppercase font-bold">Failed/Unknown</span>
                          </div>
                        </div>
                      </Card>
                    </div>

                    {overview.status === 'Disabled' && (
                      <div className="p-5 rounded-xl border border-op-border bg-op-raised/50 text-op-muted text-sm flex items-start gap-3">
                        <Server className="w-5 h-5 shrink-0 mt-0.5 text-op-muted" />
                        <div>
                          <div className="font-semibold text-op-fg">Kubernetes Integration Disabled</div>
                          <p className="text-xs text-op-muted mt-1 leading-relaxed">
                            {overview.message ?? 'Kubernetes monitoring is disabled.'} To enable Kubernetes monitoring, set <code className="px-1.5 py-0.5 bg-op-raised text-op-fg rounded border border-op-border text-[11px]">KUBERNETES_ENABLED=true</code> in your <code className="px-1.5 py-0.5 bg-op-raised text-op-fg rounded border border-op-border text-[11px]">.env</code> file.
                          </p>
                        </div>
                      </div>
                    )}

                    {overview.status === 'Disconnected' && (
                      <div className="p-5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-700 text-sm flex items-start gap-3">
                        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
                        <div>
                          <div className="font-semibold text-amber-700">Kubernetes Cluster Disconnected</div>
                          <p className="text-xs text-op-muted mt-1 leading-relaxed">
                            {overview.message ?? 'OpsPilot cannot reach the Kubernetes API.'} Configure a kubeconfig or set <code className="px-1.5 py-0.5 bg-op-raised text-op-fg rounded border border-op-border text-[11px]">KUBERNETES_MASTER</code> to an endpoint reachable from the core-service container.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Nodes Tab */}
                {activeTab === 'nodes' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-op-fg">
                      <thead className="bg-op-raised text-op-muted uppercase text-xs font-bold tracking-wider border-b border-op-border">
                        <tr>
                          <th className="py-4 px-5">Name</th>
                          <th className="py-4 px-5">Status</th>
                          <th className="py-4 px-5">Role</th>
                          <th className="py-4 px-5">Version</th>
                          <th className="py-4 px-5">Age</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-op-border">
                        {nodes.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-12 text-center text-op-muted">
                              {overview?.status === 'Disconnected' ? 'Cluster is disconnected. Start Kubernetes or configure a reachable API endpoint.' : 'No nodes are registered in this cluster.'}
                            </td>
                          </tr>
                        ) : (
                          nodes.map((node, i) => (
                            <tr key={i} className="hover:bg-op-raised/50">
                              <td className="py-3 px-5 font-bold">{node.name}</td>
                              <td className="py-3 px-5">
                                <span className={`px-2 py-1 rounded text-xs font-bold border ${getStatusColor(node.status)}`}>{node.status}</span>
                              </td>
                              <td className="py-3 px-5">{node.role}</td>
                              <td className="py-3 px-5">{node.version}</td>
                              <td className="py-3 px-5 text-op-muted">{formatDate(node.createdAt)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Pods Tab */}
                {activeTab === 'pods' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-op-fg">
                      <thead className="bg-op-raised text-op-muted uppercase text-xs font-bold tracking-wider border-b border-op-border">
                        <tr>
                          <th className="py-4 px-5">Name</th>
                          <th className="py-4 px-5">Namespace</th>
                          <th className="py-4 px-5">Status</th>
                          <th className="py-4 px-5">Restarts</th>
                          <th className="py-4 px-5">CPU</th>
                          <th className="py-4 px-5">Memory</th>
                          <th className="py-4 px-5">Node</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-op-border">
                        {pods.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-12 text-center text-op-muted">
                              {overview?.status === 'Disconnected' ? 'Cluster is disconnected. Start Kubernetes or configure a reachable API endpoint.' : 'No pods were found in this cluster.'}
                            </td>
                          </tr>
                        ) : (
                          pods.map((pod, i) => (
                            <tr key={i} onClick={() => handlePodSelect(pod)} className={`cursor-pointer hover:bg-op-raised/50 ${selectedPod?.name === pod.name ? 'bg-op-raised' : ''}`}>
                              <td className="py-3 px-5 font-bold">{pod.name}</td>
                              <td className="py-3 px-5 text-op-muted">{pod.namespace}</td>
                              <td className="py-3 px-5">
                                <span className={`px-2 py-1 rounded text-xs font-bold border ${getStatusColor(pod.status)}`}>{pod.status}</span>
                              </td>
                              <td className="py-3 px-5">{pod.restartCount}</td>
                              <td className="py-3 px-5 text-op-muted font-mono">{pod.cpuUsage || '—'}</td>
                              <td className="py-3 px-5 text-op-muted font-mono">{pod.memoryUsage || '—'}</td>
                              <td className="py-3 px-5 text-op-muted">{pod.node}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Services Tab */}
                {activeTab === 'services' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-op-fg">
                      <thead className="bg-op-raised text-op-muted uppercase text-xs font-bold tracking-wider border-b border-op-border">
                        <tr>
                          <th className="py-4 px-5">Name</th>
                          <th className="py-4 px-5">Namespace</th>
                          <th className="py-4 px-5">Type</th>
                          <th className="py-4 px-5">Cluster IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-op-border">
                        {services.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-12 text-center text-op-muted">
                              {overview?.status === 'Disconnected' ? 'Cluster is disconnected. Start Kubernetes or configure a reachable API endpoint.' : 'No services were found in this cluster.'}
                            </td>
                          </tr>
                        ) : (
                          services.map((svc, i) => (
                            <tr key={i} className="hover:bg-op-raised/50">
                              <td className="py-3 px-5 font-bold">{svc.name}</td>
                              <td className="py-3 px-5 text-op-muted">{svc.namespace}</td>
                              <td className="py-3 px-5">{svc.type}</td>
                              <td className="py-3 px-5 font-mono">{svc.clusterIP}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Namespaces Tab */}
                {activeTab === 'namespaces' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-op-fg">
                      <thead className="bg-op-raised text-op-muted uppercase text-xs font-bold tracking-wider border-b border-op-border">
                        <tr>
                          <th className="py-4 px-5">Name</th>
                          <th className="py-4 px-5">Status</th>
                          <th className="py-4 px-5">Created At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-op-border">
                        {namespaces.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="py-12 text-center text-op-muted">
                              {overview?.status === 'Disconnected' ? 'Cluster is disconnected. Start Kubernetes or configure a reachable API endpoint.' : 'No namespaces were found in this cluster.'}
                            </td>
                          </tr>
                        ) : (
                          namespaces.map((ns, i) => (
                            <tr key={i} className="hover:bg-op-raised/50">
                              <td className="py-3 px-5 font-bold">{ns.name}</td>
                              <td className="py-3 px-5">
                                <span className={`px-2 py-1 rounded text-xs font-bold border ${getStatusColor(ns.status)}`}>{ns.status}</span>
                              </td>
                              <td className="py-3 px-5 text-op-muted">{formatDate(ns.createdAt)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Pod Details Sidebar */}
        <div className={`fixed right-0 top-0 bottom-0 w-full max-w-[500px] bg-op-surface border-l border-op-border shadow-2xl transition-transform duration-300 transform ${selectedPod ? 'translate-x-0' : 'translate-x-full'} overflow-y-auto z-40 flex flex-col text-op-fg`}>
          {selectedPod && (
            <>
              <div className="flex items-center justify-between p-5 border-b border-op-border sticky top-0 bg-op-surface z-10">
                <div>
                  <h3 className="text-lg font-bold flex items-center gap-2 wrap-anywhere">
                    <Box className="w-5 h-5 text-op-accent" /> {selectedPod.name}
                  </h3>
                  <div className="text-xs text-op-muted mt-1 font-mono">{selectedPod.namespace}</div>
                </div>
                <button onClick={() => setSelectedPod(null)} className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-5 flex-1">
                {loadingDetails ? (
                  <div className="text-op-muted text-sm flex items-center justify-center py-10">
                    <RefreshCw className="w-5 h-5 animate-spin mr-2" /> Loading details...
                  </div>
                ) : podDetails ? (
                  <div className="space-y-8">
                    {/* Status & Restart */}
                    <div className="flex gap-4 items-center">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusColor(selectedPod.status)}`}>{selectedPod.status}</span>
                      <div className="text-sm">
                        <span className="text-op-muted mr-2">Restarts:</span>
                        <span className="font-bold">{podDetails.restartCount}</span>
                      </div>
                    </div>
                    
                    {/* Metadata */}
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-3">Metadata</h4>
                      <div className="bg-op-raised p-4 rounded-xl text-sm border border-op-border space-y-3">
                        <div className="grid grid-cols-3">
                          <span className="text-op-muted">Pod IP</span>
                          <span className="col-span-2 font-mono text-emerald-700">{podDetails.status?.podIP || '-'}</span>
                        </div>
                        <div className="grid grid-cols-3">
                          <span className="text-op-muted">Node</span>
                          <span className="col-span-2">{podDetails.spec?.nodeName || '-'}</span>
                        </div>
                        <div className="grid grid-cols-3">
                          <span className="text-op-muted">Start Time</span>
                          <span className="col-span-2">{formatDateTime(podDetails.status?.startTime)}</span>
                        </div>
                        <div className="grid grid-cols-3">
                          <span className="text-op-muted">CPU</span>
                          <span className="col-span-2 font-mono">{podDetails.cpuUsage || selectedPod.cpuUsage || '—'}</span>
                        </div>
                        <div className="grid grid-cols-3">
                          <span className="text-op-muted">Memory</span>
                          <span className="col-span-2 font-mono">{podDetails.memoryUsage || selectedPod.memoryUsage || '—'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Containers */}
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-3">Containers</h4>
                      {podDetails.spec?.containers?.map((c: KubernetesContainerSpec, i: number) => (
                        <div key={i} className="bg-op-raised p-4 rounded-xl text-sm border border-op-border mb-3">
                          <div className="font-bold mb-1">{c.name}</div>
                          <div className="text-xs text-op-muted font-mono break-all">{c.image}</div>
                        </div>
                      ))}
                    </div>

                    {/* Logs */}
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-3 flex items-center gap-2">
                        <Terminal className="w-4 h-4" /> Latest Logs
                      </h4>
                      <div className="bg-op-raised border border-op-border p-4 rounded-xl text-xs font-mono text-op-fg max-h-64 overflow-y-auto whitespace-pre-wrap">
                        {podDetails.logs || 'No logs available.'}
                      </div>
                    </div>

                    {/* Events */}
                    {podDetails.events && podDetails.events.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-3">Recent Events</h4>
                        <div className="space-y-2">
                          {podDetails.events.map((e: KubernetesEvent, i: number) => (
                            <div key={i} className="bg-op-raised p-3 rounded-xl border border-op-border text-xs">
                              <div className="flex justify-between mb-1">
                                <span className={`font-bold ${e.type === 'Warning' ? 'text-rose-700' : 'text-emerald-700'}`}>{e.reason}</span>
                                <span className="text-op-muted">{formatDateTime(e.lastTimestamp || e.eventTime)}</span>
                              </div>
                              <div className="text-op-muted">{e.message}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-op-muted text-sm">Failed to load details.</div>
                )}
              </div>
            </>
          )}
        </div>

      </div>
    </SidebarLayout>
  );
};

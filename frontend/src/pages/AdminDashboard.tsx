import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { useAuth } from '../context/AuthContext';
import { api, type AdminOverview, type AuditLog } from '../services/api';
import {
  Users,
  UserCheck,
  FolderGit2,
  Blocks,
  ShieldAlert,
  Clock,
  Cpu,
  ArrowUpRight,
} from 'lucide-react';

import { Card } from '../components/Card';
import { Badge } from '../components/Badge';

interface AiStatusSummary {
  ready: boolean;
  remediationReady?: boolean;
  status: string;
  engineMode: string;
  classes?: number;
  vocabSize?: number;
  testAccuracy?: number;
  macroF1?: number;
  int8LatencyMs?: number;
  accuracy?: string;
  architecture?: string;
}

interface DriftCheckSummary {
  sample_count: number;
  oov_rate_pct: number;
  avg_confidence_pct: number;
  drift_status: string;
  recommendation: string;
}

export const AdminDashboard: React.FC = () => {
  const { user } = useAuth();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [aiStatus, setAiStatus] = useState<AiStatusSummary | null>(null);
  const [driftResult, setDriftResult] = useState<DriftCheckSummary | null>(null);
  const [checkingDrift, setCheckingDrift] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAdminData = async () => {
      try {
        const [overviewData, logsData, healthData, modelData, metricsData] = await Promise.all([
          api.getAdminOverview(),
          api.getAuditLogs(),
          Promise.resolve(api.getAiHealth?.()).catch(() => null),
          Promise.resolve(api.getAiModelInfo?.()).catch(() => null),
          Promise.resolve(api.getAiMetrics?.()).catch(() => null),
        ]);
        setOverview(overviewData);
        setAuditLogs(logsData);
        if (healthData || modelData || metricsData) {
          setAiStatus({
            ready: Boolean(healthData?.ready ?? metricsData?.ready),
            remediationReady: metricsData?.remediation_ready,
            status: healthData?.status || 'UNKNOWN',
            engineMode: healthData?.engine_mode || modelData?.engine_mode || metricsData?.engine_mode || 'Offline',
            classes: healthData?.classes ?? modelData?.classes ?? metricsData?.classes,
            vocabSize: metricsData?.vocab_size,
            testAccuracy: metricsData?.test_accuracy,
            macroF1: metricsData?.macro_f1,
            int8LatencyMs: metricsData?.benchmark?.onnxruntime_int8?.mean_ms,
            accuracy: modelData?.accuracy,
            architecture: modelData?.architecture,
          });
        }
      } catch (err) {
        console.error('Failed to fetch admin data', err);
      } finally {
        setLoading(false);
      }
    };
    fetchAdminData();
  }, []);

  const handleCheckDrift = async () => {
    if (!api.checkAiDrift || checkingDrift) return;
    setCheckingDrift(true);
    try {
      const result = await api.checkAiDrift({});
      setDriftResult(result);
    } catch (err) {
      console.error('Failed to run AI drift check', err);
    } finally {
      setCheckingDrift(false);
    }
  };

  return (
    <SidebarLayout>
      <div className="dashboard-overview">
        {/* Header */}
        <div className="dashboard-intro">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <div className="dashboard-eyebrow">Your platform, at a glance</div>
              <h1 className="text-3xl font-black tracking-tight text-op-fg flex items-center gap-3">
                Dashboard overview
              </h1>
              <p className="text-sm font-medium mt-1 text-op-muted">
                Welcome back, {user?.name || 'Administrator'}. Your people, projects, and platform activity in one place.
              </p>
            </div>
          </div>
        </div>

        {/* Highlights Row */}
        <div className="dashboard-metrics dashboard-metrics-five">
          <HighlightCard icon={Users} label="Total Users" value={overview?.userCount.toString() || '...'} loading={loading} />
          <HighlightCard icon={UserCheck} label="Active Users" value={overview?.activeUserCount.toString() || '...'} loading={loading} />
          <HighlightCard icon={FolderGit2} label="Projects" value={overview?.projectCount.toString() || '...'} loading={loading} />
          <HighlightCard icon={Blocks} label="Integrations" value={overview?.integrationCount.toString() || '...'} loading={loading} />
          <HighlightCard icon={ShieldAlert} label="Audit Events" value={overview?.auditEventCount.toString() || '...'} loading={loading} />
        </div>

        {/* Sovereign AI Engine & Quick Admin Links */}
        <Card className="dashboard-panel flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="dashboard-metric-icon shrink-0">
              <Cpu className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-op-fg">Sovereign AI Engine</h2>
                <Badge variant={aiStatus?.ready ? 'success' : 'warning'}>
                  {aiStatus ? `${aiStatus.engineMode} · ${aiStatus.status}` : loading ? 'Checking...' : 'Status unavailable'}
                </Badge>
                {aiStatus?.ready && !!aiStatus.classes && (
                  <span className="text-[11px] font-mono text-op-muted">
                    {aiStatus.classes} telemetry classes
                    {aiStatus.vocabSize ? ` · ${aiStatus.vocabSize} tokens` : ''}
                    {aiStatus.int8LatencyMs ? ` · ${aiStatus.int8LatencyMs}ms INT8 benchmark` : ''}
                    {aiStatus.remediationReady ? ' · Seq2Seq Rescue Ready' : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-op-muted mt-1 truncate">
                {aiStatus?.accuracy || aiStatus?.architecture || 'Model details unavailable'}
              </p>
              {driftResult && (
                <p className="text-[11px] font-mono text-op-fg mt-1.5">
                  Drift: <span className="font-semibold">{driftResult.drift_status}</span> ·{' '}
                  {driftResult.oov_rate_pct}% OOV across {driftResult.sample_count} sample(s) · {driftResult.recommendation}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold shrink-0">
            <button
              type="button"
              onClick={() => void handleCheckDrift()}
              disabled={checkingDrift}
              className="rounded-lg border border-op-sage/30 bg-op-sage-soft px-2.5 py-1.5 text-op-sage hover:bg-op-sage/20 transition-colors cursor-pointer disabled:opacity-50"
            >
              {checkingDrift ? 'Checking drift...' : 'Check Log Drift'}
            </button>
            <Link to="/operations" className="inline-flex items-center gap-1 text-op-accent hover:underline">
              Live Operations <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
            <Link to="/admin" className="inline-flex items-center gap-1 text-op-accent hover:underline">
              Governance <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
            <Link to="/users" className="inline-flex items-center gap-1 text-op-accent hover:underline">
              Users <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </Card>

        {/* Audit Logs Table */}
        <Card className="dashboard-panel dashboard-audit">
          <div className="dashboard-panel-heading">
            <div>
              <h2>Recent platform activity</h2>
              <p>A clear trail of changes across your workspace</p>
            </div>
            <div className="dashboard-metric-icon shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="op-table overflow-x-auto rounded-xl border border-op-border">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="bg-op-raised border-b border-op-border">
                <tr>
                  <th className="py-3 px-5 font-medium text-op-muted text-[11px] tracking-wide">Timestamp</th>
                  <th className="py-3 px-5 font-medium text-op-muted text-[11px] tracking-wide">Actor</th>
                  <th className="py-3 px-5 font-medium text-op-muted text-[11px] tracking-wide">Action</th>
                  <th className="py-3 px-5 font-medium text-op-muted text-[11px] tracking-wide">Resource Type</th>
                  <th className="py-3 px-5 font-medium text-op-muted text-[11px] tracking-wide">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-op-border">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-op-muted font-medium">Loading audit logs...</td>
                  </tr>
                ) : auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-op-muted font-medium">No recent activity.</td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="transition-colors">
                      <td className="py-4 px-5 text-op-muted whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="py-4 px-5">
                        <span className="font-semibold text-op-fg">{log.actorName}</span>
                        {log.actorEmail && <span className="block text-xs text-op-muted mt-0.5">{log.actorEmail}</span>}
                      </td>
                      <td className="py-4 px-5">
                        <Badge variant="neutral" className="font-mono text-[10px]">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="py-4 px-5 font-medium text-op-muted">
                        {log.resourceType}
                      </td>
                      <td className="py-4 px-5 text-op-muted">
                        {log.details || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </SidebarLayout>
  );
};

const HighlightCard: React.FC<{ icon: React.ElementType; label: string; value: string; loading: boolean }> = ({ icon: Icon, label, value, loading }) => (
  <Card hoverEffect className="relative overflow-hidden group">
    <div className="dashboard-metric-heading">
      <span className="text-xs text-op-muted">{label}</span>
      <div className="dashboard-metric-icon shrink-0">
        <Icon className="w-5 h-5" />
      </div>
    </div>
    <p className="text-3xl font-medium text-op-fg">
      {loading ? <span className="animate-pulse">...</span> : value}
    </p>
  </Card>
);

export default AdminDashboard;

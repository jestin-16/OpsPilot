import React, { useEffect, useState } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { api } from '../services/api';
import type { MetricsData } from '../services/api';
import { Activity, Server } from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer,
  CartesianGrid
} from 'recharts';

export const WhiteboxMonitoring: React.FC = () => {
  const [metrics, setMetrics] = useState<MetricsData | null>(null);
  const [providerName, setProviderName] = useState('prometheus');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchMetrics = async () => {
      try {
        const data = await api.getMetrics(providerName);
        setMetrics(data);
        setError(data.status === 'UNAVAILABLE' ? (data.error || 'Metrics unavailable') : null);
      } catch (err) {
        console.error("Failed to fetch metrics", err);
        setError('Monitoring service unavailable');
      }
    };
    
    fetchMetrics();
    const t = setInterval(fetchMetrics, 5000);
    return () => clearInterval(t);
  }, [providerName]);

  return (
    <SidebarLayout>
      <div className="mx-auto flex w-full flex-col gap-6 p-6 md:p-8">
        <div className="flex flex-col justify-between gap-5 rounded-2xl border border-op-border bg-op-surface p-5 shadow-sm backdrop-blur md:flex-row md:flex-wrap md:items-center md:p-6">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-op-accent"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Internal telemetry</div>
            <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-800">
              <Server className="h-6 w-6 text-op-accent" />
              Whitebox Monitoring (Internal)
            </h1>
            <p className="mt-1 text-sm text-slate-500">Application health, runtime metrics, and JVM telemetry.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="metrics-provider" className="text-xs font-semibold text-op-muted">Provider</label>
            <select
              id="metrics-provider"
              value={providerName}
              onChange={(e) => setProviderName(e.target.value)}
              className="rounded-lg border border-op-border bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-700 outline-none transition-colors focus:border-op-accent/80 focus:ring-2 focus:ring-op-accent/20"
            >
              <option value="prometheus">Prometheus</option>
            </select>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
            <div className="font-bold">Metrics unavailable</div>
            <div className="mt-1">{error}</div>
            <div className="mt-2 text-xs text-amber-700">Source: {metrics?.source || 'Prometheus'}</div>
          </div>
        )}

        {metrics && !error && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-sm">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">CPU Usage</div>
              <div className="text-3xl font-black text-op-accent">{metrics.cpuUsagePercent}%</div>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-op-accent" style={{ width: `${Math.min(metrics.cpuUsagePercent, 100)}%` }} /></div>
            </div>
            <div className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-sm">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Memory Used</div>
              <div className="text-3xl font-black text-cyan-600">{metrics.memoryUsedMb} MB</div>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full w-2/5 rounded-full bg-cyan-500" /></div>
            </div>
            <div className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-sm">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Active Requests</div>
              <div className="text-3xl font-black text-amber-700">{metrics.activeRequests}</div>
              <div className="mt-4 text-[11px] font-semibold text-op-muted">Current request pressure</div>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-sm backdrop-blur md:p-6">
           <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-700">
             <Activity className="h-4 w-4 text-op-accent" /> CPU History
           </h2>
           <ResponsiveContainer width="100%" height={300}>
             <AreaChart data={metrics?.history || []}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-op-border)" />
                <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={10} />
                <YAxis stroke="var(--color-op-muted)" fontSize={10} />
                <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 10, fontSize: 12 }} />
                <Area type="monotone" dataKey="cpu" stroke="var(--color-op-sage)" fill="var(--color-op-sage)" fillOpacity={0.2} />
             </AreaChart>
           </ResponsiveContainer>
            {metrics?.status === 'UNAVAILABLE' && <div className="mt-3 text-xs font-semibold text-slate-500">Metrics unavailable</div>}
        </div>
      </div>
    </SidebarLayout>
  );
};

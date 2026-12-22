import React from 'react';
import { Box, Cpu, Server, Layers, Activity, Check, ChevronRight } from 'lucide-react';

interface InfrastructureConduitProps {
  providerCounts: Record<string, number>;
  selectedProvider: string;
  onSelectProvider: (provider: string) => void;
  className?: string;
}

const PROVIDERS = [
  { key: 'KUBERNETES', label: 'Kubernetes', sub: 'Cluster Pods', icon: Cpu, color: '#3b82f6' },
  { key: 'DOCKER', label: 'Docker Host', sub: 'Containers', icon: Box, color: '#0ea5e9' },
  { key: 'AWS', label: 'AWS Cloud', sub: 'EC2 & ECS', icon: Server, color: '#f59e0b' },
  { key: 'VERCEL', label: 'Vercel', sub: 'Edge Deployments', icon: Layers, color: '#64748b' },
  { key: 'ORACLE_CLOUD', label: 'Oracle OCI', sub: 'Compute Instances', icon: Server, color: '#f43f5e' },
];

export const InfrastructureConduit: React.FC<InfrastructureConduitProps> = ({
  providerCounts,
  selectedProvider,
  onSelectProvider,
  className = '',
}) => {
  return (
    <div className={`op-card relative overflow-hidden rounded-2xl border border-op-border bg-op-surface p-5 transition-all ${className}`}>
      {/* Background ambient mesh grid */}
      <div className="absolute inset-0 bg-grid-pattern opacity-35 pointer-events-none" />

      {/* Header bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-op-sage" />
            <h2 className="text-xs font-semibold uppercase tracking-[0.1em] text-op-fg font-mono">
              Live Topology & Conduit
            </h2>
          </div>
          <p className="text-xs text-op-muted mt-1">
            Real-time control plane orchestrating multi-cloud runtimes and ingestion streams
          </p>
        </div>

        {selectedProvider !== 'ALL' && (
          <button
            type="button"
            onClick={() => onSelectProvider('ALL')}
            className="inline-flex items-center gap-1.5 rounded-full border border-op-sage/30 bg-op-sage-soft px-3 py-1 text-xs font-medium text-op-sage transition-colors hover:bg-op-sage/15"
          >
            Filtered: {selectedProvider}
            <span className="font-mono text-[10px] text-op-muted hover:text-op-fg">✕ Clear</span>
          </button>
        )}
      </div>

      {/* Visual Topological Conduit Flow */}
      <div className="relative z-10 grid grid-cols-2 @min-[780px]:grid-cols-5 gap-2.5 sm:gap-3">
        {PROVIDERS.map((provider) => {
          const count = providerCounts[provider.key] || 0;
          const isSelected = selectedProvider === provider.key;
          const IconComponent = provider.icon;

          return (
            <button
              key={provider.key}
              type="button"
              onClick={() => onSelectProvider(isSelected ? 'ALL' : provider.key)}
              className={`group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all duration-200 cursor-pointer last:col-span-2 @min-[780px]:last:col-span-1 ${
                isSelected
                  ? 'border-op-sage bg-op-sage-soft/75 shadow-sm ring-1 ring-op-sage/35 -translate-y-0.5'
                  : 'border-op-border bg-op-canvas/70 hover:border-op-border-strong hover:bg-op-raised/80 hover:-translate-y-0.5'
              }`}
            >
              {/* Top Row: Icon & Status Dot */}
              <div className="flex items-center justify-between w-full mb-3">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-transform duration-200 group-hover:scale-105 ${
                    isSelected ? 'bg-op-surface border-op-sage/40' : 'bg-op-surface border-op-border'
                  }`}
                  style={{ color: provider.color }}
                >
                  <IconComponent className="h-4 w-4" />
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      count > 0 ? 'bg-emerald-500' : 'bg-op-border-strong'
                    }`}
                  />
                  {isSelected && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-op-sage text-white">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>
              </div>

              {/* Bottom: Count & Label */}
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold tracking-tight text-op-fg tabular-nums">
                    {count}
                  </span>
                  <span className="text-[11px] font-medium text-op-muted">
                    {count === 1 ? 'unit' : 'units'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs font-semibold text-op-fg truncate">{provider.label}</p>
                <p className="text-[11px] text-op-muted truncate">{provider.sub}</p>
              </div>

              {/* Laser tracer border effect on active */}
              {isSelected && (
                <div className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-transparent via-op-sage to-transparent" />
              )}
            </button>
          );
        })}
      </div>

      {/* Conduit Status Stream Line */}
      <div className="relative z-10 mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-op-border/70 text-[11px] font-mono text-op-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-op-sage font-semibold">FLOW:</span>
          <span className="whitespace-nowrap">INGEST</span>
          <ChevronRight className="h-3 w-3 text-op-border-strong shrink-0" />
          <span className="whitespace-nowrap">SOVEREIGN CORE</span>
          <ChevronRight className="h-3 w-3 text-op-border-strong shrink-0" />
          <span className="whitespace-nowrap">ROUTED RUNTIMES</span>
        </div>
        <div className="hidden sm:flex items-center gap-1.5 whitespace-nowrap">
          <Activity className="h-3 w-3 text-op-sage" />
          <span>ZERO-LATENCY TELEMETRY PIPELINE</span>
        </div>
      </div>
    </div>
  );
};

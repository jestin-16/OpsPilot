import React, { useEffect, useState } from 'react';
import { Sparkles, Pause, Play } from 'lucide-react';
import { openAiCopilot } from '../../lib/copilotEvents';

interface LiveTelemetryTickerProps {
  systemStatusText?: string;
  isOperational?: boolean;
  lastSyncedAt?: Date | null;
  autoRefresh?: boolean;
  onToggleAutoRefresh?: () => void;
}

export const LiveTelemetryTicker: React.FC<LiveTelemetryTickerProps> = ({
  systemStatusText = 'All Systems Operational',
  isOperational = true,
  lastSyncedAt,
  autoRefresh,
  onToggleAutoRefresh,
}) => {
  const [timeText, setTimeText] = useState<string>('00:00:00');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mm = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      setTimeText(`${hh}:${mm}:${ss}`);
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleLaunchAiDiagnostics = () => {
    openAiCopilot(
      'Run comprehensive system diagnostics across all active workloads, recent deployments, and telemetry logs.'
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Live HUD Pill */}
      <div className="dashboard-telemetry-status inline-flex items-center gap-2 rounded-full border border-op-border bg-op-surface/95 px-3 py-1.5 backdrop-blur-md">
        <span className="relative flex h-2 w-2 shrink-0">
          <span
            className={`absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping ${
              isOperational ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          <span
            className={`relative inline-flex h-2 w-2 rounded-full ${
              isOperational ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
          />
        </span>

        <span className="text-xs font-medium text-op-fg">
          {systemStatusText}
        </span>

        <span className="h-3 w-px bg-op-border shrink-0" />

        <span
          className="font-mono text-[11px] text-op-muted tabular-nums whitespace-nowrap"
          title={lastSyncedAt ? `Last synced ${lastSyncedAt.toLocaleTimeString()}` : undefined}
        >
          {timeText} UTC
        </span>
      </div>

      {onToggleAutoRefresh && (
        <button
          type="button"
          onClick={onToggleAutoRefresh}
          aria-pressed={Boolean(autoRefresh)}
          title={autoRefresh ? 'Pause 30s background auto-refresh' : 'Resume 30s auto-refresh'}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-mono transition-colors cursor-pointer ${
            autoRefresh
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
          }`}
        >
          {autoRefresh ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          <span>{autoRefresh ? 'Auto 30s' : 'Paused'}</span>
        </button>
      )}

      {/* AI Copilot Quick Diagnostics Action */}
      <button
        type="button"
        onClick={handleLaunchAiDiagnostics}
        className="group inline-flex items-center gap-1.5 rounded-full border border-op-sage/30 bg-op-sage-soft/80 px-3 py-1.5 text-xs font-medium text-op-sage transition-colors hover:border-op-sage/50 hover:bg-op-sage-soft cursor-pointer active:scale-[0.98]"
        title="Open Sovereign AIOps Copilot"
      >
        <Sparkles className="h-3.5 w-3.5 text-op-sage transition-transform group-hover:rotate-12" />
        <span>AI Diagnostics</span>
      </button>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { openAiCopilot } from '../../lib/copilotEvents';

interface LiveTelemetryTickerProps {
  systemStatusText?: string;
  isOperational?: boolean;
}

export const LiveTelemetryTicker: React.FC<LiveTelemetryTickerProps> = ({
  systemStatusText = 'All Systems Operational',
  isOperational = true,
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
      <div className="inline-flex items-center gap-2 rounded-full border border-op-border bg-op-surface/95 px-3 py-1.5 backdrop-blur-md">
        {/* Status dot */}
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

        {/* Status text */}
        <span className="text-xs font-medium text-op-fg whitespace-nowrap">
          {systemStatusText}
        </span>

        {/* Separator */}
        <span className="h-3 w-px bg-op-border shrink-0" />

        {/* UTC Clock */}
        <span className="font-mono text-[11px] text-op-muted tabular-nums whitespace-nowrap">
          {timeText} UTC
        </span>
      </div>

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

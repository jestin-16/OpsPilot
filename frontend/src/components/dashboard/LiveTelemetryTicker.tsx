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
  const [timeParts, setTimeParts] = useState<{ hh: string; mm: string; ss: string }>({
    hh: '00',
    mm: '00',
    ss: '00',
  });
  const [colonVisible, setColonVisible] = useState(true);

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeParts({
        hh: String(now.getUTCHours()).padStart(2, '0'),
        mm: String(now.getUTCMinutes()).padStart(2, '0'),
        ss: String(now.getUTCSeconds()).padStart(2, '0'),
      });
      setColonVisible(prev => !prev);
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
    <div className="flex flex-wrap items-center gap-3">
      {/* Live HUD Pill */}
      <div className="inline-flex items-center gap-2.5 rounded-full border border-op-border bg-white/90 dark:bg-op-surface/90 px-3.5 py-1.5 shadow-2xs backdrop-blur-md">
        {/* Pulsing radar ping */}
        <span className="relative flex h-2.5 w-2.5">
          <span
            className={`absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping ${
              isOperational ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
              isOperational ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
          />
        </span>

        {/* Status text */}
        <span className="text-xs font-semibold text-op-fg tracking-tight">
          {systemStatusText}
        </span>

        {/* Separator */}
        <span className="h-3 w-px bg-op-border" />

        {/* UTC Clock with cinematic blinking separator */}
        <span className="font-mono text-[11px] text-op-muted tabular-nums">
          {timeParts.hh}
          <span className={`transition-opacity duration-150 ${colonVisible ? 'opacity-100' : 'opacity-25'}`}>:</span>
          {timeParts.mm}
          <span className={`transition-opacity duration-150 ${colonVisible ? 'opacity-100' : 'opacity-25'}`}>:</span>
          {timeParts.ss} UTC
        </span>

        {/* Micro equalizer bars */}
        <div className="flex items-end gap-0.5 h-3 px-1" title="Real-time telemetry stream">
          <span className="w-0.5 bg-op-sage rounded-full animate-[pulse_1s_ease-in-out_infinite] h-2" />
          <span className="w-0.5 bg-op-sage rounded-full animate-[pulse_1.4s_ease-in-out_infinite_0.2s] h-3" />
          <span className="w-0.5 bg-op-sage rounded-full animate-[pulse_0.8s_ease-in-out_infinite_0.4s] h-1.5" />
        </div>
      </div>

      {/* AI Copilot Quick Diagnostics Action */}
      <button
        type="button"
        onClick={handleLaunchAiDiagnostics}
        className="group inline-flex items-center gap-1.5 rounded-full border border-op-border bg-op-raised px-3 py-1.5 text-xs font-semibold text-op-fg transition-all duration-200 hover:border-op-sage/40 hover:bg-op-sage-soft hover:text-op-sage cursor-pointer active:scale-95 shadow-2xs"
        title="Open Sovereign AIOps Copilot"
      >
        <Sparkles className="h-3.5 w-3.5 text-op-sage transition-transform group-hover:rotate-12" />
        <span>AI Diagnostics</span>
      </button>
    </div>
  );
};

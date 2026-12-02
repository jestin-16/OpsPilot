import React from 'react';

interface MetricSparklineProps {
  type: 'wave' | 'gauge' | 'radar' | 'bars';
  value?: number;
  color?: string;
  className?: string;
}

export const MetricSparkline: React.FC<MetricSparklineProps> = ({
  type,
  value = 100,
  color = '#526c57',
  className = '',
}) => {
  if (type === 'wave') {
    // Flowing smooth SVG sparkline with full-bleed area gradient
    return (
      <div className={`relative h-8 w-full ${className}`} aria-hidden="true">
        <svg viewBox="0 0 160 40" className="h-full w-full overflow-visible" preserveAspectRatio="none">
          <defs>
            <linearGradient id="op-wave-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.18" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path
            d="M0,33 C25,31 42,21 68,24 C95,27 118,12 140,14 C149,15 155,11 160,10 L160,40 L0,40 Z"
            fill="url(#op-wave-grad)"
          />
          <path
            d="M0,33 C25,31 42,21 68,24 C95,27 118,12 140,14 C149,15 155,11 160,10"
            fill="none"
            stroke={color}
            strokeWidth="1.75"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute right-0 top-[25%] -translate-y-1/2 h-2 w-2 rounded-full ring-2 ring-op-surface"
          style={{ backgroundColor: color }}
        />
      </div>
    );
  }

  if (type === 'gauge') {
    // Circular ring gauge with ample inner clearance for 3-digit percentages
    const radius = 24;
    const stroke = 3;
    const normalizedRadius = radius - stroke - 0.5;
    const circumference = normalizedRadius * 2 * Math.PI;
    const clampedValue = Math.min(100, Math.max(0, value));
    const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

    return (
      <div className={`relative flex items-center justify-center h-12 w-12 ${className}`} aria-hidden="true">
        <svg height={radius * 2} width={radius * 2} className="rotate-[-90deg]">
          <circle
            stroke="currentColor"
            fill="transparent"
            strokeWidth={stroke}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
            className="text-op-border"
          />
          <circle
            stroke={color}
            fill="transparent"
            strokeWidth={stroke}
            strokeDasharray={`${circumference} ${circumference}`}
            style={{
              strokeDashoffset,
              transition: 'stroke-dashoffset 0.8s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            strokeLinecap="round"
            r={normalizedRadius}
            cx={radius}
            cy={radius}
          />
        </svg>
        <span className="absolute text-[10px] font-mono font-semibold tabular-nums text-op-fg">
          {clampedValue}%
        </span>
      </div>
    );
  }

  if (type === 'radar') {
    // Zero-threat calm radar or alert beacon
    const isAlert = value > 0;
    const ringColor = isAlert ? '#e11d48' : '#10b981';

    return (
      <div className={`relative flex items-center justify-center h-12 w-12 ${className}`} aria-hidden="true">
        <span
          className="absolute h-9 w-9 rounded-full border opacity-60 animate-ping"
          style={{ borderColor: ringColor, animationDuration: isAlert ? '1.5s' : '3s' }}
        />
        <span
          className="absolute h-6 w-6 rounded-full border opacity-40"
          style={{ borderColor: ringColor }}
        />
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: ringColor }}
        />
      </div>
    );
  }

  if (type === 'bars') {
    // Micro pipeline throughput bars
    const heights = [40, 65, 85, 60, 95, 75, 100, 90];
    const hasData = value > 0;
    const scale = hasData ? Math.min(100, Math.max(35, value)) / 100 : 0.45;
    return (
      <div className={`flex items-end gap-1 h-5 shrink-0 ${className}`} aria-hidden="true">
        {heights.map((h, i) => (
          <div
            key={i}
            className="w-1 min-h-[4px] rounded-full transition-all duration-500"
            style={{
              height: `${Math.max(25, Math.round(h * scale))}%`,
              backgroundColor: !hasData
                ? 'var(--color-op-border-strong)'
                : i === heights.length - 1
                  ? color
                  : `${color}66`,
            }}
          />
        ))}
      </div>
    );
  }

  return null;
};

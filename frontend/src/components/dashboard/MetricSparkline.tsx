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
    // Flowing smooth SVG sparkline with area gradient
    return (
      <div className={`relative h-10 w-full ${className}`} aria-hidden="true">
        <svg viewBox="0 0 160 40" className="h-full w-full overflow-visible" preserveAspectRatio="none">
          <defs>
            <linearGradient id="op-wave-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path
            d="M0,33 C25,31 40,21 65,24 C90,27 110,11 132,14 C142,16 148,10 154,11 L154,40 L0,40 Z"
            fill="url(#op-wave-grad)"
          />
          <path
            d="M0,33 C25,31 40,21 65,24 C90,27 110,11 132,14 C142,16 148,10 154,11"
            fill="none"
            stroke={color}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Active tracer dot */}
          <circle cx="154" cy="11" r="2.75" fill={color} />
        </svg>
      </div>
    );
  }

  if (type === 'gauge') {
    // Circular ring gauge
    const radius = 24;
    const stroke = 3.5;
    const normalizedRadius = radius - stroke * 2;
    const circumference = normalizedRadius * 2 * Math.PI;
    const clampedValue = Math.min(100, Math.max(0, value));
    const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

    return (
      <div className={`relative flex items-center justify-center ${className}`} aria-hidden="true">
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
        <span className="absolute text-[11px] font-mono font-semibold text-op-fg">
          {clampedValue}%
        </span>
      </div>
    );
  }

  if (type === 'radar') {
    // Zero-threat calm radar or alert beacon
    const isAlert = value > 0;
    const ringColor = isAlert ? '#e11d48' : '#526c57';

    return (
      <div className={`relative flex items-center justify-center h-10 w-10 ${className}`} aria-hidden="true">
        <span
          className="absolute h-8 w-8 rounded-full border opacity-75 animate-ping"
          style={{ borderColor: ringColor, animationDuration: isAlert ? '1.5s' : '3s' }}
        />
        <span
          className="absolute h-6 w-6 rounded-full border opacity-50"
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
    return (
      <div className={`flex items-end gap-1 h-6 shrink-0 ${className}`} aria-hidden="true">
        {heights.map((h, i) => (
          <div
            key={i}
            className="w-1 rounded-full transition-all duration-500"
            style={{
              height: `${(h * Math.min(100, Math.max(20, value))) / 100}%`,
              backgroundColor: i === heights.length - 1 ? color : `${color}66`,
            }}
          />
        ))}
      </div>
    );
  }

  return null;
};

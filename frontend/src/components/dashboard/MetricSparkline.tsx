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
      <div className={`relative h-12 w-full overflow-hidden ${className}`} aria-hidden="true">
        <svg viewBox="0 0 160 48" className="h-full w-full overflow-visible" preserveAspectRatio="none">
          <defs>
            <linearGradient id="op-wave-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path
            d="M0,38 C25,36 40,24 65,28 C90,32 110,12 135,16 C145,18 152,10 160,12 L160,48 L0,48 Z"
            fill="url(#op-wave-grad)"
          />
          <path
            d="M0,38 C25,36 40,24 65,28 C90,32 110,12 135,16 C145,18 152,10 160,12"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Active tracer pulse dot */}
          <circle cx="160" cy="12" r="3" fill={color} />
          <circle cx="160" cy="12" r="6" fill={color} opacity="0.3" className="animate-ping" />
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
      <div className={`flex items-end gap-1.5 h-7 ${className}`} aria-hidden="true">
        {heights.map((h, i) => (
          <div
            key={i}
            className="w-1.5 rounded-full transition-all duration-500"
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

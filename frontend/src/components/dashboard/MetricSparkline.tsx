import React, { useId } from 'react';

interface MetricSparklineProps {
  type: 'wave' | 'gauge' | 'radar' | 'bars';
  value?: number;
  series?: number[];
  color?: string;
  className?: string;
}

function buildWavePaths(series: number[] | undefined): { linePath: string; areaPath: string; endYPercent: number } {
  if (!series || series.length < 2) {
    return {
      linePath: 'M0,33 C25,31 42,21 68,24 C95,27 118,12 140,14 C149,15 155,11 160,10',
      areaPath: 'M0,33 C25,31 42,21 68,24 C95,27 118,12 140,14 C149,15 155,11 160,10 L160,40 L0,40 Z',
      endYPercent: 25,
    };
  }
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = Math.max(max - min, 1);
  const pts = series.map((v, i) => {
    const x = (i / (series.length - 1)) * 160;
    const normalized = (v - min) / span;
    const y = 33 - normalized * 23;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });
  const linePath = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const areaPath = `${linePath} L160,40 L0,40 Z`;
  const lastY = pts[pts.length - 1][1];
  return { linePath, areaPath, endYPercent: Math.round((lastY / 40) * 100) };
}

export const MetricSparkline: React.FC<MetricSparklineProps> = ({
  type,
  value = 100,
  series,
  color = '#526c57',
  className = '',
}) => {
  const gradientId = useId().replace(/:/g, '');

  if (type === 'wave') {
    const { linePath, areaPath, endYPercent } = buildWavePaths(series);
    const waveGradId = `op-wave-grad-${gradientId}`;
    return (
      <div className={`relative h-8 w-full ${className}`} aria-hidden="true">
        <svg viewBox="0 0 160 40" className="h-full w-full overflow-visible" preserveAspectRatio="none">
          <defs>
            <linearGradient id={waveGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.18" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${waveGradId})`} />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute right-0 -translate-y-1/2 h-2 w-2 rounded-full ring-2 ring-op-surface"
          style={{ top: `${endYPercent}%`, backgroundColor: color }}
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
    const rawHeights = series && series.length > 0 ? series.slice(-8) : [40, 65, 85, 60, 95, 75, 100, 90];
    const hasData = series ? series.some((v) => v > 0) : value > 0;
    const scale = series ? 1 : hasData ? Math.min(100, Math.max(35, value)) / 100 : 0.45;
    return (
      <div className={`flex items-end gap-1 h-5 shrink-0 ${className}`} aria-hidden="true">
        {rawHeights.map((h, i) => (
          <div
            key={i}
            className="w-1 min-h-[4px] rounded-full transition-all duration-500"
            style={{
              height: `${Math.max(25, Math.min(100, Math.round(h * scale)))}%`,
              backgroundColor: !hasData
                ? 'var(--color-op-border-strong)'
                : h <= 30 && series
                  ? '#e11d48'
                  : i === rawHeights.length - 1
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

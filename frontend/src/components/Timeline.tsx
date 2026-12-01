import React from 'react';

export interface TimelineEvent {
  id: string | number;
  title: string;
  description?: React.ReactNode;
  timestamp: string;
  icon?: React.ReactNode;
  status?: 'success' | 'warning' | 'error' | 'neutral';
}

interface TimelineProps {
  events: TimelineEvent[];
  className?: string;
}

export const Timeline: React.FC<TimelineProps> = ({ events, className = '' }) => {
  const statusColors = {
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    error: 'bg-rose-500',
    neutral: 'bg-op-muted',
  };

  const statusBgColors = {
    success: 'bg-emerald-100',
    warning: 'bg-amber-100',
    error: 'bg-rose-100',
    neutral: 'bg-slate-100',
  };

  // Full class names so Tailwind can see them; `text-${status}-600` never gets generated.
  const statusIconColors = {
    success: 'text-emerald-600',
    warning: 'text-amber-600',
    error: 'text-rose-600',
    neutral: 'text-slate-600',
  };

  return (
    <div className={`relative ${className}`}>
      {events.map((event, index) => (
        <div key={event.id} className="relative pl-11 pb-6 last:pb-0">
          {index < events.length - 1 && (
            <span
              aria-hidden="true"
              className="absolute left-4 top-8 bottom-0 w-px bg-op-border"
            />
          )}
          <span
            className={`absolute left-0 top-0 flex items-center justify-center w-8 h-8 rounded-full ring-4 ring-op-surface ${event.icon ? statusBgColors[event.status || 'neutral'] : statusColors[event.status || 'neutral']}`}
          >
            {event.icon ? (
              <span className={statusIconColors[event.status || 'neutral']}>{event.icon}</span>
            ) : (
              <div className="w-2.5 h-2.5 rounded-full bg-white" />
            )}
          </span>
          <div className="flex flex-col justify-start pt-0.5 min-w-0">
            <h3 className="text-sm font-semibold text-op-fg break-words">{event.title}</h3>
            <time className="block mb-1.5 text-xs font-normal text-op-subtle">
              {event.timestamp}
            </time>
            {event.description && (
              <div className="text-sm text-op-muted mt-0.5 break-words">
                {event.description}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};

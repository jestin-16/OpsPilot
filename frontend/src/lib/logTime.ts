import type { LogEntry } from '../services/api';
import { severityStatus } from './dashboardUtils';

// LocalDateTime responses are UTC. Preserve explicit offsets on provider timestamps.
export const logTime = (timestamp: string) =>
  Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + 'Z');

export function bucketLogs(logs: LogEntry[]) {
  const buckets = new Map<number, { time: string; error: number; warn: number; info: number }>();
  for (const log of logs) {
    const start = Math.floor(logTime(log.timestamp) / 300_000) * 300_000;
    if (!Number.isFinite(start)) continue;
    const bucket = buckets.get(start) ?? {
      time: new Date(start).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      error: 0, warn: 0, info: 0,
    };
    const level = severityStatus(log.logLevel);
    if (level === 'error') bucket.error++;
    else if (level === 'warning') bucket.warn++;
    else bucket.info++;
    buckets.set(start, bucket);
  }
  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([, bucket]) => bucket);
}

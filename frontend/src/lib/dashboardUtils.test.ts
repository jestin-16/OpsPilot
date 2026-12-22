import { expect, it } from 'vitest';
import type { LogEntry, PipelineRun } from '../services/api';
import { matchesProvider, matchesSeverity, summarizePipelines, summarizeResources } from './dashboardUtils';
import { bucketLogs, logTime } from './logTime';

it('counts known outcomes and excludes unfinished and inconclusive runs', () => {
  const runs = [
    { status: 'queued' }, { status: 'in_progress' }, { status: 'cancelled' },
    { status: 'completed' }, { status: 'completed', exitCode: 1 }, { status: 'SUCCESS' },
  ] as PipelineRun[];
  expect(summarizePipelines(runs)).toMatchObject({ total: 2, successCount: 1, successRate: 50 });
  expect(summarizeResources([], []).healthPercent).toBe(0);
});

it('maps incident severity and external provider names to dashboard filters', () => {
  expect(matchesSeverity('HIGH', 'CRITICAL')).toBe(true);
  expect(matchesSeverity('medium', 'WARNING')).toBe(true);
  expect(matchesSeverity('LOW', 'INFO')).toBe(true);
  expect(matchesProvider('oci', 'ORACLE_CLOUD')).toBe(true);
  expect(matchesProvider('github_actions', 'GITHUB')).toBe(true);
});

it('preserves offsets and separates log buckets from different days', () => {
  expect(logTime('2026-05-03T12:10:00+05:30')).toBe(logTime('2026-05-03T06:40:00'));
  const logs = [
    { timestamp: '2026-05-04T06:41:00Z', logLevel: 'warning' },
    { timestamp: '2026-05-03T06:41:00Z', logLevel: 'fatal' },
    { timestamp: '2026-05-03T12:10:00+05:30', logLevel: 'info' },
  ] as LogEntry[];
  expect(bucketLogs(logs)).toMatchObject([{ info: 1, error: 1, warn: 0 }, { info: 0, error: 0, warn: 1 }]);
});

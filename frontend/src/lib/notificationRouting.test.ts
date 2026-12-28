import { describe, expect, it } from 'vitest';
import type { NotificationItem } from '../services/api';
import {
  classifyTool,
  getGuidedRemediationPath,
  getIncidentInvestigationPath,
  getNotificationDestination,
  isAiAlertNotification,
  isNotificationUnread,
  scopeNotificationsToProject,
} from './notificationRouting';

function notice(overrides: Partial<NotificationItem>): NotificationItem {
  return {
    notificationId: 1,
    message: 'Alert message',
    type: 'SYSTEM_ALERT',
    read: false,
    createdAt: '2026-12-28T00:00:00Z',
    ...overrides,
  };
}

describe('notificationRouting', () => {
  it.each([
    [
      'GitHub Actions with runId',
      notice({ sourceType: 'GITHUB_ACTIONS', pipelineRunId: 55, message: 'GitLab Jenkins mirror' }),
      '/github?tab=actions&runId=55',
      'cicd',
    ],
    [
      'GitHub Actions without runId',
      notice({ sourceType: 'GITHUB_ACTIONS' }),
      '/github',
      'cicd',
    ],
    [
      'GitLab CI with runId',
      notice({ sourceType: 'GITLAB_CI', pipelineRunId: 142, message: 'GitHub mirror note' }),
      '/pipelines/142',
      'cicd',
    ],
    [
      'GitLab without runId',
      notice({ sourceType: 'GITLAB' }),
      '/pipelines',
      'cicd',
    ],
    [
      'Jenkins with runId',
      notice({ sourceType: 'JENKINS', pipelineRunId: 301, message: 'GitHub mirror note' }),
      '/pipelines/301',
      'cicd',
    ],
    [
      'Kubernetes ignores CI/Docker wording',
      notice({ sourceType: 'KUBERNETES', message: 'GitHub pipeline docker container' }),
      '/kubernetes',
      'kubernetes',
    ],
    [
      'Docker ignores K8s/CI wording',
      notice({ sourceType: 'DOCKER', message: 'GitHub pod crash' }),
      '/docker',
      'docker',
    ],
    [
      'Blackbox probe',
      notice({ sourceType: 'BLACKBOX', message: 'pod restart' }),
      '/blackbox',
      'blackbox',
    ],
    [
      'Prometheus scoped to project',
      notice({ sourceType: 'PROMETHEUS', projectId: 7 }),
      '/operations?project=7',
      'metrics',
    ],
    [
      'Prometheus without project',
      notice({ sourceType: 'PROMETHEUS' }),
      '/operations',
      'metrics',
    ],
    [
      'Incident with incidentId and projectId',
      notice({ sourceType: 'INCIDENT', incidentId: 9, projectId: 42 }),
      '/incidents?incident=9&project=42',
      'logs',
    ],
    [
      'Incident with incidentId only',
      notice({ sourceType: 'INCIDENT', incidentId: 9 }),
      '/incidents?incident=9',
      'logs',
    ],
    [
      'Incident without incidentId',
      notice({ sourceType: 'INCIDENT', projectId: 42 }),
      '/incidents',
      'logs',
    ],
    [
      'System logs',
      notice({ sourceType: 'SYSTEM_LOGS', incidentId: 9, projectId: 42 }),
      '/logs',
      'logs',
    ],
  ])('routes %s correctly', (_, item, expectedPath, expectedTab) => {
    const meta = classifyTool(item);
    expect(meta.tab).toBe(expectedTab);
    expect(meta.deepLinkPath).toBe(expectedPath);
    expect(getNotificationDestination(item)).toBe(expectedPath);
  });

  it('builds incident investigation and guided remediation paths and scopes items', () => {
    const linked = notice({ incidentId: 9, projectId: 42, aiExplanation: 'OOMKilled' });
    const beta = notice({ notificationId: 2, projectId: 99 });
    const global = notice({ notificationId: 3, projectId: undefined });

    expect(getIncidentInvestigationPath(linked)).toBe('/incidents?incident=9&project=42');
    expect(getGuidedRemediationPath(linked)).toBe('/incidents?incident=9&project=42&section=remediation');
    expect(getIncidentInvestigationPath(notice({ incidentId: 9 }))).toBeNull();
    expect(isAiAlertNotification(linked)).toBe(true);
    expect(isAiAlertNotification(beta)).toBe(false);
    expect(isNotificationUnread(linked)).toBe(true);
    expect(scopeNotificationsToProject([linked, beta, global], 42).map((n) => n.notificationId)).toEqual([1, 3]);
    expect(scopeNotificationsToProject([linked, beta, global], null).map((n) => n.notificationId)).toEqual([1, 2, 3]);
  });
});

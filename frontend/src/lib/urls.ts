import { API_BASE_URL } from '../services/api';

export const ingestUrl = (projectId: number) => `${API_BASE_URL}/ingest/${projectId}`;
export const githubWebhookUrl = (projectId: number, integrationId: number) =>
  `${API_BASE_URL}/ingest/${projectId}/github/${integrationId}`;
export const gitlabWebhookUrl = (projectId: number, integrationId: number) =>
  `${API_BASE_URL}/ingest/${projectId}/gitlab/${integrationId}`;
export const sentryWebhookUrl = (projectId: number, integrationId: number) =>
  `${API_BASE_URL}/ingest/${projectId}/sentry/${integrationId}`;

export const WEBHOOK_PROVIDERS = new Set(['GITHUB', 'GITLAB', 'SENTRY']);

export const WEBHOOK_GUIDES: Record<string, { title: string; summary: string; headerNote?: string }> = {
  GITHUB: {
    title: 'GitHub webhook',
    summary: 'Add a webhook to your repository (content type application/json; events: push, pull requests, workflow runs) using the webhook secret saved on this integration.',
  },
  GITLAB: {
    title: 'GitLab webhook',
    summary: 'In GitLab Project Settings -> Webhooks, paste this URL, set Trigger events (Push events, Pipeline events, Merge request events), and put your webhook token in Secret token.',
    headerNote: 'OpsPilot validates requests using the X-Gitlab-Token header.',
  },
  SENTRY: {
    title: 'Sentry webhook',
    summary: 'Create an Internal Integration in Sentry with Alert / Issue / Event webhooks enabled, paste this URL, and save the Client Secret as your Webhook Secret in OpsPilot.',
    headerNote: 'OpsPilot verifies signatures via the Sentry-Hook-Signature header.',
  },
};

export function webhookModalTitle(provider: string): string {
  return (WEBHOOK_GUIDES[provider] ?? WEBHOOK_GUIDES.GITHUB).title;
}

export function webhookUrl(projectId: number, integrationId: number, provider: string): string {
  switch (provider) {
    case 'GITLAB':
      return gitlabWebhookUrl(projectId, integrationId);
    case 'SENTRY':
      return sentryWebhookUrl(projectId, integrationId);
    default:
      return githubWebhookUrl(projectId, integrationId);
  }
}

import { Cpu, FileText, GitBranch, Server, Workflow, Cloud, Triangle, Database, MessageSquare, Radio, Bell, GitFork, Activity, LineChart, Webhook, Bug, ScrollText, Globe, HardDrive, Layers, type LucideIcon } from 'lucide-react';
import type { IntegrationType } from '../services/projectApi';
import { DNS_LABEL_PATTERN, DNS_SUBDOMAIN_PATTERN, REPOSITORY_PATTERN, isEndpointUrl } from './formValidation';

export type FieldKind = 'text' | 'password' | 'textarea' | 'checkbox' | 'select' | 'number';

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  /** Stored encrypted and never shown again; sent in `secrets`, not `config`. */
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: Array<{ value: string; label: string }>;
  /** Only show/require this field when another field has one of these values. */
  showIf?: { key: string; values: string[] };
  defaultValue?: string;
}

export interface IntegrationTypeDef {
  type: IntegrationType;
  label: string;
  description: string;
  category: string;
  /** False for outbound-only notification channels (no project log viewer link). */
  supportsLogs?: boolean;
  /** Tailwind color family used for badges. */
  color: 'sky' | 'indigo' | 'slate' | 'emerald' | 'amber' | 'rose' | 'violet' | 'cyan' | 'orange' | 'purple';
  fields: FieldDef[];
}

export const INTEGRATION_CATEGORY_FILTERS: ReadonlyArray<{ id: string; label: string; categories: readonly string[] }> = [
  { id: 'ALL', label: 'All integrations', categories: [] },
  { id: 'INFRA', label: 'Infrastructure & Cloud', categories: ['CONTAINER', 'KUBERNETES', 'CLOUD', 'DEPLOYMENT'] },
  { id: 'DEVOPS', label: 'Source Control & CI/CD', categories: ['SOURCE_CONTROL', 'CICD'] },
  { id: 'MONITORING', label: 'Monitoring & Logs', categories: ['MONITORING', 'APPLICATION'] },
  { id: 'DATABASE', label: 'Databases', categories: ['DATABASE'] },
  { id: 'NOTIFICATION', label: 'Notifications', categories: ['NOTIFICATION'] },
];

export const INTEGRATION_TYPES: IntegrationTypeDef[] = [
  {
    type: 'DOCKER',
    label: 'Docker',
    description: 'Follow container logs from a Docker Engine API endpoint.',
    category: 'CONTAINER',
    color: 'sky',
    fields: [
      { key: 'host', label: 'Docker host', kind: 'text', required: true, placeholder: 'http://10.0.0.5:2375', help: 'TCP endpoint of the Docker Engine API. Unix sockets are not supported; use a TCP socket proxy.' },
      { key: 'containers', label: 'Containers', kind: 'text', placeholder: 'web, worker', help: 'Comma-separated names or ids. Leave empty to follow every running container.' },
      { key: 'caCert', label: 'CA certificate (PEM)', kind: 'textarea', secret: true, help: 'Only for HTTPS endpoints with a private CA.' },
      { key: 'insecureSkipTlsVerify', label: 'Skip TLS verification (not recommended)', kind: 'checkbox' },
    ],
  },
  {
    type: 'KUBERNETES',
    label: 'Kubernetes',
    description: 'Stream pod logs from a cluster namespace.',
    category: 'KUBERNETES',
    color: 'indigo',
    fields: [
      { key: 'apiServer', label: 'API server URL', kind: 'text', required: true, placeholder: 'https://10.0.0.1:6443', help: 'For a cluster on the machine running the Docker Compose stack (k3s, Docker Desktop), use https://kubernetes:6443; 127.0.0.1 would mean the OpsPilot container itself.' },
      { key: 'token', label: 'Service-account token', kind: 'password', secret: true, required: true, help: 'Needs get/list on pods and get on pods/log.' },
      { key: 'namespace', label: 'Namespace', kind: 'text', defaultValue: 'default' },
      { key: 'podName', label: 'Pods', kind: 'text', placeholder: 'api-7d9f, worker-1', help: 'Comma-separated. Empty = all pods matching the label selector.' },
      { key: 'labelSelector', label: 'Label selector', kind: 'text', placeholder: 'app=shop' },
      { key: 'container', label: 'Container', kind: 'text', help: 'Empty = every container in each pod.' },
      { key: 'caCert', label: 'Cluster CA (PEM)', kind: 'textarea', secret: true },
      { key: 'insecureSkipTlsVerify', label: 'Skip TLS verification (not recommended)', kind: 'checkbox' },
    ],
  },
  {
    type: 'GITHUB',
    label: 'Git',
    description: 'Push, pull-request and workflow events from a GitHub repository.',
    category: 'SOURCE_CONTROL',
    color: 'slate',
    fields: [
      { key: 'repo', label: 'Repository', kind: 'text', required: true, placeholder: 'owner/name' },
      { key: 'token', label: 'Access token', kind: 'password', secret: true, help: 'Required for private repositories.' },
      { key: 'webhookSecret', label: 'Webhook secret', kind: 'password', secret: true, help: 'Set the same secret on the GitHub webhook to receive events instantly instead of polling.' },
      { key: 'apiBaseUrl', label: 'API base URL', kind: 'text', placeholder: 'https://github.example.com/api/v3', help: 'GitHub Enterprise only.' },
      { key: 'pollSeconds', label: 'Poll interval (seconds)', kind: 'number', defaultValue: '30' },
    ],
  },
  {
    type: 'CICD',
    label: 'CI/CD',
    description: 'Pipeline, build and job activity from GitHub Actions or Jenkins.',
    category: 'CICD',
    color: 'amber',
    fields: [
      {
        key: 'provider', label: 'Provider', kind: 'select', required: true, defaultValue: 'GITHUB_ACTIONS',
        options: [{ value: 'GITHUB_ACTIONS', label: 'GitHub Actions' }, { value: 'JENKINS', label: 'Jenkins' }],
      },
      { key: 'repo', label: 'Repository', kind: 'text', required: true, placeholder: 'owner/name', showIf: { key: 'provider', values: ['GITHUB_ACTIONS'] } },
      { key: 'token', label: 'Access token', kind: 'password', secret: true, showIf: { key: 'provider', values: ['GITHUB_ACTIONS'] } },
      { key: 'baseUrl', label: 'Jenkins URL', kind: 'text', required: true, placeholder: 'https://jenkins.example.com', showIf: { key: 'provider', values: ['JENKINS'] } },
      { key: 'job', label: 'Job name', kind: 'text', required: true, showIf: { key: 'provider', values: ['JENKINS'] } },
      { key: 'username', label: 'Username', kind: 'text', secret: true, showIf: { key: 'provider', values: ['JENKINS'] } },
      { key: 'apiToken', label: 'API token', kind: 'password', secret: true, showIf: { key: 'provider', values: ['JENKINS'] } },
      { key: 'pollSeconds', label: 'Poll interval (seconds)', kind: 'number', defaultValue: '30' },
    ],
  },
  {
    type: 'APP_LOGS',
    label: 'App Logs',
    description: 'Logs shipped from your application over HTTP, for example a service running on AWS.',
    category: 'APPLICATION',
    color: 'emerald',
    fields: [
      { key: 'app', label: 'Application label', kind: 'text', placeholder: 'django-demo', help: 'Shown on log lines from this source.' },
    ],
  },
  {
    type: 'AWS',
    label: 'AWS CloudWatch & Compute',
    description: 'CloudWatch log groups, EC2 instances, ECS services, and EKS telemetry.',
    category: 'CLOUD',
    color: 'orange',
    fields: [
      { key: 'region', label: 'AWS Region', kind: 'text', defaultValue: 'us-east-1', required: true, placeholder: 'us-east-1' },
      { key: 'accessKey', label: 'AWS Access Key ID', kind: 'password', secret: true, required: true, placeholder: 'AKIA...' },
      { key: 'secretKey', label: 'AWS Secret Access Key', kind: 'password', secret: true, required: true },
    ],
  },
  {
    type: 'VERCEL',
    label: 'Vercel',
    description: 'Serverless deployment previews, build activity, and serverless runtime logs.',
    category: 'DEPLOYMENT',
    color: 'slate',
    fields: [
      { key: 'token', label: 'API Token', kind: 'password', secret: true, required: true, help: 'Personal access token from Vercel account settings.' },
      { key: 'teamId', label: 'Team ID (optional)', kind: 'text', placeholder: 'team_...' },
    ],
  },
  {
    type: 'ORACLE_CLOUD',
    label: 'Oracle Cloud (OCI)',
    description: 'OCI compute instances, OKE clusters, and unified infrastructure monitoring.',
    category: 'CLOUD',
    color: 'rose',
    fields: [
      { key: 'region', label: 'OCI Region', kind: 'text', defaultValue: 'us-ashburn-1', required: true },
      { key: 'tenantId', label: 'Tenancy OCID', kind: 'password', secret: true, required: true },
      { key: 'userId', label: 'User OCID', kind: 'password', secret: true, required: true },
      { key: 'fingerprint', label: 'API Key Fingerprint', kind: 'password', secret: true, required: true },
      { key: 'privateKey', label: 'Private Key (PEM)', kind: 'textarea', secret: true, required: true },
    ],
  },
  {
    type: 'SLACK',
    label: 'Slack Alerts',
    description: 'Stream deployment events, error spikes, and incident alerts to a Slack channel.',
    category: 'NOTIFICATION',
    supportsLogs: false,
    color: 'violet',
    fields: [
      { key: 'webhookUrl', label: 'Incoming Webhook URL', kind: 'password', secret: true, required: true, placeholder: 'https://hooks.slack.com/services/...' },
      { key: 'channel', label: 'Channel Name', kind: 'text', defaultValue: '#devops-alerts', placeholder: '#alerts' },
    ],
  },
  {
    type: 'DISCORD',
    label: 'Discord Alerts',
    description: 'Forward infrastructure warnings, audit logs, and deployment triggers to Discord.',
    category: 'NOTIFICATION',
    supportsLogs: false,
    color: 'indigo',
    fields: [
      { key: 'webhookUrl', label: 'Discord Webhook URL', kind: 'password', secret: true, required: true, placeholder: 'https://discord.com/api/webhooks/...' },
    ],
  },
  {
    type: 'PAGERDUTY',
    label: 'PagerDuty',
    description: 'Automated on-call incident escalation and alert synchronization.',
    category: 'MONITORING',
    supportsLogs: false,
    color: 'emerald',
    fields: [
      { key: 'routingKey', label: 'Events API v2 Routing Key', kind: 'password', secret: true, required: true, placeholder: '32-character integration key' },
      { key: 'serviceName', label: 'Service Name', kind: 'text', defaultValue: 'Primary API Service' },
    ],
  },
  {
    type: 'GITLAB',
    label: 'GitLab',
    description: 'GitLab repository commits, webhooks, and CI/CD pipelines.',
    category: 'SOURCE_CONTROL',
    color: 'cyan',
    fields: [
      { key: 'repo', label: 'Project Path or ID', kind: 'text', required: true, placeholder: 'owner/project' },
      { key: 'token', label: 'Access Token', kind: 'password', secret: true, help: 'Project access token with read_api and read_repository.' },
      { key: 'webhookSecret', label: 'Webhook Secret', kind: 'password', secret: true, help: 'Used to verify X-Gitlab-Token on incoming webhooks.' },
      { key: 'apiBaseUrl', label: 'API Base URL', kind: 'text', defaultValue: 'https://gitlab.com/api/v4', placeholder: 'https://gitlab.example.com/api/v4' },
      { key: 'pollSeconds', label: 'Poll Interval (seconds)', kind: 'number', defaultValue: '30' },
    ],
  },
  {
    type: 'DATADOG',
    label: 'Datadog',
    description: 'Datadog APM, events, metrics, and incident alerts.',
    category: 'MONITORING',
    color: 'purple',
    fields: [
      { key: 'apiKey', label: 'API Key', kind: 'password', secret: true, required: true, help: 'Datadog API key.' },
      { key: 'appKey', label: 'Application Key', kind: 'password', secret: true, help: 'Datadog Application key for querying telemetry.' },
      {
        key: 'site',
        label: 'Datadog Site',
        kind: 'select',
        defaultValue: 'datadoghq.com',
        options: [
          { value: 'datadoghq.com', label: 'US1 (datadoghq.com)' },
          { value: 'us3.datadoghq.com', label: 'US3 (us3.datadoghq.com)' },
          { value: 'us5.datadoghq.com', label: 'US5 (us5.datadoghq.com)' },
          { value: 'datadoghq.eu', label: 'EU (datadoghq.eu)' },
          { value: 'ap1.datadoghq.com', label: 'AP1 (ap1.datadoghq.com)' },
        ],
      },
    ],
  },
  {
    type: 'GRAFANA',
    label: 'Grafana',
    description: 'Grafana dashboards, unified alert rules, and telemetry datasources.',
    category: 'MONITORING',
    color: 'orange',
    fields: [
      { key: 'endpoint', label: 'Grafana Instance URL', kind: 'text', required: true, placeholder: 'https://grafana.example.com', help: 'Base URL of your Grafana instance.' },
      { key: 'token', label: 'Service Account Token', kind: 'password', secret: true, required: true, help: 'Service account token or API key.' },
    ],
  },
  {
    type: 'MICROSOFT_TEAMS',
    label: 'Microsoft Teams',
    description: 'Send incident alerts and operational updates to a Microsoft Teams channel.',
    category: 'NOTIFICATION',
    supportsLogs: false,
    color: 'indigo',
    fields: [
      { key: 'webhookUrl', label: 'Teams Webhook URL', kind: 'password', secret: true, required: true, placeholder: 'https://outlook.webhook.office.com/webhookb2/...' },
      { key: 'channelLabel', label: 'Channel Label', kind: 'text', defaultValue: 'Ops Alerts', placeholder: 'Production Incidents' },
    ],
  },
  {
    type: 'WEBHOOK',
    label: 'Outbound Webhook',
    description: 'Deliver signed JSON alert and incident payloads to any HTTP endpoint.',
    category: 'NOTIFICATION',
    supportsLogs: false,
    color: 'slate',
    fields: [
      { key: 'webhookUrl', label: 'Target Webhook URL', kind: 'password', secret: true, required: true, placeholder: 'https://hooks.example.com/opspilot' },
      { key: 'signingSecret', label: 'HMAC Signing Secret', kind: 'password', secret: true, help: 'Signs requests with X-OpsPilot-Signature (sha256=...).' },
    ],
  },
  {
    type: 'SENTRY',
    label: 'Sentry',
    description: 'Track application exceptions, stack traces, and unresolved issue counts.',
    category: 'MONITORING',
    color: 'rose',
    fields: [
      { key: 'organization', label: 'Organization Slug', kind: 'text', required: true, placeholder: 'acme-corp' },
      { key: 'projectSlug', label: 'Project Slug', kind: 'text', required: true, placeholder: 'api-gateway' },
      { key: 'authToken', label: 'Auth Token', kind: 'password', secret: true, required: true, help: 'Sentry internal integration or user auth token.' },
      { key: 'baseUrl', label: 'Sentry URL', kind: 'text', defaultValue: 'https://sentry.io', placeholder: 'https://sentry.io' },
      { key: 'webhookSecret', label: 'Webhook Secret', kind: 'password', secret: true, help: 'Optional secret to verify incoming Sentry issue webhooks.' },
    ],
  },
  {
    type: 'PROMETHEUS',
    label: 'Prometheus',
    description: 'Connect a project Prometheus server for scrape targets and firing alerts.',
    category: 'MONITORING',
    color: 'orange',
    fields: [
      { key: 'endpoint', label: 'Prometheus URL', kind: 'text', required: true, placeholder: 'https://prometheus.example.com' },
      { key: 'token', label: 'Bearer Token', kind: 'password', secret: true },
      { key: 'username', label: 'Basic Auth Username', kind: 'text', secret: true },
      { key: 'password', label: 'Basic Auth Password', kind: 'password', secret: true },
      { key: 'insecureSkipTlsVerify', label: 'Skip TLS verification (not recommended)', kind: 'checkbox' },
    ],
  },
  {
    type: 'LOKI',
    label: 'Grafana Loki',
    description: 'Query LogQL streams from a dedicated project Loki cluster.',
    category: 'MONITORING',
    color: 'amber',
    fields: [
      { key: 'endpoint', label: 'Loki URL', kind: 'text', required: true, placeholder: 'https://loki.example.com' },
      { key: 'query', label: 'Default LogQL Selector', kind: 'text', defaultValue: '{job=~".+"}', placeholder: '{app="api"}' },
      { key: 'tenantId', label: 'Tenant ID (X-Scope-OrgID)', kind: 'text', placeholder: 'optional' },
      { key: 'token', label: 'Bearer Token', kind: 'password', secret: true },
      { key: 'username', label: 'Basic Auth Username', kind: 'text', secret: true },
      { key: 'password', label: 'Basic Auth Password', kind: 'password', secret: true },
      { key: 'insecureSkipTlsVerify', label: 'Skip TLS verification (not recommended)', kind: 'checkbox' },
    ],
  },
  {
    type: 'CLOUDFLARE',
    label: 'Cloudflare',
    description: 'Monitor Cloudflare Workers scripts and Pages deployment status.',
    category: 'CLOUD',
    color: 'orange',
    fields: [
      { key: 'accountId', label: 'Account ID', kind: 'text', required: true, placeholder: '32-hex Cloudflare Account ID' },
      { key: 'apiToken', label: 'API Token', kind: 'password', secret: true, required: true, help: 'Scoped token with Workers Scripts & Pages Read permissions.' },
      { key: 'apiBaseUrl', label: 'API Base URL', kind: 'text', defaultValue: 'https://api.cloudflare.com/client/v4' },
    ],
  },
  {
    type: 'POSTGRESQL',
    label: 'PostgreSQL',
    description: 'Read-only connection health, pool states, and active query diagnostics.',
    category: 'DATABASE',
    color: 'sky',
    fields: [
      { key: 'host', label: 'Database Host', kind: 'text', required: true, placeholder: 'db.internal.example.com' },
      { key: 'port', label: 'Port', kind: 'number', defaultValue: '5432' },
      { key: 'database', label: 'Database Name', kind: 'text', required: true, placeholder: 'production' },
      { key: 'username', label: 'Username', kind: 'text', secret: true, required: true, placeholder: 'opspilot_ro' },
      { key: 'password', label: 'Password', kind: 'password', secret: true },
      {
        key: 'sslMode',
        label: 'SSL Mode',
        kind: 'select',
        defaultValue: 'require',
        options: [
          { value: 'require', label: 'require (recommended)' },
          { value: 'prefer', label: 'prefer' },
          { value: 'disable', label: 'disable' },
        ],
      },
    ],
  },
  {
    type: 'REDIS',
    label: 'Redis',
    description: 'Lightweight RESP2 health checks, client counts, and memory usage.',
    category: 'DATABASE',
    color: 'rose',
    fields: [
      { key: 'host', label: 'Redis Host', kind: 'text', required: true, placeholder: 'redis.internal.example.com' },
      { key: 'port', label: 'Port', kind: 'number', defaultValue: '6379' },
      { key: 'password', label: 'Password', kind: 'password', secret: true },
      { key: 'tls', label: 'Use TLS', kind: 'checkbox' },
    ],
  },
  {
    type: 'BITBUCKET',
    label: 'Bitbucket',
    description: 'Commits, branch discovery, and repository activity from Bitbucket.',
    category: 'SOURCE_CONTROL',
    color: 'indigo',
    fields: [
      { key: 'workspace', label: 'Workspace', kind: 'text', required: true, placeholder: 'acme-team' },
      { key: 'repoSlug', label: 'Repository Slug', kind: 'text', required: true, placeholder: 'backend-api' },
      { key: 'token', label: 'Repository Access Token', kind: 'password', secret: true },
      { key: 'apiBaseUrl', label: 'API Base URL', kind: 'text', defaultValue: 'https://api.bitbucket.org/2.0' },
    ],
  },
  {
    type: 'TERRAFORM_CLOUD',
    label: 'Terraform Cloud',
    description: 'Monitor HCP Terraform workspaces, state versions, and plan/apply runs.',
    category: 'CICD',
    color: 'purple',
    fields: [
      { key: 'organization', label: 'Organization', kind: 'text', required: true, placeholder: 'acme-infra' },
      { key: 'token', label: 'API Token', kind: 'password', secret: true, required: true, help: 'Team or organization API token.' },
      { key: 'endpoint', label: 'Terraform Endpoint', kind: 'text', defaultValue: 'https://app.terraform.io/api/v2' },
    ],
  },
];

export const TYPE_BY_KEY: Record<string, IntegrationTypeDef> = Object.fromEntries(INTEGRATION_TYPES.map((t) => [t.type, t]));

export const TYPE_ICONS: Record<IntegrationType, LucideIcon> = {
  DOCKER: Server,
  KUBERNETES: Cpu,
  GITHUB: GitBranch,
  CICD: Workflow,
  APP_LOGS: FileText,
  AWS: Cloud,
  VERCEL: Triangle,
  ORACLE_CLOUD: Database,
  SLACK: MessageSquare,
  DISCORD: Radio,
  PAGERDUTY: Bell,
  GITLAB: GitFork,
  DATADOG: Activity,
  GRAFANA: LineChart,
  MICROSOFT_TEAMS: MessageSquare,
  WEBHOOK: Webhook,
  SENTRY: Bug,
  PROMETHEUS: Activity,
  LOKI: ScrollText,
  CLOUDFLARE: Globe,
  POSTGRESQL: Database,
  REDIS: HardDrive,
  BITBUCKET: GitBranch,
  TERRAFORM_CLOUD: Layers,
};

export const BADGE_COLORS: Record<IntegrationTypeDef['color'], string> = {
  sky: 'bg-sky-50 text-sky-700 border-sky-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-300',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  violet: 'bg-violet-50 text-violet-700 border-violet-200',
  cyan: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  orange: 'bg-orange-50 text-orange-700 border-orange-200',
  purple: 'bg-purple-50 text-purple-700 border-purple-200',
};

export function isVisible(field: FieldDef, values: Record<string, string>): boolean {
  return !field.showIf || field.showIf.values.includes(values[field.showIf.key] ?? '');
}

/** Splits form values into the `config` and `secrets` payloads; blank secrets are omitted so stored ones are kept. */
export function toPayload(def: IntegrationTypeDef, values: Record<string, string>) {
  const config: Record<string, unknown> = {};
  const secrets: Record<string, string> = {};
  for (const f of def.fields) {
    if (!isVisible(f, values)) continue;
    const v = (values[f.key] ?? '').trim();
    if (f.secret) {
      if (v) secrets[f.key] = values[f.key];
    } else if (f.kind === 'checkbox') {
      if (values[f.key] === 'true') config[f.key] = 'true';
    } else if (v) {
      config[f.key] = v;
    }
  }
  return { config, secrets };
}

/** Returns the first problem with the form, or null. In edit mode a stored secret counts as present. */
export function validateFields(def: IntegrationTypeDef, values: Record<string, string>, storedSecrets: string[] = []): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of def.fields) {
    if (!isVisible(f, values)) continue;
    const value = (values[f.key] ?? '').trim();
    const has = value !== '' || (f.secret && storedSecrets.includes(f.key));
    if (f.required && !has) { errors[f.key] = `${f.label} is required`; continue; }
    if (!value) continue;
    const max = f.secret ? 65536 : 2048;
    if (value.length > max) { errors[f.key] = `${f.label} must be ${max} characters or fewer`; continue; }
    const singleLine = f.kind === 'textarea' ? value.replace(/[\r\n\t]/g, '') : value;
    if (/[\p{Cc}]/u.test(singleLine)) { errors[f.key] = `${f.label} must not contain control characters`; continue; }
    if (f.kind === 'select' && !f.options?.some(option => option.value === value)) errors[f.key] = `Choose a valid ${f.label.toLowerCase()}`;
    if (f.kind === 'checkbox' && value !== 'true' && value !== 'false') errors[f.key] = `${f.label} must be a checkbox value`;
    if (f.kind === 'number') {
      if (f.key === 'port') {
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 65535) errors[f.key] = `${f.label} must be a whole number between 1 and 65535`;
      } else if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 5 || Number(value) > 86400) {
        errors[f.key] = `${f.label} must be a whole number between 5 and 86400`;
      }
    }
    if (f.key === 'host' && def.type !== 'DOCKER') {
      if (/[\s/?#]/.test(value)) errors[f.key] = `${f.label} must be a valid hostname or IP address`;
    } else if (['host', 'apiServer', 'baseUrl', 'apiBaseUrl', 'webhookUrl', 'endpoint'].includes(f.key)) {
      const protocols = f.key === 'host' ? ['http:', 'https:', 'tcp:'] : ['http:', 'https:'];
      if (!isEndpointUrl(value, protocols)) errors[f.key] = `${f.label} must be a valid ${f.key === 'host' ? 'http://, https:// or tcp://' : 'http:// or https://'} URL`;
    }
    if (f.key === 'repo' && (!REPOSITORY_PATTERN.test(value) || value.split('/')[0].length > 39 || value.split('/')[1].length > 100)) errors[f.key] = 'Repository must look like owner/name';
    if (['namespace', 'container'].includes(f.key) && (value.length > 63 || !DNS_LABEL_PATTERN.test(value))) errors[f.key] = `${f.label} must use lowercase letters, numbers or hyphens, start and end with a letter or number, and be 63 characters or fewer`;
    if (f.key === 'podName' && value.split(',').some(pod => pod.trim().length > 253 || !DNS_SUBDOMAIN_PATTERN.test(pod.trim()) || pod.trim().split('.').some(label => !DNS_LABEL_PATTERN.test(label) || label.length > 63))) errors[f.key] = 'Use comma-separated valid pod names';
    if (f.key === 'containers' && value.split(',').some(container => !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(container.trim()))) errors[f.key] = 'Use comma-separated container names or IDs';
    if (f.key === 'caCert' && !/^(?:-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\r\n]+\s+-----END CERTIFICATE-----\s*)+$/.test(value)) errors[f.key] = `${f.label} must contain a PEM certificate`;
  }
  return errors;
}

/** First error for callers that use a form-level message. */
export function validate(def: IntegrationTypeDef, values: Record<string, string>, storedSecrets: string[] = []): string | null {
  return Object.values(validateFields(def, values, storedSecrets))[0] ?? null;
}

export function initialValues(def: IntegrationTypeDef, config: Record<string, unknown> = {}): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of def.fields) {
    if (f.secret) {
      values[f.key] = '';
    } else {
      const existing = config[f.key];
      values[f.key] = existing != null ? String(existing) : f.defaultValue ?? '';
    }
  }
  return values;
}

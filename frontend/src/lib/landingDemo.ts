// Keep the same example release across the hero, platform and log previews.
export const SAMPLE_RELEASE = { service: 'api-service', version: 'v2.8.0', commit: '8f3a2c1' };

export const SAMPLE_EVENTS = [
  { id: 'started', time: '12:04:01', level: 'INFO', source: SAMPLE_RELEASE.service, message: 'Service started on port 8080', detail: 'The API service started and is ready to accept requests.', origin: 'Kubernetes / api-service-7d8f' },
  { id: 'ready', time: '12:04:03', level: 'INFO', source: 'web-client', message: 'Health check passed', detail: 'The web container returned HTTP 200 for its health check.', origin: 'Docker / web-client' },
  { id: 'slow', time: '12:04:06', level: 'WARN', source: SAMPLE_RELEASE.service, message: 'Upstream response slow: 842ms', detail: 'An upstream request took 842ms. Inspect nearby events to see whether the slowdown persisted.', origin: 'Kubernetes / api-service-7d8f' },
  { id: 'timeout', time: '12:04:09', level: 'ERROR', source: SAMPLE_RELEASE.service, message: 'Database connection timed out', detail: 'A database connection exceeded the configured timeout. Check connection availability and compare logs around the latest release.', origin: 'Kubernetes / api-service-7d8f' },
  { id: 'recovered', time: '12:04:12', level: 'INFO', source: SAMPLE_RELEASE.service, message: 'Database connection restored', detail: 'The next connection attempt succeeded. Review the preceding warning and error to understand the interruption.', origin: 'Kubernetes / api-service-7d8f' },
] as const;

// Public landing copy. Sample values are illustrative and never come from customer accounts.
export const brand = 'OpsPilot';
export const seo = {
  title: 'OpsPilot — Developer Platform & Control Plane',
  description: 'Follow each deployment from commit to production. See service health and logs alongside every release.',
  url: 'https://opspilot.jestin16.dev/',
  image: 'opspilot-social.png',
  imageAlt: 'OpsPilot developer control plane. Less noise. More control.',
};

export const nav = [
  ['How it works', '#architecture'], ['Platform', '#platform'], ['Integrations', '#integrations'],
  ['Pricing', '#pricing'], ['FAQ', '#faq'],
] as const;
export const links = {
  home: 'OpsPilot home', main: 'Skip to content', primary: 'Primary navigation', mobile: 'Mobile navigation',
  open: 'Open menu', close: 'Close menu', login: 'Log in', signup: 'Start free', console: 'Launch console',
  explore: 'Explore OpsPilot', account: 'Your workspace', top: 'Back to top', create: 'Create your workspace',
};
export const hero = {
  eyebrow: 'The developer control plane', first: 'Less noise.', second: 'More control.',
  description: 'Track deployments, check pod health, and ask OpsPilot’s AI to explain errors in your logs.', start: 'Get started', explore: 'Explore the platform',
  workflow: 'Deployment workflow', sample: 'Sample release', production: 'Production',
  connect: 'Connect', deploy: 'Deploy', observe: 'Observe', pods: '8/8 pods ready',
  replay: 'Replay', replayLabel: 'Replay sample release',
  output: [`Fetching commit ${SAMPLE_RELEASE.commit} from main`, `Deploying ${SAMPLE_RELEASE.version} to production`,
    'Checking pod readiness', 'Deployment complete. All pods ready.'],
};
export const positioning = {
  label: 'How it works', title: 'From commit to production.',
  intro: 'When a service fails, see which commit went live, which pods restarted and when the first error appeared.',
  steps: [
    ['Connect your repository', 'See which branch, commit and author belong to each release.', 'deployments'],
    ['Follow the deployment', 'Track your build through production and check the pods running it.', 'infrastructure'],
    ['Trace a service issue', 'Compare an error with nearby deployments and the logs around it.', null],
  ],
} as const;

// Placeholder demo scenarios only. No API calls or live changes.
export const queue = {
  label: 'Interactive demo', title: 'Review a fix before it runs.',
  intro: 'Inspect a proposed fix, then approve it or leave it pending. This demo uses sample incidents.',
  heading: 'Pending approvals', filters: ['All', 'Kubernetes', 'Pipelines'], filterLabel: 'Filter pending approvals',
  approve: 'Approve', approved: 'approved', reset: 'Reset demo', empty: 'No pending approvals here.',
  items: [
    { id: 'api', plan: 'Replace the failing pod and wait for the new instance to pass its readiness check.', type: 1, title: 'Restart failing API pod', detail: 'api-service · production · CrashLoopBackOff' },
    { id: 'web', plan: 'Retry the same commit on a fresh runner. Keep the current deployment active.', type: 2, title: 'Rerun frontend build', detail: 'web-client · main · runner timeout' },
    { id: 'worker', plan: 'Drain the worker before restarting it. Resume processing after the health check passes.', type: 1, title: 'Restart stalled queue worker', detail: 'worker-02 · staging · readiness probe failed' },
    { id: 'test', plan: 'Run the failed suite again against the same build and save the new test report.', type: 2, title: 'Retry integration tests', detail: 'api-service · main · connection reset' },
  ],
};
export const capabilities = [
  { id: 'deployments', shortLabel: 'Deployments', description: 'Check the commit, branch and environment for each deployment.', view: 'Deployment pipeline' },
  { id: 'infrastructure', shortLabel: 'Infrastructure', description: 'Check node health, pod restarts and resource usage across the cluster.', view: 'Infrastructure overview' },
  { id: 'logs', shortLabel: 'Logs & signals', description: 'Follow container logs to see how a service responded after a release.', view: 'Service logs' },
  { id: 'access', shortLabel: 'Access & roles', description: 'Review team permissions and see who made each change.', view: 'Access and activity' },
] as const;
export const platform = {
  label: 'Platform', title: 'Inside the workspace.', intro: 'Select a card to explore a sample deployment, its infrastructure, logs and team permissions.', selector: 'Explore platform capabilities',
  workspace: 'Workspace', sample: 'Sample data', deployed: 'Deployed', commit: 'Refine request handling',
  pipeline: ['Source', 'Build', 'Checks', 'Deploy'], complete: 'Source, build, checks, and deployment complete',
  repo: 'Repository', repoName: 'acme / api-service', branch: 'Branch', branchName: 'main', environment: 'Environment',
  deploymentNote: 'Every step. One connected history.', cluster: 'Production cluster', workloads: 'Nodes & workloads',
  healthy: 'Healthy', ready: 'Ready', runtime: [['02', 'Nodes'], ['08', 'Running pods'], ['00', 'Restarts']],
  resources: [{ label: 'CPU usage', value: 24 }, { label: 'Memory usage', value: 48 }], workers: ['worker-01', 'worker-02'],
  runtimeNote: 'A clear view of the services behind your product.', stream: 'Container log stream', logProvider: 'Loki',
  query: '{ service="api-service" }', logNote: 'The details you need, with their context intact.',
  access: 'Workspace access', permissions: 'Roles & permissions', accessTag: 'RBAC',
  roles: [['Admin', 'Manage workspace and access'], ['DevOps', 'Monitor infrastructure and deployments'], ['Developer', 'Manage projects and integrations']],
  audit: 'Audit trail', recorded: 'Deployment recorded', owner: 'DevOps · 2m ago', accessNote: 'Clear permissions. Accountable changes.',
};
export const logs = {
  label: 'Observability', title: 'What changed in production?',
  intro: 'Select an event to see its source and the nearest release. Filter for errors to find the database timeout.',
  name: 'Service logs', filter: 'Filter sample logs', all: 'All events', errors: 'Errors only', time: 'Time / level', event: 'Event',
  group: 'Sample log events', select: 'Select an event to inspect it', details: 'Selected event details', detailTitle: 'Event details',
  service: 'Service', source: 'Source', timestamp: 'Timestamp', level: 'Level', release: 'Nearby deployment',
  other: 'web-client · v1.6.2', utc: 'UTC', releaseTime: '12:03 UTC', note: 'Timing adds context. It does not establish the cause.',
  open: 'Open log explorer', count: (n: number) => `Showing ${n} of ${SAMPLE_EVENTS.length} sample events`,
};
export const settings = {
  sources: ['Pod health', 'Pipeline events', 'Service logs'],
  descriptions: ['Restarts and failed health checks', 'Build failures and retries', 'Timeouts and application errors'],
  label: 'Alert settings', title: 'Group alerts that arrive together.',
  intro: 'Drag the slider or the chart marker. Alerts within the same time window form one group.',
  slider: 'Grouping window', unit: 'min', alerts: 'Sample alerts', groups: 'Groups', grouped: 'Grouped with others',
  // Placeholder alert arrival times in minutes since the start of the demo.
  times: [0, 2, 7, 9, 11, 18, 20, 28, 30, 33, 39, 40, 43, 51, 55, 59],
};
export const integrations = {
  label: 'Integrations', title: 'Works with your stack.', intro: 'Connect your build pipeline, containers and monitoring tools. Send alerts to the people on call.',
  tools: [
    ['GitHub', 'Connect commits and workflow runs.'], ['Docker', 'Check containers and their logs.'],
    ['Kubernetes', 'See cluster and pod health.'], ['Prometheus', 'Track service metrics.'],
    ['Grafana Loki', 'Search container logs.'], ['Jenkins', 'Follow CI builds.'],
    ['Slack', 'Send alerts to a channel.'], ['PagerDuty', 'Route incidents to on-call teams.'],
  ],
};
export const perspective = {
  // PLACEHOLDER. Replace with a verified quote and permission before attributing it to a customer.
  label: 'Sample scenarios by role',
  quotes: [
    { name: 'Alex', role: 'On-call engineer', text: 'When the API timed out, I could see the release and the first failed request side by side.' },
    { name: 'Sam', role: 'Platform lead', text: 'I can check the commit, the cluster and the pods before I approve a restart.' },
    { name: 'Jo', role: 'Developer', text: 'The build failed on the runner. I could retry it without pushing another commit.' },
  ],
  stats: [
    [integrations.tools.length, 'Integrations shown'], [capabilities.length, 'Workspace views in the demo'],
    [platform.roles.length, 'Workspace roles'],
  ],
} as const;
export const pricing = {
  // PLACEHOLDER prices and packaging. No published paid plans were found in the project.
  title: 'Pricing', note: 'Sample plans and prices for this demo. No purchase is available.',
  billing: 'Billing period', monthly: 'Monthly', annual: 'Annual', perMonth: '/ month', perYear: '/ year',
  plans: [
    { name: 'Solo', description: 'Track releases for your own projects.', month: 0, year: 0, features: ['Repository connection', 'Deployment history', 'Service logs'] },
    { name: 'Team', description: 'Review production changes with your team.', month: 29, year: 290, features: ['Cluster monitoring', 'Alert grouping', 'Runbook approvals'] },
    { name: 'Organization', description: 'Manage access across projects and teams.', month: 89, year: 890, features: ['Workspace roles', 'Audit history', 'Incident routing'] },
  ],
};
export const faq = {
  title: 'Frequently asked questions',
  items: [
    ['What does OpsPilot connect?', 'OpsPilot connects deployment history, container health, metrics and logs within each project. Start with your repository and add the tools you use in production.'],
    ['Do I have to change my CI pipeline?', 'You can track existing GitHub Actions and Jenkins builds. OpsPilot shows the release alongside the services it affects.'],
    ['Who can approve a remediation?', 'Project owners, DevOps users and admins can approve supported runbooks. OpsPilot records the action for review.'],
    ['Does the demo change my infrastructure?', 'No. The examples on this page use sample data. You can replay the release and reset approvals without connecting a project.'],
    ['Can I run OpsPilot on my own infrastructure?', 'Yes. OpsPilot includes a Docker Compose setup for the frontend, backend services and observability tools.'],
  ],
};
export const closing = 'Ready for your next release?';

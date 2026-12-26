export const brand = 'OpsPilot';
export const seo = {
  title: 'OpsPilot — Developer Platform & Control Plane',
  description: 'Follow each deployment from commit to production. See service health and logs alongside every release.',
  url: 'https://opspilot.jestin16.dev/',
  image: 'opspilot-social.png',
  imageAlt: 'OpsPilot developer control plane. Less noise. More control.',
};

export const nav = [
  ['How it works', '#architecture'], ['Platform', '#platform'],
  ['Teams', '#teams'], ['FAQ', '#faq'],
] as const;
export const links = {
  home: 'OpsPilot home', main: 'Skip to content', primary: 'Primary navigation', mobile: 'Mobile navigation',
  open: 'Open menu', close: 'Close menu', login: 'Log in', signup: 'Sign up', top: 'Back to top',
};
export const hero = {
  eyebrow: 'The developer control plane', first: 'Less noise.', second: 'More control.',
  description: 'Track deployments, check pod health, and ask OpsPilot’s AI to explain errors in your logs.', start: 'Get started', explore: 'Explore the platform',
};
export const positioning = {
  label: 'How it works', title: 'From commit to production.',
  intro: 'When a service fails, see which commit went live, which pods restarted and when the first error appeared.',
  steps: [
    ['Connect your repository', 'See which branch, commit and author belong to each release.', '#platform-preview'],
    ['Follow the deployment', 'Track your build through production and check the pods running it.', '#infrastructure'],
    ['Trace a service issue', 'Compare an error with nearby deployments and the logs around it.', '#observability'],
  ],
} as const;

export const platform = {
  title: 'One view of your stack.',
  features: [
    { id: 'platform-preview', title: 'Deployments', text: 'Follow each release from build to production. See what shipped and where a rollout stalled.' },
    { id: 'infrastructure', title: 'Service health', text: 'Check Docker containers and Kubernetes pods for restarts, failed health checks and spikes in resource use.' },
    { id: 'observability', title: 'AI log analysis', text: 'Filter live logs by service or severity. Select an error and ask Copilot what it means and what to check next.' },
  ],
} as const;

export const faq = {
  title: 'Common questions.',
  items: [
    ['Do I need to change my CI pipeline?', 'No. Connect GitHub Actions, GitLab CI or Jenkins to follow builds and deployments from your existing pipeline.'],
    ['How do I send application logs?', 'Use the Node.js SDK, or send logs directly to the ingestion API. You can also stream container logs from Docker and Kubernetes.'],
    ['How does OpsPilot group alerts?', 'OpsPilot compares signals from your tools over a time window. Related alerts appear together so you can investigate the affected service once.'],
    ['Can Copilot make changes on its own?', 'No. Copilot suggests fixes. A team member with the right permissions must approve restarts and rollbacks.'],
    ['Can I host OpsPilot myself?', 'Yes. You can run OpsPilot and its observability tools on your own infrastructure with Docker Compose.'],
  ],
};
export const closing = 'Ready for your next release?';

export const incident = {
  title: 'From alert to recovery.',
  intro: 'One outage can trigger alerts across several tools. OpsPilot groups related alerts so your team can investigate them together.',
  steps: [
    ['Trace the issue', 'See which services are affected and what changed just before the first alert.'],
    ['Review the fix', 'Copilot suggests a next step. An authorized teammate decides whether to restart a service or roll back a release.'],
    ['Confirm recovery', 'Check service health after the fix and see which alerts still need attention.'],
  ],
} as const;

export const integrations = [
  { name: 'Builds', tools: ['GitHub Actions', 'GitLab CI', 'Jenkins'] },
  { name: 'Infrastructure', tools: ['Docker', 'Kubernetes', 'AWS'] },
  { name: 'Monitoring', tools: ['Prometheus', 'Grafana', 'Loki'] },
  { name: 'Notifications', tools: ['Slack', 'Discord', 'PagerDuty'] },
] as const;

export const teams = [
  ['Developers', 'See why a build failed and ask Copilot which part of the logs to investigate.'],
  ['DevOps engineers', 'Check affected pods, review the proposed fix and approve a restart or rollback.'],
  ['Admins', 'Manage project access and review the audit trail to see who approved each change.'],
] as const;

import React from 'react';
import {
  Rocket, Server, Activity, Cpu, Layers, Box, ScrollText,
  Bug, Globe, Database, MessageSquare, Bell, Webhook,
} from 'lucide-react';

export const PROVIDER_ICONS: Record<string, React.ReactNode> = {
  DOCKER: <Box className="w-4 h-4 text-sky-500" />,
  KUBERNETES: <Cpu className="w-4 h-4 text-blue-500" />,
  AWS: <Server className="w-4 h-4 text-amber-500" />,
  VERCEL: <Layers className="w-4 h-4 text-op-fg" />,
  ORACLE_CLOUD: <Server className="w-4 h-4 text-rose-500" />,
  GITHUB: <Rocket className="w-4 h-4 text-purple-500" />,
  GITLAB: <Rocket className="w-4 h-4 text-orange-500" />,
  BITBUCKET: <Rocket className="w-4 h-4 text-blue-600" />,
  PROMETHEUS: <Activity className="w-4 h-4 text-orange-500" />,
  LOKI: <ScrollText className="w-4 h-4 text-emerald-500" />,
  SENTRY: <Bug className="w-4 h-4 text-rose-500" />,
  DATADOG: <Activity className="w-4 h-4 text-purple-600" />,
  GRAFANA: <Activity className="w-4 h-4 text-orange-500" />,
  CLOUDFLARE: <Globe className="w-4 h-4 text-amber-500" />,
  POSTGRESQL: <Database className="w-4 h-4 text-sky-600" />,
  REDIS: <Database className="w-4 h-4 text-rose-600" />,
  TERRAFORM_CLOUD: <Layers className="w-4 h-4 text-indigo-600" />,
  SLACK: <MessageSquare className="w-4 h-4 text-violet-600" />,
  DISCORD: <MessageSquare className="w-4 h-4 text-indigo-500" />,
  MICROSOFT_TEAMS: <MessageSquare className="w-4 h-4 text-blue-600" />,
  PAGERDUTY: <Bell className="w-4 h-4 text-emerald-600" />,
  WEBHOOK: <Webhook className="w-4 h-4 text-op-muted" />,
};

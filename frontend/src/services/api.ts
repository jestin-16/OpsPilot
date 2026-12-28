import axios, { AxiosError, type AxiosRequestConfig, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { z } from 'zod';
import type { ProjectIntegration } from './projectApi';
import { LoginSchema, RegisterSchema } from '../lib/authValidation';
import { ProjectFieldsSchema } from '../lib/formValidation';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

// Axios Instance with Credentials for httpOnly Cookies
export const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request Interceptor: Attach Access Token
axiosInstance.interceptors.request.use((config) => {
  const token = localStorage.getItem('opspilot_token');
  if (token && config.headers) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// Response Interceptor: 401 Auto-Refresh Loop
let isRefreshing = false;
let failedQueue: Array<{ resolve: (token: string) => void; reject: (err: unknown) => void }> = [];

const processQueue = (error: unknown, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else if (token) {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

axiosInstance.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;

    // Only 401 means the access token is missing or expired. A 403 is a valid user who isn't allowed to do
    // this; refreshing wouldn't change that, and a failed refresh would wrongly sign them out.
    const isAuthError = error.response?.status === 401;
    // config is absent when the request never got built; there is nothing to retry then.
    if (isAuthError && originalRequest && !originalRequest._retry && !originalRequest.url?.includes('/auth/login') && !originalRequest.url?.includes('/auth/register') && !originalRequest.url?.includes('/auth/refresh') && !originalRequest.url?.includes('/auth/logout')) {
      originalRequest._retry = true;

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({
            resolve: (token: string) => {
              if (originalRequest.headers) {
                originalRequest.headers['Authorization'] = `Bearer ${token}`;
              }
              resolve(axiosInstance(originalRequest));
            },
            reject: (err) => reject(err),
          });
        });
      }

      isRefreshing = true;

      try {
        const { data } = await axios.post<AuthResponse>(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true });
        localStorage.setItem('opspilot_token', data.token);
        localStorage.setItem('opspilot_user', JSON.stringify({ id: data.id, name: data.name, email: data.email, roles: data.roles }));

        processQueue(null, data.token);
        isRefreshing = false;

        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${data.token}`;
        }
        return axiosInstance(originalRequest);
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        isRefreshing = false;
        const hadSession = localStorage.getItem('opspilot_has_session') === 'true' || Boolean(localStorage.getItem('opspilot_token'));
        localStorage.removeItem('opspilot_token');
        localStorage.removeItem('opspilot_user');
        localStorage.removeItem('opspilot_has_session');
        localStorage.removeItem('opspilot_current_project');
        const publicPaths = ['/', '/login', '/signup'];
        if (hadSession && !publicPaths.includes(window.location.pathname)) {
          window.location.href = '/login';
        }
        return Promise.reject(refreshErr);
      }
    }

    return Promise.reject(error);
  }
);

// Zod Validation Schemas (Item 5.2)
export { LoginSchema, RegisterSchema, SignupSchema } from '../lib/authValidation';

export const ProjectSchema = ProjectFieldsSchema.extend({
  awsLogGroupName: z.string().optional(),
  githubRepoName: z.string().optional(),
  lokiAppLabel: z.string().optional(),
  ociLogGroupOcid: z.string().optional(),
  credentialsJson: z.string().optional(),
});

// TypeScript Interfaces
export interface User {
  id: number;
  name: string;
  email: string;
  roles: string[];
}

export interface AuthResponse {
  token: string;
  tokenType: string;
  id: number;
  name: string;
  email: string;
  roles: string[];
}

export interface RegistrationResponse {
  email: string;
  message: string;
  verificationRequired: boolean;
}

export interface Project {
  id: number;
  projectName: string;
  /** Alias of projectName from the project-first API. */
  name?: string;
  slug?: string;
  environment?: 'dev' | 'staging' | 'prod';
  description: string;
  repositoryUrl: string;
  ownerId: number;
  ownerName: string;
  ownerEmail: string;
  /** Always null: OpsPilot observes projects, it does not host them. */
  deployedUrl: string | null;
  awsLogGroupName?: string;
  githubRepoName?: string;
  lokiAppLabel?: string;
  ociLogGroupOcid?: string;
  credentialsJson?: string;
  status: string;
  createdAt: string;
}

export interface PagedResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
}

/** Where a deployment record came from. SIMULATED rows were made by the old, removed simulator. */
export type DeploymentSource = 'MANUAL' | 'GITHUB' | 'CI' | 'SIMULATED';

/** Statuses OpsPilot records; SIMULATED rows may still carry the simulator's old values. */
export type DeploymentStatus = 'In progress' | 'Succeeded' | 'Failed' | 'Inactive';

export interface Deployment {
  id: number;
  projectId: number;
  projectName: string;
  /** The OpsPilot user who recorded it; null for deployments reported by GitHub. */
  deployedById: number | null;
  /** That user's name, or the GitHub login of whoever deployed. */
  deployedByName: string | null;
  version: string;
  environment: string;
  service?: string | null;
  status: string;
  deployedAt: string;
  source: DeploymentSource;
  url: string | null;
  actor: string | null;
}

export interface DeploymentInput {
  version: string;
  environment: string;
  service?: string;
  status?: DeploymentStatus;
  url?: string;
}

export interface DeploymentInsights {
  riskCheck?: { id: number; score: number; level: string; strategy: string; checkedAt?: string | null } | null;
  sloBreaches: Array<{
    id: number;
    sloId: number;
    sloName: string;
    breachType: string;
    observedValue: number;
    targetValue: number;
    burnRate: number;
    attributionSummary: string;
    detectedAt?: string | null;
  }>;
  incidents: Array<{
    id: number;
    title: string;
    severity: string;
    status: string;
    environment?: string | null;
    blastRadius?: string | null;
  }>;
}

export interface Pod {
  podId: number;
  podName?: string;
  namespace?: string;
  nodeName: string;
  podStatus: string;
  cpuUsage: string | null;
  memoryUsage: string | null;
}

export interface LogEntry {
  logId: number;
  sourceService: string;
  logLevel: string;
  message: string;
  timestamp: string;
  providerSource?: string;
  project?: {
    id: number;
    projectName: string;
  };
  deployment?: {
    id: number;
    version: string;
    environment: string;
  };
}

export interface NotificationItem {
  incidentId?: number | null;
  notificationId: number;
  message: string;
  title?: string;
  aiExplanation?: string;
  aiRemediation?: string;
  pipelineRunId?: number | null;
  projectId?: number | null;
  sourceType?: string | null;
  type: string;
  read: boolean;
  createdAt: string;
}

export interface NotificationItemDto extends NotificationItem {
  tool?: string;
  groupCount?: number;
  groupHasUnread?: boolean;
  groupLatestCreatedAt?: string | null;
}

export interface NotificationFeedResponse {
  items: NotificationItemDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface NotificationSummaryResponse {
  totalCount: number;
  unreadCount: number;
  unreadAiCount: number;
  latestUnreadAiAlert: NotificationItemDto | null;
  toolCounts: Record<string, number>;
}

export interface NotificationFeedParams {
  projectId?: number | null;
  cursor?: string | null;
  limit?: number;
  unreadOnly?: boolean;
  tool?: string;
  search?: string;
  groupByIncident?: boolean;
}

export interface NotificationGroupParams {
  cursor?: string | null;
  limit?: number;
  unreadOnly?: boolean;
  tool?: string;
  search?: string;
}

export interface MetricPoint {
  time: string;
  cpu: number;
  memory: number;
  requests: number;
}

export interface MetricsData {
  cpuUsagePercent: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  activeRequests: number;
  totalDeployments: number;
  history: MetricPoint[];
  source?: string;
  status?: 'AVAILABLE' | 'UNAVAILABLE' | string;
  error?: string;
}

export interface IntegrationStatus {
  provider: string;
  enabled: boolean;
  status: string;
  message?: string;
  checkedAt: string;
}

export interface IntegrationHealthResponse {
  overallStatus: string;
  integrations: IntegrationStatus[];
}

export interface PodSummary {
  name: string;
  namespace: string;
  phase: string;
  nodeName: string;
  restartCount: number;
  ready: boolean;
}

export interface KubernetesSummaryResponse {
  status: string;
  error?: string;
  nodeCount: number;
  healthyNodeCount: number;
  podCount: number;
  runningPodCount: number;
  pendingPodCount: number;
  failedPodCount: number;
  pods: PodSummary[];
}

export interface KubernetesClusterOverview {
  status: 'Healthy' | 'Disconnected' | string;
  message?: string;
  nodeCount: number;
  podCount: number;
  runningPods: number;
  failedPods: number;
}

export interface KubernetesNode {
  name: string;
  status: 'Ready' | 'NotReady' | 'Unknown' | string;
  role: 'control-plane' | 'worker' | '<none>' | string;
  version: string;
  createdAt: string;
}

export interface KubernetesServiceItem {
  name: string;
  namespace: string;
  type: string;
  clusterIP: string;
  createdAt: string;
}

export interface KubernetesNamespace {
  name: string;
  status: string;
  createdAt: string;
}

export interface KubernetesEnhancedPod {
  name: string;
  namespace: string;
  status: string;
  node: string;
  createdAt: string;
  restartCount: number;
  cpuUsage?: string | null;
  memoryUsage?: string | null;
}

export interface KubernetesContainerSpec {
  name: string;
  image: string;
  ports?: Array<{ containerPort?: number; protocol?: string; name?: string }>;
  resources?: Record<string, unknown>;
}

export interface KubernetesPodStatus {
  phase?: string;
  podIP?: string;
  hostIP?: string;
  startTime?: string;
  containerStatuses?: Array<{
    name?: string;
    ready?: boolean;
    restartCount?: number;
    image?: string;
  }>;
}

export interface KubernetesPodSpec {
  nodeName?: string;
  containers?: KubernetesContainerSpec[];
}

export interface KubernetesEvent {
  type?: string;
  reason?: string;
  message?: string;
  lastTimestamp?: string;
  eventTime?: string;
  count?: number;
}

export interface KubernetesPodDetails {
  metadata?: {
    name?: string;
    namespace?: string;
    creationTimestamp?: string;
    labels?: Record<string, string>;
  };
  status?: KubernetesPodStatus;
  spec?: KubernetesPodSpec;
  restartCount: number;
  logs: string;
  events?: KubernetesEvent[];
  cpuUsage?: string | null;
  memoryUsage?: string | null;
}

export type PipelineSourceProvider = 'GITHUB_ACTIONS' | 'JENKINS';

export interface PipelineSource {
  id: number;
  name: string;
  provider: PipelineSourceProvider;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  repoFullName?: string;
  baseUrl?: string;
  jobName?: string;
  username?: string;
  projectId?: number;
  hasAccessToken: boolean;
  hasApiToken: boolean;
  /** Always the literal mask when a token exists; real values are never returned. */
  accessToken?: string;
  apiToken?: string;
  webhookPath: string;
  lastRunAt?: string;
  /** Only present on create / reveal / regenerate responses. */
  webhookSecret?: string;
}

export interface PipelineSourceInput {
  name: string;
  provider: PipelineSourceProvider;
  enabled?: boolean;
  repoFullName?: string;
  accessToken?: string;
  baseUrl?: string;
  jobName?: string;
  username?: string;
  apiToken?: string;
  projectId?: number | null;
}

export interface PipelineRun {
  runId: number;
  project?: { id: number; projectName: string } | null;
  source?: { id: number; name: string; provider: PipelineSourceProvider } | null;
  eventType: string;
  branch: string;
  commitSha: string;
  commitMessage: string;
  author: string;
  status: string;
  exitCode?: number;
  durationMs?: number;
  repoUrl?: string;
  buildLogs?: string;
  workflowName?: string;
  htmlUrl?: string;
  jobsSummaryJson?: string;
  aiErrorCategory?: string;
  aiRootCause?: string;
  aiRemediation?: string;
  aiAnalyzedAt?: string;
  createdAt: string;
}

export interface PullRequestLog {
  id: number;
  projectId?: number;
  projectName?: string;
  prNumber: number;
  title: string;
  state: string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  headSha?: string;
  htmlUrl?: string;
  bodySummary?: string;
  checksStatus?: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  mergedAt?: string;
  updatedAt: string;
  createdAt: string;
}

export interface CommitLog {
  commitLogId: number;
  commitSha: string;
  branchName: string;
  author: string;
  message: string;
  timestamp: string;
  projectId?: number;
  projectName?: string;
}

export interface AiDeepLink {
  label: string;
  path: string;
}

export interface AiAgentStep {
  tool: string;
  summary: string;
  ok: boolean;
}

export interface AiActionProposal {
  proposalId: string;
  actionKind: string;
  title: string;
  description: string;
  projectId?: number | null;
  incidentId?: number | null;
  pipelineRunId?: number | null;
  payload?: Record<string, unknown>;
  requiresApproval: boolean;
}

export interface AiHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiDiagnosisResponse {
  incidentId?: number | null;
  projectId?: number | null;
  pipelineRunId?: number | null;
  links?: AiDeepLink[];
  agentSteps?: AiAgentStep[];
  actionProposals?: AiActionProposal[];
  query: string;
  rootCause: string;
  confidence: string;
  summary: string;
  suggestedRemediation: string;
  correlatedDeploymentId: number | null;
  correlatedDeploymentVersion: string | null;
  correlatedLogs: LogEntry[];
  engineModel?: string;
  inferenceLatencyMs?: number;
}

export interface IntegrationSettings {
  id?: number;
  providerType: string;
  name: string;
  configJson: string;
  active: boolean;
  createdAt?: string;
}
export interface AdminOverview { userCount: number; activeUserCount: number; projectCount: number; integrationCount: number; auditEventCount: number; }
export interface AuditLog { id: number; actorName: string; actorEmail?: string; action: string; resourceType: string; resourceId?: string; details?: string; timestamp: string; }
export interface PlatformSetting { id: number; settingKey: string; settingValue: string; updatedAt: string; }

/** GET /users (UserResponse). */
export interface PlatformUser {
  id: number;
  name: string;
  email: string;
  isActive: boolean | null;
  createdAt: string;
  roles: string[];
}

export interface ReliabilitySource {
  id: string;
  name: string;
  environment: string;
  target: number | null;
}

export interface ReliabilityHistory {
  capacity: string[];
  success: Partial<Record<'1h' | '24h' | '168h',number>>;
  observedHours: number;
}

export interface RiskLevelCalibration {
  level: 'Low' | 'Medium' | 'High' | 'Incomplete';
  completed: number;
  failed: number;
}

export interface RiskFactor {
  factor: string;
  points: number;
  detail: string;
}

export interface RiskCalibrationSummary {
  totalLinked: number;
  totalFailed: number;
  observedFailureRatePct: number | null;
  calibratedFailureRatePct: number | null;
  calibrated: boolean;
  guidance: string;
}

export interface RiskAssessment {
  score: number;
  level: 'Low' | 'Medium' | 'High' | 'Incomplete';
  strategy: string;
  completed: number;
  failed: number;
  alerts: number;
  severe: number;
  resources: number;
  unhealthy: number;
  utilization: Partial<Record<'cpu' | 'memory' | 'egress', number>>;
  calibration?: RiskLevelCalibration[];
  factors?: RiskFactor[];
  calibrationSummary?: RiskCalibrationSummary;
}

export interface SavedRiskCheck {
  id: number;
  projectId: number;
  version: string;
  environment: string;
  service: string | null;
  score: number;
  level: 'Low' | 'Medium' | 'High' | 'Incomplete';
  strategy: string;
  completed: number;
  failed: number;
  alerts: number;
  severe: number;
  resources: number;
  unhealthy: number;
  checkedAt: string;
}

export interface TimelinePage {
  entries: { kind: string; ref: string; at: string; service?: string; environment?: string; text: string }[];
  asOf: string;
  more: boolean;
}

export interface PredictiveSignalSnapshot {
  project: number;
  signal: string;
  label: string;
  unit: string;
  current: number;
  baselineMean: number;
  stddev: number;
  threshold: number;
  slopePerMin: number;
  etaToSaturationMinutes: number | null;
  baselineSamples: number;
  recentSamples: number;
  activeCondition: 'SPIKE' | 'FORECAST' | 'SUSTAINED' | null;
  detail: string | null;
}

export interface PersistedAnomalySignal {
  incidentId: number;
  incidentTitle: string;
  incidentStatus: string;
  signal: string;
  condition: string;
  detail: string;
  updatedAt: string | null;
}

export interface PredictiveAnomalyOverview {
  projectId: number;
  telemetryAvailable: boolean;
  signals: PredictiveSignalSnapshot[];
  activeSignals: PersistedAnomalySignal[];
}

export interface InvestigationReport {
  recordedAt: string;
  finding: string;
  evidence: string[];
}

export interface RemediationRunbook {
  runbookId: string;
  title: string;
  actionType: string;
  targetProvider: string;
  targetResource: string;
  expectedImpact: string;
  requiredRole: string;
  integrationConfigured: boolean;
  steps: string[];
  defaultParameters: Record<string, string>;
}

export interface RemediationExecutionRecord {
  id: number;
  incidentId: number;
  projectId: number;
  runbookId: string;
  actionType: string;
  targetProvider: string;
  targetResource: string;
  expectedImpact: string;
  requiredRole: string;
  approved: boolean;
  approvedById?: number | null;
  approvedByName?: string | null;
  status: string;
  beforeState?: string | null;
  afterState?: string | null;
  outcomeMessage: string;
  executedAt: string;
}

export interface RemediationOverview {
  runbooks: RemediationRunbook[];
  history: RemediationExecutionRecord[];
}

export interface Incident {
  id: number;
  title: string;
  description?: string | null;
  severity: string;
  status: string;
  project?: Pick<Project, 'id' | 'projectName'> | null;
  affectedService?: string | null;
  affectedResources?: string | null;
  environment?: string | null;
  blastRadius?: string | null;
  blastRadiusScore?: number | null;
  alertCount?: number | null;
  createdAt: string;
  startedAt?: string | null;
  resolvedAt?: string | null;
  timeline?: string | null;
  createdBy?: Pick<User, 'id' | 'name' | 'email'> | null;
  relatedDeployment?: Pick<Deployment, 'id' | 'version' | 'environment'> | null;
  relatedPipelineRun?: Pick<PipelineRun, 'runId' | 'commitMessage'> | null;
}

export interface IncidentInput {
  title: string;
  description?: string;
  severity: string;
  projectId: number;
  affectedService?: string;
  deploymentId?: number;
  pipelineRunId?: number;
}

export interface Alert {
  id: number;
  alertRuleId?: number | null;
  projectId?: number | null;
  resource?: string | null;
  environment?: string | null;
  service?: string | null;
  eventType: string;
  message?: string | null;
  severity: string;
  status: string;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface AlertCorrelationConfig {
  windowMinutes: number;
  blastRadiusWeight: number;
  criticalServices: string[];
}

export interface AlertClusterSummary {
  incidentId: number;
  title: string;
  severity: string;
  status: string;
  environment?: string | null;
  affectedService?: string | null;
  affectedResources?: string | null;
  blastRadius: string;
  blastRadiusScore: number;
  alertCount: number;
  startedAt?: string | null;
}

export interface AlertRecurrenceStat {
  environment: string;
  target: string;
  eventType: string;
  occurrenceCount: number;
  incidentCount: number;
  lastSeenAt?: string | null;
}

export interface AlertCorrelationSummary {
  config: AlertCorrelationConfig;
  activeClusters: AlertClusterSummary[];
  recurrenceStats: AlertRecurrenceStat[];
}

export interface AwsServiceSpend {
  serviceName: string;
  totalUsd: number;
  currency: string;
  latestEnd: string;
}

export interface CapacityCostRecommendation {
  severity: string;
  title: string;
  detail: string;
  estimatedMonthlySavingsUsd?: number | null;
}

export interface CapacityCostSummary {
  awsIntegrationConnected: boolean;
  awsIntegrationId?: number | null;
  billingDataAvailable: boolean;
  total30dUsd: number;
  projectedMonthlyUsd: number;
  observedBillingDays: number;
  serviceBreakdown: AwsServiceSpend[];
  utilizationSignals: string[];
  recommendations: CapacityCostRecommendation[];
}

export interface SloBreachAttribution {
  id: number;
  sloId: number;
  breachType: string;
  observedValue: number;
  targetValue: number;
  burnRate: number;
  attributedDeploymentId?: number | null;
  attributedIncidentId?: number | null;
  attributionSummary: string;
  detectedAt: string;
}

export interface SloObjectiveStatus {
  id: number;
  projectId: number;
  name: string;
  service: string;
  environment: string;
  sourceId?: string | null;
  probeUrl?: string | null;
  availabilityTarget: number;
  latencyTargetMs: number;
  errorRateMaxPct: number;
  windowHours: number;
  telemetryAvailable: boolean;
  currentAvailabilityPct?: number | null;
  currentErrorRatePct?: number | null;
  currentLatencyMs?: number | null;
  burnRate?: number | null;
  breaching: boolean;
  recentBreaches: SloBreachAttribution[];
}

export interface InfrastructureEvent {
  id: string;
  timestamp: string;
  projectId?: number | null;
  integrationId?: number | null;
  provider?: string | null;
  resourceId?: string | null;
  eventType: string;
  severity?: string | null;
  message?: string | null;
  metadata?: string | null;
}

/** A provider resource discovered by an integration (GET /resources). */
export interface PlatformResource {
  id: number;
  projectId: number;
  integrationId?: number | null;
  provider: string;
  providerResourceId: string;
  resourceType: string;
  name: string;
  status: string;
  region?: string | null;
  environment?: string | null;
  createdAt: string;
  updatedAt: string;
  metadata?: string | null;
}

export interface LogSource {
  sourceId: number;
  sourceName: string;
  ingestionMode: string;
  fieldMapping: string;
  authMethod: string;
  authConfig?: string;
  pollEndpointUrl?: string;
  pollIntervalSeconds?: number;
  isActive: boolean;
  lastPolledAt?: string;
  createdAt?: string;
}

// Push-model Docker sources (agent pushes logs/metrics with a per-source token)
export type DockerSourceStatus = 'WAITING' | 'ACTIVE' | 'STALE';
export interface DockerSource {
  id: string;
  projectId: number;
  name: string;
  environment: string;
  type: 'DOCKER';
  tokenPrefix: string;
  status: DockerSourceStatus;
  lastSeenAt?: string;
  createdAt: string;
  ingestPath: string;
  /** Present only in the create / rotate-token response. */
  token?: string;
  agentConfig?: string;
  dockerComposeSnippet?: string;
}

export type LogLevelName = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
export interface LogQueryParams {
  project?: number;
  environment?: string;
  source?: string;
  container?: string;
  level?: LogLevelName;
  text?: string;
  from?: string;
  to?: string;
  limit?: number;
}
export interface LogQueryEntry {
  timestamp: string;
  tsNanos: string;
  level: LogLevelName;
  message: string;
  projectId: number;
  environment: string;
  sourceId: string;
  sourceName: string;
  container: string;
}
export interface LogQueryResult {
  entries: LogQueryEntry[];
  count: number;
  limit: number;
  truncated: boolean;
  from: string;
  to: string;
}

export const api = {
  // Auth
  register: async (data: z.infer<typeof RegisterSchema>): Promise<RegistrationResponse> => {
    const validated = RegisterSchema.parse(data);
    const res = await axiosInstance.post<RegistrationResponse>('/auth/register', validated);
    return res.data;
  },

  login: async (data: z.infer<typeof LoginSchema>): Promise<AuthResponse> => {
    const validated = LoginSchema.parse(data);
    const res = await axiosInstance.post<AuthResponse>('/auth/login', validated);
    return res.data;
  },

  googleLogin: async (data: { idToken: string; role?: string }): Promise<AuthResponse> => {
    const res = await axiosInstance.post<AuthResponse>('/auth/google-login', data);
    return res.data;
  },

  refreshSession: async (): Promise<AuthResponse> => {
    const res = await axios.post<AuthResponse>(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true });
    return res.data;
  },

  logout: async (): Promise<void> => {
    await axiosInstance.post('/auth/logout');
  },

  getCurrentUser: async (): Promise<User> => {
    const res = await axiosInstance.get<User>('/users/me');
    return res.data;
  },

  updateCurrentUser: async (data: { name: string; email: string }): Promise<User> => {
    const res = await axiosInstance.put<User>('/users/me', data);
    return res.data;
  },

  // User Management
  getAllUsers: async (): Promise<PlatformUser[]> => {
    const res = await axiosInstance.get<PlatformUser[]>('/users');
    return res.data;
  },

  updateUserRoles: async (id: number, roles: string[]): Promise<PlatformUser> => {
    const res = await axiosInstance.put<PlatformUser>(`/users/${id}/roles`, { roles });
    return res.data;
  },

  setUserStatus: async (id: number, active: boolean): Promise<PlatformUser> => {
    const res = await axiosInstance.patch<PlatformUser>(`/users/${id}/status`, { active });
    return res.data;
  },

  // Projects
  getProjects: async (): Promise<Project[]> => {
    const projects: Project[] = [];
    for (let page = 0; ; page++) {
      const result = await api.getPaginatedProjects(page, 100);
      projects.push(...result.content);
      if (result.last || !result.content.length || page + 1 >= (result.totalPages ?? 1)) return projects;
    }
  },

  getAdminProjects: async (): Promise<Project[]> => {
    const res = await axiosInstance.get<Project[]>('/admin/projects');
    return res.data;
  },

  getPaginatedProjects: async (page = 0, size = 10, sortBy = 'id', sortDir = 'asc'): Promise<PagedResponse<Project>> => {
    const res = await axiosInstance.get<PagedResponse<Project>>(`/projects?page=${page}&size=${size}&sortBy=${sortBy}&sortDir=${sortDir}`);
    return res.data;
  },

  getProjectById: async (id: number): Promise<Project> => {
    const res = await axiosInstance.get<Project>(`/projects/${id}`);
    return res.data;
  },

  createProject: async (data: Pick<z.infer<typeof ProjectSchema>, 'projectName' | 'description' | 'repositoryUrl' | 'environment'>): Promise<Project> => {
    const validated = ProjectSchema.pick({ projectName: true, description: true, repositoryUrl: true, environment: true }).parse(data);
    const res = await axiosInstance.post<Project>('/projects', {
      projectName: validated.projectName.trim(),
      description: validated.description?.trim() || null,
      repositoryUrl: validated.repositoryUrl?.trim() || null,
      environment: validated.environment,
    });
    return res.data;
  },

  updateProject: async (id: number, data: Partial<z.infer<typeof ProjectSchema>> & { status?: string }): Promise<Project> => {
    const res = await axiosInstance.put<Project>(`/projects/${id}`, data);
    return res.data;
  },

  deleteProject: async (id: number): Promise<void> => {
    await axiosInstance.delete(`/projects/${id}`);
  },

  // Deployments
  getDeployments: async (projectId: number): Promise<Deployment[]> => {
    const res = await axiosInstance.get<Deployment[]>(`/projects/${projectId}/deployments`);
    return res.data;
  },

  getAllDeployments: async (): Promise<Deployment[]> => {
    const res = await axiosInstance.get<Deployment[]>('/deployments');
    return res.data;
  },

  getDeployment: async (id: number): Promise<Deployment> => {
    const res = await axiosInstance.get<Deployment>(`/deployments/${id}`);
    return res.data;
  },

  getDeploymentLogs: async (id: number): Promise<LogEntry[]> => {
    const res = await axiosInstance.get<LogEntry[]>(`/deployments/${id}/logs`);
    return res.data;
  },

  /** Records a deployment that happened elsewhere (OpsPilot does not run deployments). */
  recordDeployment: async (projectId: number, data: DeploymentInput): Promise<Deployment> => {
    const res = await axiosInstance.post<Deployment>(`/projects/${projectId}/deployments`, data);
    return res.data;
  },

  // Kubernetes
  getKubernetesPods: async (): Promise<Pod[]> => {
    const res = await axiosInstance.get<Pod[]>('/kubernetes/pods');
    return res.data;
  },

  getKubernetesOverview: async (): Promise<KubernetesClusterOverview> => {
    const res = await axiosInstance.get<KubernetesClusterOverview>('/kubernetes/overview');
    return res.data;
  },

  getKubernetesNodes: async (): Promise<KubernetesNode[]> => {
    const res = await axiosInstance.get<KubernetesNode[]>('/kubernetes/nodes');
    return res.data;
  },

  getKubernetesServices: async (): Promise<KubernetesServiceItem[]> => {
    const res = await axiosInstance.get<KubernetesServiceItem[]>('/kubernetes/services');
    return res.data;
  },

  getKubernetesNamespaces: async (): Promise<KubernetesNamespace[]> => {
    const res = await axiosInstance.get<KubernetesNamespace[]>('/kubernetes/namespaces');
    return res.data;
  },

  getEnhancedPods: async (): Promise<KubernetesEnhancedPod[]> => {
    const res = await axiosInstance.get<KubernetesEnhancedPod[]>('/kubernetes/enhanced-pods');
    return res.data;
  },

  getKubernetesPodDetails: async (namespace: string, name: string): Promise<KubernetesPodDetails> => {
    const res = await axiosInstance.get<KubernetesPodDetails>(`/kubernetes/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`);
    if (!res.data?.metadata?.name) throw new Error('Pod details are unavailable');
    return res.data;
  },

  // Logs
  getLogs: async (params?: { providerName?: string; sourceService?: string; projectId?: number; logLevel?: string; query?: string; limit?: number }): Promise<LogEntry[]> => {
    const res = await axiosInstance.get<LogEntry[]>('/logs', { params });
    return res.data;
  },

  getDockerSources: async (): Promise<DockerSource[]> => {
    const res = await axiosInstance.get<DockerSource[]>('/monitoring/sources');
    return res.data;
  },

  createDockerSource: async (data: { projectId: number; name: string; environment: string }): Promise<DockerSource> => {
    const res = await axiosInstance.post<DockerSource>('/monitoring/sources', data);
    return res.data;
  },

  deleteDockerSource: async (id: string): Promise<void> => {
    await axiosInstance.delete(`/monitoring/sources/${id}`);
  },

  getDockerSourceAgentConfig: async (id: string): Promise<DockerSource> => {
    const res = await axiosInstance.get<DockerSource>(`/monitoring/sources/${id}/agent-config`);
    return res.data;
  },

  queryLogs: async (params: LogQueryParams, signal?: AbortSignal): Promise<LogQueryResult> => {
    const res = await axiosInstance.get<LogQueryResult>('/logs/query', { params, signal });
    return res.data;
  },

  createLog: async (data: { sourceService: string; logLevel: string; message: string }): Promise<LogEntry> => {
    const res = await axiosInstance.post<LogEntry>('/logs', data);
    return res.data;
  },

  getCommits: async (projectId?: number | 'ALL'): Promise<CommitLog[]> => {
    if (!projectId || projectId === 'ALL' || projectId === -1 || (typeof projectId === 'number' && projectId <= 0)) {
      const res = await axiosInstance.get<CommitLog[]>('/commits');
      return res.data;
    }
    const res = await axiosInstance.get<CommitLog[]>(`/commits/project/${projectId}`);
    return res.data;
  },

  syncCommits: async (projectId?: number | 'ALL'): Promise<{ synced_count: number; warning?: string }> => {
    if (!projectId || projectId === 'ALL' || projectId === -1 || (typeof projectId === 'number' && projectId <= 0)) {
      const res = await axiosInstance.post<{ synced_count: number; warning?: string }>('/commits/sync');
      return res.data;
    }
    const res = await axiosInstance.post<{ synced_count: number; warning?: string }>(`/commits/project/${projectId}/sync`);
    return res.data;
  },

  getPullRequests: async (projectId?: number | 'ALL'): Promise<PullRequestLog[]> => {
    if (!projectId || projectId === 'ALL' || projectId === -1 || (typeof projectId === 'number' && projectId <= 0)) {
      const res = await axiosInstance.get<PullRequestLog[]>('/commits/pulls');
      return res.data;
    }
    const res = await axiosInstance.get<PullRequestLog[]>(`/commits/project/${projectId}/pulls`);
    return res.data;
  },

  syncAllGitHub: async (projectId?: number | 'ALL'): Promise<{
    synced_count: number;
    synced_commits: number;
    synced_pulls: number;
    synced_runs: number;
    analyzed_failures: number;
    warning?: string;
  }> => {
    if (!projectId || projectId === 'ALL' || projectId === -1 || (typeof projectId === 'number' && projectId <= 0)) {
      const res = await axiosInstance.post('/commits/sync-all');
      return res.data;
    }
    const res = await axiosInstance.post(`/commits/project/${projectId}/sync-all`);
    return res.data;
  },

  // Notifications
  getNotifications: async (projectId?: number | null): Promise<NotificationItem[]> => {
    const res = await axiosInstance.get<NotificationItem[]>('/notifications', {
      params: projectId != null ? { projectId } : undefined,
    });
    return res.data;
  },

  getNotificationFeed: async (
    params: NotificationFeedParams = {},
    signal?: AbortSignal,
  ): Promise<NotificationFeedResponse> => {
    const query: Record<string, string | number | boolean> = {};
    if (params.projectId != null) query.projectId = params.projectId;
    if (params.cursor) query.cursor = params.cursor;
    if (params.limit != null) query.limit = params.limit;
    if (params.unreadOnly) query.unreadOnly = true;
    if (params.tool && params.tool !== 'all') query.tool = params.tool;
    const trimmedSearch = params.search?.trim();
    if (trimmedSearch) query.search = trimmedSearch;
    if (params.groupByIncident) query.groupByIncident = true;
    const res = await axiosInstance.get<NotificationFeedResponse>('/notifications/feed', {
      params: query,
      signal,
    });
    return res.data;
  },

  getNotificationSummary: async (
    projectId?: number | null,
    signal?: AbortSignal,
  ): Promise<NotificationSummaryResponse> => {
    const res = await axiosInstance.get<NotificationSummaryResponse>('/notifications/summary', {
      params: projectId != null ? { projectId } : undefined,
      signal,
    });
    return res.data;
  },

  getIncidentGroupNotifications: async (
    projectId: number,
    incidentId: number,
    params: NotificationGroupParams = {},
    signal?: AbortSignal,
  ): Promise<NotificationFeedResponse> => {
    const query: Record<string, string | number | boolean> = {};
    if (params.cursor) query.cursor = params.cursor;
    if (params.limit != null) query.limit = params.limit;
    if (params.unreadOnly) query.unreadOnly = true;
    if (params.tool && params.tool !== 'all') query.tool = params.tool;
    const trimmedSearch = params.search?.trim();
    if (trimmedSearch) query.search = trimmedSearch;
    const res = await axiosInstance.get<NotificationFeedResponse>(
      `/notifications/groups/${projectId}/${incidentId}`,
      { params: query, signal },
    );
    return res.data;
  },

  markNotificationRead: async (id: number): Promise<NotificationItem> => {
    const res = await axiosInstance.put<NotificationItem>(`/notifications/${id}/read`);
    return res.data;
  },

  analyzeNotification: async (id: number): Promise<NotificationItem> => {
    const res = await axiosInstance.post<NotificationItem>(`/notifications/${id}/analyze`);
    return res.data;
  },

  markAllNotificationsRead: async (projectId?: number | null): Promise<void> => {
    await axiosInstance.put('/notifications/read-all', null, {
      params: projectId != null ? { projectId } : undefined,
    });
  },

  // Monitoring
  getMetrics: async (providerName = 'local'): Promise<MetricsData> => {
    const res = await axiosInstance.get<MetricsData>(`/monitoring/metrics?providerName=${encodeURIComponent(providerName)}`);
    return res.data;
  },

  getIntegrationHealth: async (): Promise<IntegrationHealthResponse> => {
    const res = await axiosInstance.get<IntegrationHealthResponse>('/monitoring/integrations');
    return res.data;
  },

  getClusterSummary: async (): Promise<KubernetesSummaryResponse> => {
    const res = await axiosInstance.get<KubernetesSummaryResponse>('/monitoring/cluster');
    return res.data;
  },

  probeUrl: async <T,>(url: string, signal?: AbortSignal, projectId?: number | null): Promise<T> => {
    const params = new URLSearchParams({ url });
    if (projectId != null) params.set('projectId', String(projectId));
    const res = await axiosInstance.get<T>(`/monitoring/probe?${params.toString()}`, { signal });
    return res.data;
  },

  // CI/CD
  getPipelineRuns: async (): Promise<PipelineRun[]> => {
    const res = await axiosInstance.get<PipelineRun[]>('/cicd/runs');
    return res.data;
  },

  getPipelineRun: async (runId: number): Promise<PipelineRun> => {
    const res = await axiosInstance.get<PipelineRun>(`/cicd/runs/${runId}`);
    return res.data;
  },

  getPipelineRunLogs: async (runId: number): Promise<{
    runId: number;
    status: string;
    exitCode: number;
    logs: string;
    durationMs: number;
    workflowName?: string;
    htmlUrl?: string;
    jobsSummaryJson?: string;
    aiErrorCategory?: string;
    aiRootCause?: string;
    aiRemediation?: string;
    aiAnalyzedAt?: string;
  }> => {
    const res = await axiosInstance.get(`/cicd/runs/${runId}/logs`);
    return res.data;
  },

  analyzePipelineRun: async (runId: number): Promise<PipelineRun> => {
    const res = await axiosInstance.post<PipelineRun>(`/cicd/runs/${runId}/analyze`);
    return res.data;
  },

  getPipelineSources: async (): Promise<PipelineSource[]> => {
    const res = await axiosInstance.get<PipelineSource[]>('/cicd/sources');
    return res.data;
  },

  createPipelineSource: async (input: PipelineSourceInput): Promise<PipelineSource> => {
    const res = await axiosInstance.post<PipelineSource>('/cicd/sources', input);
    return res.data;
  },

  updatePipelineSource: async (id: number, input: PipelineSourceInput): Promise<PipelineSource> => {
    const res = await axiosInstance.put<PipelineSource>(`/cicd/sources/${id}`, input);
    return res.data;
  },

  deletePipelineSource: async (id: number): Promise<void> => {
    await axiosInstance.delete(`/cicd/sources/${id}`);
  },

  testPipelineSource: async (id: number): Promise<{ success: boolean; message: string }> => {
    const res = await axiosInstance.post(`/cicd/sources/${id}/test`);
    return res.data;
  },

  revealPipelineSourceSecret: async (id: number): Promise<PipelineSource> => {
    const res = await axiosInstance.post<PipelineSource>(`/cicd/sources/${id}/reveal-secret`);
    return res.data;
  },

  regeneratePipelineSourceSecret: async (id: number): Promise<PipelineSource> => {
    const res = await axiosInstance.post<PipelineSource>(`/cicd/sources/${id}/regenerate-secret`);
    return res.data;
  },

  // AI Assistant
  queryAiAssistant: async (data: {
    prompt: string;
    deploymentId?: number;
    projectId?: number;
    history?: AiHistoryItem[];
  }): Promise<AiDiagnosisResponse> => {
    const res = await axiosInstance.post<AiDiagnosisResponse>('/ai/query', data);
    return res.data;
  },
  chatAiAssistant: async (data: { prompt: string; deploymentId?: number }): Promise<{ reply: string; model: string; inferenceTimeMs: number }> => {
    const res = await axiosInstance.post<{ reply: string; model: string; inferenceTimeMs: number }>('/ai/chat', data);
    return res.data;
  },
  classifyLog: async (logMessage: string): Promise<{ category: string; severity: string; confidence: number }> => {
    const res = await axiosInstance.post<{ category: string; severity: string; confidence: number }>('/ai/classify', { logMessage });
    return res.data;
  },
  classifyLogsBatch: async (logMessages: string[]): Promise<{
    results: { category: string; severity: string; confidence: number }[];
    engineMode: string;
    inferenceTimeMs: number;
  }> => {
    const res = await axiosInstance.post('/ai/classify/batch', { logMessages });
    return res.data;
  },
  getAiHealth: async (): Promise<{
    status: string;
    service: string;
    ready: boolean;
    model: string;
    engine_mode?: string;
    agent_mode?: string;
    ollama_ready?: boolean;
    ollama_model?: string | null;
    classes?: number;
    warmup_ms?: number;
  }> => {
    const res = await axiosInstance.get('/ai/health');
    return res.data;
  },
  getAiModelInfo: async (): Promise<{
    model_name: string;
    architecture: string;
    accuracy: string;
    device: string;
    privacy: string;
    remediation_model?: string;
    agent_runtime?: string;
    ollama_ready?: boolean;
    ollama_model?: string | null;
    macro_f1?: number;
    engine_mode?: string;
    classes?: number;
    warmup_ms?: number;
  }> => {
    const res = await axiosInstance.get('/ai/model-info');
    return res.data;
  },
  getAiMetrics: async (): Promise<{
    engine_mode: string;
    ready: boolean;
    remediation_ready: boolean;
    vocab_size: number;
    classes: number;
    warmup_ms?: number;
    test_accuracy: number;
    macro_f1: number;
    benchmark?: {
      onnxruntime_int8?: { mean_ms: number; p95_ms: number; throughput_req_per_sec: number; model_size_mb: number };
    };
  }> => {
    const res = await axiosInstance.get('/ai/metrics');
    return res.data;
  },
  checkAiDrift: async (data?: { projectId?: number; samples?: string[] }): Promise<{
    sample_count: number;
    oov_rate_pct: number;
    avg_confidence_pct: number;
    drift_status: string;
    recommendation: string;
  }> => {
    const res = await axiosInstance.post('/ai/drift-check', data || {});
    return res.data;
  },
  getAiCapabilities: async (): Promise<{
    ready: boolean;
    remediation_ready: boolean;
    engine_mode: string;
    tokenizer_version?: number;
    temperature?: number;
    classes_count: number;
    classes?: string[];
    feature_map: Record<string, { feature: string; endpoints: string[]; models: string[]; classes: string | string[] }>;
  }> => {
    const res = await axiosInstance.get('/ai/capabilities');
    return res.data;
  },
  assessDeploymentRisk: async (data: {
    projectId?: number;
    projectName?: string;
    version?: string;
    environment?: string;
    logs?: string[];
    openIncidents?: number;
    activeAlerts?: number;
    recentFailedPipelines?: number;
    sloBurnRate?: number;
    costDeltaPct?: number;
    filesChanged?: number;
  }): Promise<{
    projectName: string;
    version: string;
    environment: string;
    riskScore: number;
    riskLevel: string;
    dominantCategory: string;
    topSignals: string[];
    recommendations: string[];
    engineModel: string;
    inferenceLatencyMs?: number;
    evidenceMeta?: {
      source: string;
      projectId?: number;
      observedLogsCount?: number;
      latestLogAt?: string | null;
      gaps?: string[];
      collectedAt?: string;
    };
  }> => {
    const res = await axiosInstance.post('/ai/assess-risk', data);
    return res.data;
  },

  // Incidents
  getIncidents: async (projectId?: number): Promise<Incident[]> => {
    const url = projectId && projectId !== -1 ? `/incidents?projectId=${projectId}` : '/incidents';
    const res = await axiosInstance.get<Incident[]>(url);
    return res.data;
  },

  getIncidentById: async (id: number): Promise<Incident> => {
    const res = await axiosInstance.get<Incident>(`/incidents/${id}`);
    return res.data;
  },

  reliabilitySources: async (project: number): Promise<ReliabilitySource[]> =>
    (await axiosInstance.get<ReliabilitySource[]>(`/projects/${project}/reliability`)).data,

  reliabilityHistory: async (project: number, source: string): Promise<ReliabilityHistory> =>
    (await axiosInstance.get<ReliabilityHistory>(`/projects/${project}/reliability/${source}`)).data,

  saveReliabilityTarget: async (project: number, source: string, target: number) =>
    axiosInstance.put(`/projects/${project}/reliability/${source}`, {target}),

  getDeploymentRisk: async (project: number, environment: string, service?: string): Promise<RiskAssessment> => {
    const trimmedService = service?.trim();
    const params = trimmedService ? { environment, service: trimmedService } : { environment };
    const res = await axiosInstance.get<RiskAssessment>(`/projects/${project}/deployments/risk`, { params });
    return res.data;
  },

  saveDeploymentRiskCheck: async (
    project: number,
    data: { version: string; environment: string; service?: string },
  ): Promise<SavedRiskCheck> => {
    const res = await axiosInstance.post<SavedRiskCheck>(`/projects/${project}/deployments/risk/checks`, data);
    return res.data;
  },

  getProjectTimeline: async (project: number, params: {
    page: number; hours: number; service: string; environment: string; asOf?: string
  }): Promise<TimelinePage> => {
    const res = await axiosInstance.get<TimelinePage>(`/projects/${project}/timeline`, { params });
    return res.data;
  },

  getProjectAnomalies: async (project: number): Promise<PredictiveAnomalyOverview> => {
    const res = await axiosInstance.get<PredictiveAnomalyOverview>(`/projects/${project}/anomalies`);
    return res.data;
  },

  getInvestigations: async (id: number): Promise<InvestigationReport[]> => {
    const res = await axiosInstance.get<InvestigationReport[]>(`/incidents/${id}/investigations`);
    return res.data;
  },

  verifyRecovery: async (id: number, approved: boolean): Promise<InvestigationReport> => {
    const res = await axiosInstance.post<InvestigationReport>(`/incidents/${id}/verify-recovery`, { approved });
    return res.data;
  },

  investigate: async (id: number): Promise<InvestigationReport> => {
    const res = await axiosInstance.post<InvestigationReport>(`/incidents/${id}/investigations`);
    return res.data;
  },

  getRemediations: async (id: number): Promise<RemediationOverview> => {
    const res = await axiosInstance.get<RemediationOverview>(`/incidents/${id}/remediations`);
    return res.data;
  },

  executeRemediation: async (
    id: number,
    payload: {
      approved: boolean;
      runbookId: string;
      actionType: string;
      targetProvider: string;
      targetResource: string;
      parameters?: Record<string, string>;
    }
  ): Promise<RemediationExecutionRecord> => {
    const res = await axiosInstance.post<RemediationExecutionRecord>(`/incidents/${id}/remediations/execute`, payload);
    return res.data;
  },

  createIncident: async (data: IncidentInput): Promise<Incident> => {
    const res = await axiosInstance.post<Incident>('/incidents', data);
    return res.data;
  },

  updateIncidentStatus: async (id: number, status: string): Promise<Incident> => {
    const res = await axiosInstance.put<Incident>(`/incidents/${id}/status`, { status });
    return res.data;
  },

  // Integration Settings
  saveIntegration: async (data: IntegrationSettings): Promise<IntegrationSettings> => {
    const res = await axiosInstance.post<IntegrationSettings>('/integrations', data);
    return res.data;
  },

  getIntegrationsByProject: async (projectId: number): Promise<ProjectIntegration[]> => {
    const res = await axiosInstance.get<ProjectIntegration[]>(`/projects/${projectId}/integrations`);
    return res.data;
  },

  // Log Sources
  getLogSources: async (projectId: number): Promise<LogSource[]> => {
    const res = await axiosInstance.get<LogSource[]>(`/projects/${projectId}/log-sources`);
    return res.data;
  },

  createLogSource: async (projectId: number, data: Partial<LogSource>): Promise<LogSource> => {
    const res = await axiosInstance.post<LogSource>(`/projects/${projectId}/log-sources`, data);
    return res.data;
  },

  updateLogSource: async (sourceId: number, data: Partial<LogSource>): Promise<LogSource> => {
    const res = await axiosInstance.put<LogSource>(`/log-sources/${sourceId}`, data);
    return res.data;
  },

  deleteLogSource: async (sourceId: number): Promise<void> => {
    await axiosInstance.delete(`/log-sources/${sourceId}`);
  },

  testLogSourceMapping: async (sourceId: number, payload: string): Promise<LogEntry> => {
    const res = await axiosInstance.post<LogEntry>(`/log-sources/${sourceId}/test`, payload, {
      headers: { 'Content-Type': 'text/plain' },
    });
    return res.data;
  },

  getLogSourceStatus: async (sourceId: number): Promise<{ hasReceivedFirstEvent: boolean; lastEventAt: string | null }> => {
    const res = await axiosInstance.get(`/log-sources/${sourceId}/status`);
    return res.data;
  },

  getAlerts: async (): Promise<Alert[]> => {
    const res = await axiosInstance.get<Alert[]>('/alerts');
    return res.data;
  },

  getEvents: async (): Promise<InfrastructureEvent[]> => {
    const res = await axiosInstance.get<InfrastructureEvent[]>('/events');
    return res.data;
  },

  getResources: async (projectId?: number): Promise<PlatformResource[]> => {
    const url = projectId && projectId !== -1 && projectId > 0 ? `/projects/${projectId}/resources` : '/resources';
    const res = await axiosInstance.get<PlatformResource[]>(url);
    return res.data;
  },

  completeProjectSetup: async (projectId: number): Promise<Project> => {
    const res = await axiosInstance.put<Project>(`/projects/${projectId}/complete-setup`);
    return res.data;
  },
  getAdminOverview: async (): Promise<AdminOverview> => (await axiosInstance.get('/admin/overview')).data,
  getAuditLogs: async (): Promise<AuditLog[]> => (await axiosInstance.get('/admin/audit-logs')).data,
  getAdminIntegrations: async (): Promise<IntegrationSettings[]> => (await axiosInstance.get('/admin/integrations')).data,
  saveAdminIntegration: async (data: Omit<IntegrationSettings, 'id' | 'createdAt'>): Promise<IntegrationSettings> => (await axiosInstance.post('/admin/integrations', data)).data,
  deleteAdminIntegration: async (id: number): Promise<void> => { await axiosInstance.delete(`/admin/integrations/${id}`); },
  getPlatformSettings: async (): Promise<PlatformSetting[]> => (await axiosInstance.get('/admin/settings')).data,
  savePlatformSetting: async (key: string, value: string): Promise<PlatformSetting> => (await axiosInstance.put(`/admin/settings/${encodeURIComponent(key)}`, { value })).data,
  
  // Kubernetes Log Watcher APIs
  getWatcherPods: async (): Promise<WatcherPodSummary[]> => {
    const res = await axiosInstance.get<WatcherPodSummary[]>('/pods');
    return res.data;
  },

  getWatcherLogs: async (
    namespace: string,
    pod: string,
    params?: { container?: string; tail?: number; since?: string; level?: string }
  ): Promise<ParsedWatcherLogLine[]> => {
    const res = await axiosInstance.get<ParsedWatcherLogLine[]>(`/logs/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}`, {
      params,
    });
    return res.data;
  },

  getClusterHealthSummary: async (windowMinutes: number = 15): Promise<ClusterHealthSummary> => {
    const res = await axiosInstance.get<ClusterHealthSummary>('/health/summary', {
      params: { windowMinutes },
    });
    return res.data;
  },

  getWatcherStatus: async (): Promise<WatcherStatus> => {
    const res = await axiosInstance.get<WatcherStatus>('/health/watcher');
    return res.data;
  },

  getWatcherStreamUrl: (namespace: string, pod: string, container?: string, tail: number = 100): string => {
    const token = localStorage.getItem('opspilot_token') || '';
    const base = API_BASE_URL.endsWith('/api/v1') 
      ? API_BASE_URL.slice(0, -3) // converts http://.../api/v1 to http://.../api
      : API_BASE_URL;
    const url = new URL(`${base}/logs/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}/stream`, window.location.origin);
    if (container && container !== 'ALL') url.searchParams.set('container', container);
    if (tail > 0) url.searchParams.set('tail', tail.toString());
    if (token) url.searchParams.set('token', token);
    return url.toString();
  },

  // Generic methods
  getAlertCorrelation: async (projectId: number): Promise<AlertCorrelationSummary> => {
    const res = await axiosInstance.get<AlertCorrelationSummary>(`/projects/${projectId}/alert-correlation`);
    return res.data;
  },
  updateAlertCorrelationConfig: async (projectId: number, config: AlertCorrelationConfig): Promise<AlertCorrelationConfig> => {
    const res = await axiosInstance.put<AlertCorrelationConfig>(`/projects/${projectId}/alert-correlation/config`, config);
    return res.data;
  },
  getCapacityCost: async (projectId: number): Promise<CapacityCostSummary> => {
    const res = await axiosInstance.get<CapacityCostSummary>(`/projects/${projectId}/capacity-cost`);
    return res.data;
  },
  syncAwsCosts: async (projectId: number, days: number = 30): Promise<CapacityCostSummary> => {
    const res = await axiosInstance.post<CapacityCostSummary>(`/projects/${projectId}/capacity-cost/sync-aws`, { days });
    return res.data;
  },
  importBillingCosts: async (
    projectId: number,
    entries: Array<{ periodStart: string; periodEnd: string; serviceName: string; usageType?: string; amountUsd: number; currency?: string }>
  ): Promise<CapacityCostSummary> => {
    const res = await axiosInstance.post<CapacityCostSummary>(`/projects/${projectId}/capacity-cost/import`, { entries });
    return res.data;
  },
  getSlos: async (projectId: number): Promise<SloObjectiveStatus[]> => {
    const res = await axiosInstance.get<SloObjectiveStatus[]>(`/projects/${projectId}/slos`);
    return res.data;
  },
  createSlo: async (
    projectId: number,
    payload: {
      name: string;
      service: string;
      environment: string;
      sourceId?: string | null;
      probeUrl?: string | null;
      availabilityTarget: number;
      latencyTargetMs: number;
      errorRateMaxPct?: number;
      windowHours?: number;
    }
  ): Promise<SloObjectiveStatus> => {
    const res = await axiosInstance.post<SloObjectiveStatus>(`/projects/${projectId}/slos`, payload);
    return res.data;
  },
  deleteSlo: async (projectId: number, sloId: number): Promise<void> => {
    await axiosInstance.delete(`/projects/${projectId}/slos/${sloId}`);
  },
  evaluateProbeSlo: async (
    projectId: number,
    sloId: number,
    samples: Array<{ success: number; latencyMs: number }>
  ): Promise<SloObjectiveStatus> => {
    const res = await axiosInstance.post<SloObjectiveStatus>(`/projects/${projectId}/slos/${sloId}/evaluate-probe`, { samples });
    return res.data;
  },
  getDeploymentInsights: async (id: number): Promise<DeploymentInsights> => {
    const res = await axiosInstance.get<DeploymentInsights>(`/deployments/${id}/insights`);
    return res.data;
  },
  get: async <T = unknown>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> => axiosInstance.get<T>(url, config),
  post: async <T = unknown, D = unknown>(url: string, data?: D, config?: AxiosRequestConfig<D>): Promise<AxiosResponse<T>> => axiosInstance.post<T>(url, data, config),
  put: async <T = unknown, D = unknown>(url: string, data?: D, config?: AxiosRequestConfig<D>): Promise<AxiosResponse<T>> => axiosInstance.put<T>(url, data, config),
  delete: async <T = unknown>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> => axiosInstance.delete<T>(url, config),
};

export interface WatcherPodSummary {
  name: string;
  namespace: string;
  status: string;
  restarts: number;
  age: string;
  ready: string;
  podIP?: string;
  nodeName?: string;
  containers: string[];
  containerStatuses?: Record<string, string>;
  labels?: Record<string, string>;
  creationTimestamp?: string;
}

export interface CrashLoopPod {
  podName: string;
  namespace: string;
  containerName: string;
  restartCount: number;
  reason: string;
  exitCode?: number;
  message?: string;
  lastTerminationTime?: string;
}

export interface ClusterHealthSummary {
  totalPods: number;
  podsByPhase: Record<string, number>;
  totalRestarts: number;
  overallErrorRate: number;
  errorRatePerPod: Record<string, number>;
  crashLoopPods: CrashLoopPod[];
  oomKilledPods: CrashLoopPod[];
  windowMinutes: number;
  totalLogLinesAnalyzed: number;
}

export interface WatcherStatus {
  connected: boolean;
  message: string;
  lastConnectedAt: string | null;
  namespace: string;
  enabled?: boolean;
}

export interface ParsedWatcherLogLine {
  timestamp: string;
  parsedTimestamp?: string;
  namespace: string;
  pod: string;
  container: string;
  level: string;
  message: string;
  raw?: string;
}


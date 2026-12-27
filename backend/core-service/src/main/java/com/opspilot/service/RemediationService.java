package com.opspilot.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.impl.CicdConnector;
import com.opspilot.connector.impl.DockerConnector;
import com.opspilot.connector.impl.KubernetesConnector;
import com.opspilot.entity.*;
import com.opspilot.enums.ProviderType;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.DeploymentRepository;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.security.ProjectScope;
import com.opspilot.validation.FormChecks;
import io.kubernetes.client.openapi.ApiClient;
import io.kubernetes.client.openapi.apis.AppsV1Api;
import io.kubernetes.client.openapi.apis.CoreV1Api;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class RemediationService {

    public record RunbookOption(
            String runbookId,
            String title,
            String actionType,
            String targetProvider,
            String targetResource,
            String expectedImpact,
            String requiredRole,
            boolean integrationConfigured,
            List<String> steps,
            Map<String, String> defaultParameters
    ) {}

    public record ExecutionRecord(
            Long id,
            Long incidentId,
            Long projectId,
            String runbookId,
            String actionType,
            String targetProvider,
            String targetResource,
            String expectedImpact,
            String requiredRole,
            boolean approved,
            Long approvedById,
            String approvedByName,
            String status,
            String beforeState,
            String afterState,
            String outcomeMessage,
            LocalDateTime executedAt
    ) {}

    public record ExecuteRequest(
            boolean approved,
            String runbookId,
            String actionType,
            String targetProvider,
            String targetResource,
            Map<String, String> parameters
    ) {}

    public record RemediationOverview(List<RunbookOption> runbooks, List<ExecutionRecord> history) {}

    private final IncidentRepository incidents;
    private final IntegrationRepository integrations;
    private final DeploymentRepository deployments;
    private final PipelineRunRepository pipelineRuns;
    private final ProjectScope scope;
    private final JdbcTemplate db;
    private final ObjectMapper objectMapper;
    private final DockerConnector dockerConnector;
    private final KubernetesConnector kubernetesConnector;
    private final CicdConnector cicdConnector;

    @Autowired(required = false)
    private ApiClient kubeApiClient;

    @Autowired
    public RemediationService(IncidentRepository incidents,
                              IntegrationRepository integrations,
                              DeploymentRepository deployments,
                              PipelineRunRepository pipelineRuns,
                              ProjectScope scope,
                              JdbcTemplate db,
                              ObjectMapper objectMapper,
                              DockerConnector dockerConnector,
                              KubernetesConnector kubernetesConnector,
                              CicdConnector cicdConnector) {
        this.incidents = incidents;
        this.integrations = integrations;
        this.deployments = deployments;
        this.pipelineRuns = pipelineRuns;
        this.scope = scope;
        this.db = db;
        this.objectMapper = objectMapper;
        this.dockerConnector = dockerConnector;
        this.kubernetesConnector = kubernetesConnector;
        this.cicdConnector = cicdConnector;
    }

    @Transactional(readOnly = true)
    public RemediationOverview overview(Long incidentId, User user) {
        Incident incident = loadAuthorized(incidentId, user);
        return new RemediationOverview(suggestRunbooks(incident), history(incidentId));
    }

    @Transactional
    public ExecutionRecord execute(Long incidentId, ExecuteRequest request, User user) {
        if (request == null || !request.approved()) {
            throw new IllegalArgumentException("Explicit human approval is required before executing remediation");
        }
        Incident incident = loadAuthorized(incidentId, user);
        Project project = incident.getProject();
        if (!canExecute(project, user)) {
            throw new ForbiddenException("Only DEVOPS, ADMIN, or the project owner may approve remediation execution");
        }

        String actionType = normalizeRequired(request.actionType(), "Action type is required").toUpperCase(Locale.ROOT);
        String runbookId = request.runbookId() == null || request.runbookId().isBlank() ? "MANUAL-" + actionType : request.runbookId().trim();
        String provider = normalizeRequired(request.targetProvider(), "Target provider is required").toUpperCase(Locale.ROOT);
        String target = request.targetResource() == null || request.targetResource().isBlank()
                ? defaultTarget(incident)
                : request.targetResource().trim();
        requireSingleLine(runbookId, "Runbook ID", 64);
        requireSingleLine(target, "Target resource", 255);
        Map<String, String> params = request.parameters() != null ? request.parameters() : Map.of();
        for (Map.Entry<String, String> entry : params.entrySet()) {
            requireSingleLine(entry.getKey(), "Parameter key", 64);
            requireSingleLine(entry.getValue(), "Parameter value", 255);
        }
        String requiredRole = "ADMIN / DEVOPS / OWNER";
        String expectedImpact = expectedImpactFor(actionType, target, params);

        String status;
        String beforeState = "";
        String afterState = "";
        String outcomeMessage;

        try {
            Outcome outcome = switch (actionType) {
                case "K8S_RESTART_POD" -> executeK8sRestartPod(project.getId(), target, params);
                case "K8S_SCALE_DEPLOYMENT" -> executeK8sScale(project.getId(), target, params);
                case "DOCKER_RESTART_CONTAINER" -> executeDocker(project.getId(), target, "restart");
                case "DOCKER_START_CONTAINER" -> executeDocker(project.getId(), target, "start");
                case "PIPELINE_RERUN" -> executePipelineRerun(project.getId(), incident, params);
                case "DEPLOYMENT_ROLLBACK" -> executeDeploymentRollback(project, incident, target, params, user);
                default -> throw new IllegalArgumentException("Unsupported remediation action: " + actionType);
            };
            status = "SUCCEEDED";
            beforeState = outcome.beforeState();
            afterState = outcome.afterState();
            outcomeMessage = outcome.message();
            appendIncidentTimeline(incident, String.format("Guided remediation [%s] approved by %s: %s",
                    actionType, actorLabel(user), outcomeMessage));
            incidents.save(incident);
        } catch (RuntimeException ex) {
            status = "FAILED";
            outcomeMessage = ex.getMessage() != null && !ex.getMessage().isBlank()
                    ? ex.getMessage()
                    : "Remediation execution failed";
        }

        String safeBefore = com.opspilot.security.credential.CredentialMasker.mask(beforeState);
        String safeAfter = com.opspilot.security.credential.CredentialMasker.mask(afterState);
        String safeOutcome = com.opspilot.security.credential.CredentialMasker.mask(outcomeMessage);

        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        db.update("""
                INSERT INTO remediation_executions (
                    incident_id, project_id, runbook_id, action_type, target_provider, target_resource,
                    expected_impact, required_role, approved, approved_by_id, approved_by_name,
                    status, before_state, after_state, outcome_message, executed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                incident.getId(), project.getId(), runbookId, actionType, provider, target,
                expectedImpact, requiredRole, true, user != null ? user.getId() : null, actorLabel(user),
                status, safeBefore, safeAfter, safeOutcome, Timestamp.valueOf(now));

        String auditAction = "SUCCEEDED".equals(status) ? "REMEDIATION_EXECUTED" : "REMEDIATION_FAILED";
        db.update("""
                INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details, timestamp)
                VALUES (?, ?, 'INCIDENT', ?, ?, ?)
                """,
                user != null ? user.getId() : null,
                auditAction,
                String.valueOf(incident.getId()),
                actionType + " on " + provider + "/" + target + " -> " + status + ": " + safeOutcome,
                Timestamp.valueOf(now));

        List<ExecutionRecord> rows = history(incident.getId());
        return rows.get(0);
    }

    private record Outcome(String beforeState, String afterState, String message) {}

    private Outcome executeK8sRestartPod(Long projectId, String target, Map<String, String> params) {
        String namespace = params.getOrDefault("namespace", "default");
        String podName = params.getOrDefault("podName", target);
        Optional<Integration> k8s = findIntegration(projectId, ProviderType.KUBERNETES);
        if (k8s.isPresent()) {
            var res = kubernetesConnector.deletePod(toConfig(k8s.get()), namespace, podName);
            return new Outcome(res.beforeState(), res.afterState(), res.message());
        }
        if (kubeApiClient != null) {
            try {
                CoreV1Api core = new CoreV1Api(kubeApiClient);
                var pod = core.readNamespacedPod(podName, namespace).execute();
                String phase = pod.getStatus() != null && pod.getStatus().getPhase() != null ? pod.getStatus().getPhase() : "Unknown";
                core.deleteNamespacedPod(podName, namespace).execute();
                return new Outcome("phase=" + phase, "Terminating",
                        "Deleted pod '" + podName + "' in namespace '" + namespace + "' via cluster client.");
            } catch (Exception e) {
                throw new IllegalStateException("Kubernetes pod restart failed: " + e.getMessage(), e);
            }
        }
        throw new IllegalStateException("No connected Kubernetes integration or cluster client configured for this project");
    }

    private Outcome executeK8sScale(Long projectId, String target, Map<String, String> params) {
        String namespace = params.getOrDefault("namespace", "default");
        String deploymentName = params.getOrDefault("deploymentName", target);
        int replicas = parseReplicas(params.getOrDefault("replicas", "2"));
        Optional<Integration> k8s = findIntegration(projectId, ProviderType.KUBERNETES);
        if (k8s.isPresent()) {
            var res = kubernetesConnector.scaleDeployment(toConfig(k8s.get()), namespace, deploymentName, replicas);
            return new Outcome(res.beforeState(), res.afterState(), res.message());
        }
        if (kubeApiClient != null) {
            try {
                AppsV1Api apps = new AppsV1Api(kubeApiClient);
                var scale = apps.readNamespacedDeploymentScale(deploymentName, namespace).execute();
                int current = scale.getSpec() != null && scale.getSpec().getReplicas() != null ? scale.getSpec().getReplicas() : -1;
                if (scale.getSpec() != null) scale.getSpec().setReplicas(replicas);
                apps.replaceNamespacedDeploymentScale(deploymentName, namespace, scale).execute();
                return new Outcome("replicas=" + current, "replicas=" + replicas,
                        "Scaled deployment '" + deploymentName + "' in namespace '" + namespace + "' from " + current + " to " + replicas + ".");
            } catch (Exception e) {
                throw new IllegalStateException("Kubernetes deployment scale failed: " + e.getMessage(), e);
            }
        }
        throw new IllegalStateException("No connected Kubernetes integration or cluster client configured for this project");
    }

    private Outcome executeDocker(Long projectId, String target, String action) {
        Integration docker = findIntegration(projectId, ProviderType.DOCKER)
                .orElseThrow(() -> new IllegalStateException("No Docker integration configured for this project"));
        var res = dockerConnector.executeContainerAction(toConfig(docker), target, action);
        return new Outcome(res.beforeState(), res.afterState(), res.message());
    }

    private Outcome executePipelineRerun(Long projectId, Incident incident, Map<String, String> params) {
        Optional<Integration> cicd = findIntegration(projectId, ProviderType.CICD);
        if (cicd.isEmpty()) {
            cicd = findIntegration(projectId, ProviderType.GITHUB);
        }
        Integration integration = cicd
                .orElseThrow(() -> new IllegalStateException("No CI/CD or GitHub Actions integration configured for this project"));
        String externalRunId = params.get("externalRunId");
        if ((externalRunId == null || externalRunId.isBlank()) && incident.getRelatedPipelineRun() != null) {
            externalRunId = incident.getRelatedPipelineRun().getExternalRunId();
        }
        if ((externalRunId == null || externalRunId.isBlank()) && params.containsKey("pipelineRunId")) {
            long runId = Long.parseLong(params.get("pipelineRunId"));
            externalRunId = pipelineRuns.findById(runId)
                    .filter(r -> r.getProject() != null && projectId.equals(r.getProject().getId()))
                    .map(PipelineRunEntity::getExternalRunId)
                    .orElse(null);
        }
        var res = cicdConnector.rerunPipeline(toConfig(integration), externalRunId);
        return new Outcome(res.beforeState(), res.afterState(), res.message());
    }

    private Outcome executeDeploymentRollback(Project project, Incident incident, String target,
                                              Map<String, String> params, User user) {
        List<Deployment> history = deployments.findByProjectOrderByDeployedAtDesc(project);
        Deployment related = incident.getRelatedDeployment();
        String env = params.getOrDefault("environment",
                related != null && related.getEnvironment() != null ? related.getEnvironment()
                        : incident.getEnvironment() != null ? incident.getEnvironment() : "Production");
        String svc = params.getOrDefault("service",
                related != null && related.getService() != null ? related.getService()
                        : incident.getAffectedService() != null ? incident.getAffectedService() : "");

        String requestedVersion = params.get("targetVersion");
        Optional<Deployment> priorStable = history.stream()
                .filter(d -> !"SIMULATED".equalsIgnoreCase(d.getSource()))
                .filter(d -> env.equalsIgnoreCase(d.getEnvironment()))
                .filter(d -> svc.isBlank() || svc.equalsIgnoreCase(d.getService()))
                .filter(d -> Deployment.SUCCEEDED.equalsIgnoreCase(d.getStatus()))
                .filter(d -> related == null || !Objects.equals(d.getId(), related.getId()))
                .filter(d -> related == null || !Objects.equals(d.getVersion(), related.getVersion()))
                .findFirst();

        String rollbackVersion = (requestedVersion != null && !requestedVersion.isBlank())
                ? requestedVersion.trim()
                : priorStable.map(Deployment::getVersion)
                .orElseThrow(() -> new IllegalStateException("No previous stable release found in " + env + " to roll back to"));

        String beforeState = related != null
                ? related.getVersion() + " (" + related.getStatus() + ")"
                : "current=" + target;
        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        if (related != null && !Deployment.INACTIVE.equalsIgnoreCase(related.getStatus())) {
            related.setStatus(Deployment.INACTIVE);
            related.setUpdatedAt(now);
            deployments.save(related);
        }

        Deployment rollback = new Deployment(project, user, rollbackVersion, env, Deployment.SUCCEEDED);
        rollback.setService(svc.isBlank() ? null : svc);
        rollback.setSource(Deployment.SOURCE_MANUAL);
        rollback.setActor(actorLabel(user));
        rollback.setDeployedAt(now);
        rollback.setUpdatedAt(now);
        Deployment saved = deployments.save(rollback);
        return new Outcome(beforeState, rollbackVersion + " (Succeeded, #" + saved.getId() + ")",
                "Recorded rollback deployment #" + saved.getId() + " to version " + rollbackVersion + " in " + env + ".");
    }

    private List<RunbookOption> suggestRunbooks(Incident incident) {
        Long projectId = incident.getProject().getId();
        List<Integration> projectIntegrations = integrations.findByProjectId(projectId);
        Set<ProviderType> providers = new HashSet<>();
        for (Integration i : projectIntegrations) {
            if (i.getProvider() != null) providers.add(i.getProvider());
        }
        String text = ((incident.getTitle() == null ? "" : incident.getTitle()) + " " +
                (incident.getDescription() == null ? "" : incident.getDescription()) + " " +
                (incident.getAffectedService() == null ? "" : incident.getAffectedService()) + " " +
                (incident.getAffectedResources() == null ? "" : incident.getAffectedResources())).toLowerCase(Locale.ROOT);
        String target = defaultTarget(incident);
        String env = incident.getEnvironment() != null ? incident.getEnvironment() : "Production";

        List<RunbookOption> options = new ArrayList<>();
        if (providers.contains(ProviderType.KUBERNETES) || text.contains("pod") || text.contains("crashloop") || text.contains("oom") || text.contains("k8s") || text.contains("kubernetes")) {
            options.add(new RunbookOption(
                    "RB-K8S-RESTART",
                    "Restart unhealthy Kubernetes pod",
                    "K8S_RESTART_POD",
                    "KUBERNETES",
                    target,
                    "Deletes the failing pod so its ReplicaSet/Deployment recreates a fresh instance. Brief single-pod interruption.",
                    "DEVOPS / ADMIN / OWNER",
                    providers.contains(ProviderType.KUBERNETES) || kubeApiClient != null,
                    List.of(
                            "Confirm previous termination logs and pod phase.",
                            "Verify ReplicaSet/Deployment maintains healthy sibling replicas.",
                            "Delete pod to trigger clean restart and monitor readiness probe."
                    ),
                    Map.of("namespace", "default", "podName", target)
            ));
        }
        if (providers.contains(ProviderType.KUBERNETES) || text.contains("cpu") || text.contains("memory") || text.contains("latency") || text.contains("saturation") || text.contains("oom")) {
            options.add(new RunbookOption(
                    "RB-K8S-SCALE",
                    "Scale Kubernetes deployment replicas",
                    "K8S_SCALE_DEPLOYMENT",
                    "KUBERNETES",
                    target,
                    "Adjusts Deployment replica count (1–20) to add compute headroom during load or memory pressure.",
                    "DEVOPS / ADMIN / OWNER",
                    providers.contains(ProviderType.KUBERNETES) || kubeApiClient != null,
                    List.of(
                            "Verify cluster node CPU/memory headroom before scaling.",
                            "Scale target Deployment replicas to distribute load.",
                            "Monitor pod scheduling and 5xx rate for 5 minutes."
                    ),
                    Map.of("namespace", "default", "deploymentName", target, "replicas", "2")
            ));
        }
        if (providers.contains(ProviderType.DOCKER) || text.contains("docker") || text.contains("container") || text.contains("exited") || text.contains("oom")) {
            options.add(new RunbookOption(
                    "RB-DOCKER-RESTART",
                    "Restart Docker container",
                    "DOCKER_RESTART_CONTAINER",
                    "DOCKER",
                    target,
                    "Restarts the target Docker container via the Docker Engine API. Causes brief container downtime.",
                    "DEVOPS / ADMIN / OWNER",
                    providers.contains(ProviderType.DOCKER),
                    List.of(
                            "Check container exit code and recent stderr logs.",
                            "Restart container and confirm running state.",
                            "Run recovery verification check after container stabilizes."
                    ),
                    Map.of("container", target)
            ));
        }
        if (incident.getRelatedDeployment() != null || !deployments.findByProjectOrderByDeployedAtDesc(incident.getProject()).isEmpty()) {
            options.add(new RunbookOption(
                    "RB-DEPLOY-ROLLBACK",
                    "Roll back release to previous stable version",
                    "DEPLOYMENT_ROLLBACK",
                    "DEPLOYMENT",
                    target,
                    "Marks the failing release inactive and records a rollback to the last Succeeded release in the environment.",
                    "DEVOPS / ADMIN / OWNER",
                    true,
                    List.of(
                            "Confirm the preceding release introduced the regression.",
                            "Verify schema/config compatibility with the prior stable version.",
                            "Record rollback to previous Succeeded release and verify health."
                    ),
                    Map.of("environment", env, "service", incident.getAffectedService() != null ? incident.getAffectedService() : "")
            ));
        }
        if (incident.getRelatedPipelineRun() != null || providers.contains(ProviderType.CICD) || providers.contains(ProviderType.GITHUB)
                || text.contains("pipeline") || text.contains("workflow") || text.contains("build")) {
            String extId = incident.getRelatedPipelineRun() != null && incident.getRelatedPipelineRun().getExternalRunId() != null
                    ? incident.getRelatedPipelineRun().getExternalRunId() : "";
            options.add(new RunbookOption(
                    "RB-PIPELINE-RERUN",
                    "Rerun failed CI/CD pipeline",
                    "PIPELINE_RERUN",
                    "CICD",
                    target,
                    "Triggers a rerun of the failed GitHub Actions workflow or Jenkins job.",
                    "DEVOPS / ADMIN / OWNER",
                    providers.contains(ProviderType.CICD) || providers.contains(ProviderType.GITHUB),
                    List.of(
                            "Confirm failure was transient (runner timeout or flaky dependency) or fixed upstream.",
                            "Trigger workflow rerun via CI/CD connector.",
                            "Monitor build status and deployment readiness."
                    ),
                    Map.of("externalRunId", extId)
            ));
        }
        return options;
    }

    private List<ExecutionRecord> history(Long incidentId) {
        return db.query("""
                SELECT id, incident_id, project_id, runbook_id, action_type, target_provider, target_resource,
                       expected_impact, required_role, approved, approved_by_id, approved_by_name,
                       status, before_state, after_state, outcome_message, executed_at
                FROM remediation_executions
                WHERE incident_id = ?
                ORDER BY id DESC
                LIMIT 25
                """, (rs, n) -> new ExecutionRecord(
                rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4),
                rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8),
                rs.getString(9), rs.getBoolean(10),
                rs.getObject(11) != null ? rs.getLong(11) : null,
                rs.getString(12), rs.getString(13), rs.getString(14),
                rs.getString(15), rs.getString(16),
                rs.getTimestamp(17).toLocalDateTime()
        ), incidentId);
    }

    private Incident loadAuthorized(Long incidentId, User user) {
        Incident incident = incidents.findById(incidentId)
                .orElseThrow(() -> new ResourceNotFoundException("Incident not found"));
        if (incident.getProject() == null) {
            throw new IllegalArgumentException("Remediation requires a project-scoped incident");
        }
        scope.requireAccess(incident.getProject(), user);
        return incident;
    }

    private boolean canExecute(Project project, User user) {
        if (ProjectScope.isPrivileged(user)) return true;
        return user != null && project != null && project.getOwner() != null
                && Objects.equals(project.getOwner().getId(), user.getId());
    }

    private Optional<Integration> findIntegration(Long projectId, ProviderType provider) {
        return integrations.findByProjectIdAndProvider(projectId, provider).stream().findFirst();
    }

    private ConnectorConfig toConfig(Integration integration) {
        return ConnectorConfig.fromJson(integration.getProject().getId(), integration.getId(),
                integration.getProvider(), integration.getName(),
                integration.getConfiguration(), integration.getCredentialReference());
    }

    private void appendIncidentTimeline(Incident incident, String msg) {
        try {
            List<String> items = (incident.getTimeline() == null || incident.getTimeline().isBlank() || "[]".equals(incident.getTimeline()))
                    ? new ArrayList<>()
                    : objectMapper.readValue(incident.getTimeline(), new TypeReference<List<String>>() {});
            items.add(msg);
            incident.setTimeline(objectMapper.writeValueAsString(items));
        } catch (Exception ignored) {
            // Keep remediation atomic even if legacy timeline JSON is malformed.
        }
    }

    private static int parseReplicas(String raw) {
        try {
            int val = Integer.parseInt(raw.trim());
            if (val < 1 || val > 20) throw new IllegalArgumentException("Replicas must be between 1 and 20");
            return val;
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Replicas must be a whole number between 1 and 20");
        }
    }

    private static String defaultTarget(Incident incident) {
        if (incident.getAffectedService() != null && !incident.getAffectedService().isBlank()) return incident.getAffectedService();
        if (incident.getAffectedResources() != null && !incident.getAffectedResources().isBlank()) return incident.getAffectedResources();
        return "project-" + incident.getProject().getId();
    }

    private static String expectedImpactFor(String actionType, String target, Map<String, String> params) {
        return switch (actionType) {
            case "K8S_RESTART_POD" -> "Restarts pod " + target + " in namespace " + params.getOrDefault("namespace", "default");
            case "K8S_SCALE_DEPLOYMENT" -> "Scales deployment " + target + " to " + params.getOrDefault("replicas", "2") + " replicas";
            case "DOCKER_RESTART_CONTAINER", "DOCKER_START_CONTAINER" -> "Executes Docker lifecycle action on container " + target;
            case "PIPELINE_RERUN" -> "Reruns CI/CD pipeline for " + target;
            case "DEPLOYMENT_ROLLBACK" -> "Rolls back deployment in " + params.getOrDefault("environment", "Production");
            default -> "Executes remediation action " + actionType + " on " + target;
        };
    }

    private static void requireSingleLine(String value, String label, int max) {
        if (value == null) return;
        FormChecks.text(value, label, max);
        if (value.matches("(?s).*[\\r\\n\\t].*")) {
            throw new IllegalArgumentException(label + " must be a single line");
        }
    }

    private static String normalizeRequired(String value, String message) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException(message);
        return value.trim();
    }

    private static String actorLabel(User user) {
        if (user == null) return "System";
        return user.getName() != null && !user.getName().isBlank() ? user.getName() : user.getEmail();
    }
}

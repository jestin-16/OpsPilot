package com.opspilot.service;

import com.opspilot.entity.Deployment;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.projectlogs.ProjectAccess;
import com.opspilot.repository.DeploymentRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * RBAC-enforced platform tool executor for the OpsPilot Sovereign AI Agent.
 * Every tool validates project/user access and redacts secrets before returning observations.
 */
final class AgentToolExecutor {

    record ToolResult(boolean ok, String summary, String output, Long projectId, Long incidentId, Long pipelineRunId) {}

    private final ProjectAccess projectAccess;
    private final ProjectRepository projectRepository;
    private final DeploymentRepository deploymentRepository;
    private final LogRepository logRepository;
    private final PipelineRunRepository pipelineRunRepository;
    private final PrometheusService prometheusService;
    private final JdbcTemplate db;

    AgentToolExecutor(
            ProjectAccess projectAccess,
            ProjectRepository projectRepository,
            DeploymentRepository deploymentRepository,
            LogRepository logRepository,
            PipelineRunRepository pipelineRunRepository,
            PrometheusService prometheusService,
            JdbcTemplate db) {
        this.projectAccess = projectAccess;
        this.projectRepository = projectRepository;
        this.deploymentRepository = deploymentRepository;
        this.logRepository = logRepository;
        this.pipelineRunRepository = pipelineRunRepository;
        this.prometheusService = prometheusService;
        this.db = db;
    }

    List<Map<String, Object>> availableToolSchemas() {
        return List.of(
                schema("list_projects", "List all projects accessible to the current user with IDs, names, status, and open incident counts.", Map.of()),
                schema("get_project_overview", "Get operational overview (deployments, open incidents, pipelines, pods, alerts, SLOs) for an authorized project.", projectIdParams()),
                schema("get_project_metrics", "Get live Prometheus CPU and memory utilization and metric alerts for an authorized project.", projectIdParams()),
                schema("get_project_pods", "Get live Kubernetes pod phases and recorded pod statuses for an authorized project.", projectIdParams()),
                schema("get_project_logs", "Get recent error/fatal logs (secret-redacted) for an authorized project.", projectIdParams()),
                schema("get_project_slos", "Get SLO objectives and recent error-budget breaches for an authorized project.", projectIdParams()),
                schema("get_project_costs", "Get AWS cost snapshots and spend summary for an authorized project.", projectIdParams()),
                schema("get_incident_details", "Get incident status, investigation findings, remediation history, and matching runbook candidates.", intParam("incidentId", "Incident ID")),
                schema("get_pipeline_details", "Get CI/CD pipeline run status, failed jobs, and redacted log error lines.", intParam("pipelineId", "Pipeline run ID")),
                schema("get_deployment_details", "Get deployment status, version, environment, and correlated window logs.", intParam("deploymentId", "Deployment ID"))
        );
    }

    List<String> buildWorkspaceSummary(User user) {
        List<Project> accessible = loadAccessibleProjects(user).stream()
                .filter(p -> p != null && p.getId() != null)
                .limit(10)
                .toList();
        if (accessible.isEmpty()) {
            return List.of();
        }
        Map<Long, Long> openIncidentCounts = new LinkedHashMap<>();
        if (db != null) {
            List<Long> ids = accessible.stream().map(Project::getId).toList();
            String placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
            CopilotEvidenceSupport.queryQuietly(
                    db,
                    "SELECT project_id, COUNT(*) FROM incidents WHERE project_id IN (" + placeholders
                            + ") AND UPPER(status) IN ('OPEN', 'INVESTIGATING') GROUP BY project_id",
                    ids.toArray(),
                    (rs, n) -> {
                        openIncidentCounts.put(rs.getLong(1), rs.getLong(2));
                        return 0L;
                    }
            );
        }
        List<String> lines = new ArrayList<>();
        for (Project p : accessible) {
            long openIncidents = openIncidentCounts.getOrDefault(p.getId(), 0L);
            String status = p.getStatus() != null ? p.getStatus() : "ACTIVE";
            lines.add("Project #" + p.getId() + " (" + CopilotEvidenceSupport.redactSecrets(p.getProjectName()) + ") · "
                    + status + " · " + openIncidents + " open incident(s)");
        }
        return lines;
    }

    ToolResult execute(String toolName, Map<String, Object> args, User user) {
        if (user == null) {
            throw new ForbiddenException("Authentication is required");
        }
        Map<String, Object> safeArgs = args != null ? args : Map.of();
        try {
            return switch (toolName) {
                case "list_projects" -> listProjects(user);
                case "get_project_overview" -> getProjectOverview(requireLong(safeArgs, "projectId"), user);
                case "get_project_metrics" -> getProjectMetrics(requireLong(safeArgs, "projectId"), user);
                case "get_project_pods" -> getProjectPods(requireLong(safeArgs, "projectId"), user);
                case "get_project_logs" -> getProjectLogs(requireLong(safeArgs, "projectId"), user);
                case "get_project_slos" -> getProjectSlos(requireLong(safeArgs, "projectId"), user);
                case "get_project_costs" -> getProjectCosts(requireLong(safeArgs, "projectId"), user);
                case "get_incident_details" -> getIncidentDetails(requireLong(safeArgs, "incidentId"), user);
                case "get_pipeline_details" -> getPipelineDetails(requireLong(safeArgs, "pipelineId"), user);
                case "get_deployment_details" -> getDeploymentDetails(requireLong(safeArgs, "deploymentId"), user);
                default -> new ToolResult(false, "Unknown tool `" + toolName + "`", "Unsupported tool: " + toolName, null, null, null);
            };
        } catch (ForbiddenException | ResourceNotFoundException | IllegalArgumentException ex) {
            return new ToolResult(false, toolName + " denied/invalid", ex.getMessage(), null, null, null);
        }
    }

    private ToolResult listProjects(User user) {
        List<String> lines = buildWorkspaceSummary(user);
        if (lines.isEmpty()) {
            return new ToolResult(true, "Listed 0 accessible projects", "No projects are currently assigned to your account.", null, null, null);
        }
        return new ToolResult(true, "Listed " + lines.size() + " accessible project(s)", String.join("\n", lines), null, null, null);
    }

    private ToolResult getProjectOverview(long projectId, User user) {
        Project project = projectAccess.require(projectId, user);
        List<String> facts = new ArrayList<>();
        facts.add("Project #" + projectId + " (" + CopilotEvidenceSupport.redactSecrets(project.getProjectName()) + ")");
        facts.addAll(CopilotEvidenceSupport.collectPrometheusEvidence(prometheusService, projectId));
        facts.addAll(CopilotEvidenceSupport.collectPodEvidence(db, prometheusService, projectId));
        if (db != null) {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT id, status, deployed_at FROM deployments WHERE project_id=? AND COALESCE(source, '') <> 'SIMULATED'
                    ORDER BY deployed_at DESC LIMIT 3
                    """, new Object[]{projectId},
                    (rs, n) -> "Deployment #" + rs.getLong(1) + " · " + rs.getString(2) + " · " + rs.getTimestamp(3)));
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT id, severity, status FROM incidents WHERE project_id=? AND UPPER(status) IN ('OPEN','INVESTIGATING')
                    ORDER BY created_at DESC LIMIT 5
                    """, new Object[]{projectId},
                    (rs, n) -> "Incident #" + rs.getLong(1) + " · " + rs.getString(2) + " · " + rs.getString(3)));
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT run_id, workflow_name, event_type, branch, status FROM pipeline_runs
                    WHERE project_id = ? ORDER BY created_at DESC LIMIT 3
                    """, new Object[]{projectId},
                    (rs, n) -> "Pipeline #" + rs.getLong(1) + " · " + rs.getString(5) + " · "
                            + CopilotEvidenceSupport.redactSecrets(rs.getString(2) != null ? rs.getString(2) : rs.getString(3))
                            + " (" + rs.getString(4) + ")"));
            facts.addAll(CopilotEvidenceSupport.collectSloEvidence(db, projectId));
        }
        return new ToolResult(true, "Collected overview for Project #" + projectId, String.join("\n", facts), projectId, null, null);
    }

    private ToolResult getProjectMetrics(long projectId, User user) {
        Project project = projectAccess.require(projectId, user);
        List<String> facts = new ArrayList<>();
        facts.add("Project #" + projectId + " (" + CopilotEvidenceSupport.redactSecrets(project.getProjectName()) + ")");
        facts.addAll(CopilotEvidenceSupport.collectPrometheusEvidence(prometheusService, projectId));
        if (db != null) {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT event_type, severity, resource FROM alerts
                    WHERE project_id = ? AND UPPER(status) NOT IN ('CLOSED', 'RESOLVED')
                      AND UPPER(event_type) IN ('HIGH_CPU', 'HIGH_MEMORY')
                    ORDER BY created_at DESC LIMIT 5
                    """, new Object[]{projectId},
                    (rs, n) -> "Active metric alert · " + rs.getString(1) + " · " + rs.getString(2)
                            + (rs.getString(3) != null ? " · " + CopilotEvidenceSupport.redactSecrets(rs.getString(3)) : "")));
        }
        return new ToolResult(true, "Checked Prometheus CPU/memory for Project #" + projectId, String.join("\n", facts), projectId, null, null);
    }

    private ToolResult getProjectPods(long projectId, User user) {
        Project project = projectAccess.require(projectId, user);
        List<String> facts = new ArrayList<>();
        facts.add("Project #" + projectId + " (" + CopilotEvidenceSupport.redactSecrets(project.getProjectName()) + ")");
        facts.addAll(CopilotEvidenceSupport.collectPodEvidence(db, prometheusService, projectId));
        return new ToolResult(true, "Inspected pod health for Project #" + projectId, String.join("\n", facts), projectId, null, null);
    }

    private ToolResult getProjectLogs(long projectId, User user) {
        Project project = projectAccess.require(projectId, user);
        List<String> facts = new ArrayList<>();
        facts.add("Project #" + projectId + " (" + CopilotEvidenceSupport.redactSecrets(project.getProjectName()) + ")");
        if (db != null) {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT l.log_level, l.source_service, l.message FROM logs l
                    WHERE (l.project_id=? OR (l.project_id IS NULL AND EXISTS
                        (SELECT 1 FROM deployments d WHERE d.id=l.deployment_id AND d.project_id=?)))
                      AND UPPER(l.log_level) IN ('ERROR','FATAL','CRITICAL')
                    ORDER BY l.timestamp DESC LIMIT 8
                    """, new Object[]{projectId, projectId},
                    (rs, n) -> "- [" + rs.getString(1) + "] " + rs.getString(2) + ": `"
                            + CopilotEvidenceSupport.truncate(CopilotEvidenceSupport.redactSecrets(rs.getString(3)), 180) + "`"));
        }
        if (facts.size() == 1) {
            facts.add("No recent ERROR/FATAL logs recorded for Project #" + projectId + ".");
        }
        return new ToolResult(true, "Inspected recent error logs for Project #" + projectId, String.join("\n", facts), projectId, null, null);
    }

    private ToolResult getProjectSlos(long projectId, User user) {
        projectAccess.require(projectId, user);
        List<String> facts = CopilotEvidenceSupport.collectSloEvidence(db, projectId);
        String out = facts.isEmpty() ? "No SLO objectives configured for Project #" + projectId + "." : String.join("\n", facts);
        return new ToolResult(true, "Checked SLOs for Project #" + projectId, out, projectId, null, null);
    }

    private ToolResult getProjectCosts(long projectId, User user) {
        projectAccess.require(projectId, user);
        List<String> facts = CopilotEvidenceSupport.collectCostEvidence(db, projectId);
        String out = facts.isEmpty() ? "No AWS cost snapshots recorded for Project #" + projectId + "." : String.join("\n", facts);
        return new ToolResult(true, "Checked AWS billing for Project #" + projectId, out, projectId, null, null);
    }

    private ToolResult getIncidentDetails(long incidentId, User user) {
        if (db == null) {
            return new ToolResult(false, "Incident #" + incidentId + " unavailable", "Incident store unavailable.", null, incidentId, null);
        }
        List<Long> projectRows = db.query("SELECT project_id FROM incidents WHERE id=?",
                (rs, n) -> {
                    long val = rs.getLong(1);
                    return rs.wasNull() ? null : val;
                }, incidentId);
        if (projectRows.isEmpty()) {
            throw new ResourceNotFoundException("Incident not found: #" + incidentId);
        }
        Long actualProjectId = projectRows.get(0);
        if (actualProjectId != null) {
            projectAccess.require(actualProjectId, user);
        } else if (!ProjectAccess.isPrivileged(user)) {
            throw new ForbiddenException("You do not have permission to access this cross-project incident");
        }

        List<String> facts = new ArrayList<>();
        String statusVal = "OPEN";
        if (actualProjectId != null) {
            List<String> incRows = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT severity, status FROM incidents WHERE project_id=? AND id=?",
                    new Object[]{actualProjectId, incidentId},
                    (rs, n) -> rs.getString(1) + "|" + rs.getString(2));
            if (!incRows.isEmpty()) {
                String[] parts = incRows.get(0).split("\\|", 2);
                statusVal = parts.length > 1 ? parts[1] : "OPEN";
                facts.add("Incident #" + incidentId + " (Project #" + actualProjectId + ") · " + parts[0] + " · " + statusVal);
            }
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT finding, evidence FROM incident_investigations
                    WHERE incident_id=? AND project_id=? ORDER BY id DESC LIMIT 1
                    """, new Object[]{incidentId, actualProjectId},
                    (rs, n) -> CopilotEvidenceSupport.redactSecrets(rs.getString(1) + "\n" + rs.getString(2))));
            facts.addAll(CopilotEvidenceSupport.collectIncidentRemediationEvidence(db, actualProjectId, incidentId));
        } else {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT severity, status FROM incidents WHERE id=? AND project_id IS NULL",
                    new Object[]{incidentId},
                    (rs, n) -> "Incident #" + incidentId + " (cross-project) · " + rs.getString(1) + " · " + rs.getString(2)));
        }

        if (facts.size() < 2) {
            facts.add("No saved investigation yet.");
        }
        if ("OPEN".equalsIgnoreCase(statusVal) || "INVESTIGATING".equalsIgnoreCase(statusVal)) {
            String joined = String.join("\n", facts).toLowerCase(Locale.ROOT);
            List<String> svcRows = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT affected_service FROM incidents WHERE id = ? AND project_id = ?",
                    new Object[]{incidentId, actualProjectId},
                    (rs, n) -> rs.getString(1));
            String observedService = svcRows.isEmpty() || svcRows.get(0) == null ? "" : svcRows.get(0).trim();
            if (!observedService.isBlank() && (joined.contains("oom") || joined.contains("crashloop") || joined.contains("pod"))) {
                facts.add("Runbook available: runbookId=K8S_POD_RESTART · actionType=K8S_RESTART_POD · provider=KUBERNETES · target=" + observedService + " · title=Restart failing Kubernetes pod");
            }
            List<Long> runRows = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT pipeline_run_id FROM incidents WHERE id = ? AND project_id = ? AND pipeline_run_id IS NOT NULL",
                    new Object[]{incidentId, actualProjectId},
                    (rs, n) -> rs.getLong(1));
            if (!runRows.isEmpty() && (joined.contains("pipeline") || joined.contains("workflow") || joined.contains("ci"))) {
                facts.add("Runbook available: runbookId=PIPELINE_RERUN · actionType=PIPELINE_RERUN · provider=GITHUB_ACTIONS · target=run-" + runRows.get(0) + " · title=Rerun failed CI pipeline");
            }
        }
        return new ToolResult(true, "Inspected Incident #" + incidentId, String.join("\n", facts), actualProjectId, incidentId, null);
    }

    private ToolResult getPipelineDetails(long pipelineId, User user) {
        if (pipelineRunRepository == null) {
            return new ToolResult(false, "Pipeline store unavailable", "Pipeline repository unavailable.", null, null, pipelineId);
        }
        PipelineRunEntity run = pipelineRunRepository.findById(pipelineId)
                .orElseThrow(() -> new ResourceNotFoundException("Pipeline run not found with id: " + pipelineId));
        Long projectId = run.getProject() != null ? run.getProject().getId()
                : (run.getSource() != null ? run.getSource().getProjectId() : null);
        if (projectId != null) {
            projectAccess.require(projectId, user);
        } else if (!ProjectAccess.isPrivileged(user)) {
            throw new ForbiddenException("You do not have permission to access this cross-project pipeline");
        }
        List<String> facts = new ArrayList<>();
        facts.add("Pipeline #" + pipelineId + " · status=" + run.getStatus() + " · branch=`" + run.getBranch() + "`"
                + (run.getExitCode() != null ? " · exitCode=" + run.getExitCode() : ""));
        facts.addAll(CopilotEvidenceSupport.extractFailedJobs(run.getJobsSummaryJson()));
        List<String> errLines = CopilotEvidenceSupport.extractPipelineErrorLines(run.getBuildLogs());
        for (String line : errLines) {
            facts.add("- `" + line + "`");
        }
        return new ToolResult(true, "Inspected Pipeline #" + pipelineId, String.join("\n", facts), projectId, null, pipelineId);
    }

    private ToolResult getDeploymentDetails(long deploymentId, User user) {
        Deployment d = deploymentRepository.findById(deploymentId)
                .orElseThrow(() -> new ResourceNotFoundException("Deployment not found"));
        Long projectId = d.getProject() != null ? d.getProject().getId() : null;
        if (projectId == null) {
            throw new ResourceNotFoundException("Deployment project not found");
        }
        Project project = projectAccess.require(projectId, user);
        List<String> facts = new ArrayList<>();
        facts.add("Deployment #" + deploymentId + " (" + CopilotEvidenceSupport.redactSecrets(project.getProjectName())
                + " " + d.getVersion() + " · " + d.getEnvironment() + ") · status=" + d.getStatus());
        if (d.getDeployedAt() != null) {
            LocalDateTime from = d.getDeployedAt().minusMinutes(AiAssistantService.WINDOW_MINUTES);
            LocalDateTime to = d.getDeployedAt().plusMinutes(AiAssistantService.WINDOW_MINUTES);
            List<LogEntity> errs = logRepository.findProjectLogsBetween(projectId, from, to, true, PageRequest.of(0, 10));
            for (LogEntity log : errs) {
                facts.add("- [" + log.getLogLevel() + "] " + log.getSourceService() + ": `"
                        + CopilotEvidenceSupport.truncate(CopilotEvidenceSupport.redactSecrets(log.getMessage()), 160) + "`");
            }
        }
        return new ToolResult(true, "Inspected Deployment #" + deploymentId, String.join("\n", facts), projectId, null, null);
    }

    private List<Project> loadAccessibleProjects(User user) {
        if (user == null) return List.of();
        ProjectRepository repo = projectRepository != null
                ? projectRepository
                : (projectAccess != null ? projectAccess.projectRepository() : null);
        if (repo == null) return List.of();
        return ProjectAccess.isPrivileged(user) ? repo.findAll() : repo.findByOwner(user);
    }

    private static long requireLong(Map<String, Object> args, String key) {
        Object raw = args.get(key);
        if (raw == null) {
            throw new IllegalArgumentException("Missing required tool argument: " + key);
        }
        try {
            return Long.parseLong(raw.toString());
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid integer for " + key);
        }
    }

    private static Map<String, Object> schema(String name, String description, Map<String, Object> parameters) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("name", name);
        map.put("description", description);
        map.put("parameters", parameters);
        return map;
    }

    private static Map<String, Object> projectIdParams() {
        return intParam("projectId", "Authorized OpsPilot project ID");
    }

    private static Map<String, Object> intParam(String key, String description) {
        return Map.of(
                "type", "object",
                "properties", Map.of(key, Map.of("type", "integer", "description", description)),
                "required", List.of(key)
        );
    }
}

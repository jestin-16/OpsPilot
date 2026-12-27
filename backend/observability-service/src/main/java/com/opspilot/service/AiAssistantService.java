package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.dto.AiDiagnosisResponse;
import com.opspilot.dto.AiDiagnosisResponse.ActionProposal;
import com.opspilot.dto.AiDiagnosisResponse.AgentStep;
import com.opspilot.dto.AiDiagnosisResponse.DeepLink;
import com.opspilot.dto.AiQueryRequest;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

@Service
public class AiAssistantService {

    @Autowired
    private DeploymentRepository deploymentRepository;

    @Autowired
    private LogRepository logRepository;

    @Autowired
    private ProjectAccess projectAccess;

    @Autowired(required = false)
    private PipelineRunRepository pipelineRunRepository;

    @Autowired(required = false)
    private PrometheusService prometheusService;

    @Autowired(required = false)
    private ProjectRepository projectRepository;

    @Value("${opspilot.ai.service-url:http://localhost:8086}")
    private String aiServiceUrl = "http://localhost:8086";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(1500))
            .build();

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Autowired(required = false)
    private org.springframework.jdbc.core.JdbcTemplate db;

    /** Logs within this many minutes either side of a deployment count as correlated with it. */
    static final int WINDOW_MINUTES = 10;
    static final int MAX_ERROR_LOGS = 50;
    static final int MAX_CONTEXT_LOGS = 200;

    /**
     * Routes Copilot queries across deployments, incidents, projects, and pipelines with strict
     * project-level authorization before telemetry, evidence, or AI model invocation.
     */
    public AiDiagnosisResponse diagnose(AiQueryRequest request, User currentUser) {
        if (currentUser == null) {
            throw new ForbiddenException("Authentication is required");
        }
        String prompt = request != null && request.getPrompt() != null ? request.getPrompt() : "";
        Long explicitDeploymentId = request != null ? request.getDeploymentId() : null;
        Long explicitProjectId = request != null ? request.getProjectId() : null;

        CopilotEvidenceSupport.ParsedTargets targets =
                CopilotEvidenceSupport.parseTargets(prompt, explicitDeploymentId, explicitProjectId);

        if (targets.projectId() != null) {
            projectAccess.require(targets.projectId(), currentUser);
        }

        if (targets.incidentId() != null) {
            return reviewIncident(prompt, currentUser, targets.incidentId(), targets.projectId());
        }
        if (targets.pipelineId() != null) {
            return reviewPipeline(prompt, currentUser, targets.pipelineId(), targets.projectId());
        }
        if (targets.deploymentId() != null) {
            return reviewDeployment(prompt, currentUser, targets.deploymentId(), targets.projectId());
        }
        if (targets.projectId() != null) {
            return reviewProject(prompt, currentUser, targets.projectId());
        }

        if (CopilotEvidenceSupport.isUnscopedLiveQuery(prompt)) {
            return new AiDiagnosisResponse(
                    prompt,
                    "Project or pipeline scope required",
                    "No live evidence",
                    "Specify a project # (e.g. `project #1`), incident #, deployment #, or pipeline # so OpsPilot can enforce project access and retrieve scoped telemetry.",
                    "Include `project #<id>` or `pipeline #<id>` in your question.",
                    null,
                    null,
                    List.of()
            );
        }

        if (prompt.isBlank() || prompt.toLowerCase(Locale.ROOT).contains("deploy")) {
            Deployment latest = (ProjectAccess.isPrivileged(currentUser)
                    ? deploymentRepository.findFirstByOrderByDeployedAtDesc()
                    : deploymentRepository.findFirstByProject_OwnerOrderByDeployedAtDesc(currentUser))
                    .orElse(null);
            if (latest != null && latest.getDeployedAt() != null) {
                return diagnoseDeployment(prompt, latest, currentUser);
            }
            if (!prompt.isBlank()) {
                return runAgentLoop(request, currentUser);
            }
            return new AiDiagnosisResponse(
                    prompt,
                    "No deployments found in system",
                    "Not applicable",
                    "No active or historical deployment records were found in the database to analyze.",
                    "Trigger a deployment from the Projects page to enable AI root-cause correlation.",
                    null,
                    null,
                    List.of()
            );
        }

        return runAgentLoop(request, currentUser);
    }

    private AiDiagnosisResponse reviewDeployment(String prompt, User currentUser, long deploymentId, Long requestedProjectId) {
        Deployment targetDeployment = deploymentRepository.findById(deploymentId)
                .orElseThrow(() -> new ResourceNotFoundException("Deployment not found"));
        Long actualProjectId = targetDeployment.getProject() != null ? targetDeployment.getProject().getId() : null;
        if (actualProjectId == null) {
            throw new ResourceNotFoundException("Deployment project not found");
        }
        Project project = projectAccess.require(actualProjectId, currentUser);
        if (requestedProjectId != null && !Objects.equals(requestedProjectId, project.getId())) {
            throw new IllegalArgumentException("Deployment #" + deploymentId + " does not belong to project #" + requestedProjectId);
        }
        if (targetDeployment.getDeployedAt() == null) {
            AiDiagnosisResponse response = new AiDiagnosisResponse(
                    prompt,
                    "Deployment #" + deploymentId + " has no recorded deployment timestamp",
                    "Project-scoped records",
                    "Deployment #" + deploymentId + " (" + project.getProjectName() + ") is in status `" + targetDeployment.getStatus() + "`.",
                    "Inspect the deployment detail page for status updates.",
                    deploymentId,
                    targetDeployment.getVersion(),
                    List.of()
            );
            response.setProjectId(project.getId());
            response.setLinks(List.of(
                    new DeepLink("Deployment #" + deploymentId, "/deployments/" + deploymentId),
                    new DeepLink("Project timeline", "/operations?project=" + project.getId())
            ));
            return response;
        }
        return diagnoseDeployment(prompt, targetDeployment, currentUser);
    }

    private AiDiagnosisResponse diagnoseDeployment(String prompt, Deployment targetDeployment, User currentUser) {
        Project project = projectAccess.require(targetDeployment.getProject().getId(), currentUser);

        LocalDateTime deployTime = targetDeployment.getDeployedAt();
        LocalDateTime from = deployTime.minusMinutes(WINDOW_MINUTES);
        LocalDateTime to = deployTime.plusMinutes(WINDOW_MINUTES);

        List<LogEntity> errorLogs = logRepository.findProjectLogsBetween(
                project.getId(), from, to, true, PageRequest.of(0, MAX_ERROR_LOGS));

        List<DeepLink> links = List.of(
                new DeepLink("Deployment #" + targetDeployment.getId(), "/deployments/" + targetDeployment.getId()),
                new DeepLink("Project logs", "/projects/" + project.getId() + "/logs"),
                new DeepLink("Project timeline", "/operations?project=" + project.getId())
        );

        if (!errorLogs.isEmpty()) {
            AiDiagnosisResponse sovereignDiagnosis = callSovereignAiService(prompt, targetDeployment, project, errorLogs);
            if (sovereignDiagnosis != null) {
                sovereignDiagnosis.setProjectId(project.getId());
                sovereignDiagnosis.setLinks(links);
                return sovereignDiagnosis;
            }

            LogEntity primaryError = errorLogs.get(0);
            AiDiagnosisResponse response = new AiDiagnosisResponse(
                    prompt,
                    "Deployment #" + targetDeployment.getId() + " correlated with " + primaryError.getLogLevel() + ": "
                            + CopilotEvidenceSupport.redactSecrets(primaryError.getMessage()),
                    "Rule-based: " + errorLogs.size() + (errorLogs.size() == MAX_ERROR_LOGS ? "+" : "")
                            + " error/warning log(s) within " + WINDOW_MINUTES + " min of the deployment",
                    "Deployment #" + targetDeployment.getId() + " (" + project.getProjectName() + " " + targetDeployment.getVersion() + ") ran at " + deployTime
                            + "; " + primaryError.getSourceService() + " logged " + primaryError.getLogLevel() + " within " + WINDOW_MINUTES + " minutes of it.",
                    "1. Verify pod resource limits and recent configuration changes.\n2. Review deployment logs on Deployment #" + targetDeployment.getId() + ".\n3. Rollback deployment to previous stable version if issue persists.",
                    targetDeployment.getId(),
                    targetDeployment.getVersion(),
                    errorLogs
            );
            response.setProjectId(project.getId());
            response.setLinks(links);
            return response;
        }

        List<LogEntity> correlatedLogs = logRepository.findProjectLogsBetween(
                project.getId(), from, to, false, PageRequest.of(0, MAX_CONTEXT_LOGS));

        if (prompt != null && !prompt.isBlank()) {
            AiDiagnosisResponse sovereignChat = callSovereignAiService(prompt, targetDeployment, project, correlatedLogs);
            if (sovereignChat != null) {
                sovereignChat.setProjectId(project.getId());
                sovereignChat.setLinks(links);
                return sovereignChat;
            }
        }

        String rootCause = correlatedLogs.isEmpty()
                ? "No correlated logs found for deployment #" + targetDeployment.getId() + " (" + project.getProjectName() + ", status=" + targetDeployment.getStatus() + ")"
                : "Deployment #" + targetDeployment.getId() + " (" + project.getProjectName() + ") recorded "
                        + correlatedLogs.size() + " non-error log(s) with status [" + targetDeployment.getStatus() + "]";
        String confidence = correlatedLogs.isEmpty()
                ? "Rule-based: no correlated logs recorded within " + WINDOW_MINUTES + " min of the deployment"
                : "Rule-based: no error or warning logs within " + WINDOW_MINUTES + " min of the deployment";
        String summary = correlatedLogs.isEmpty()
                ? "No logs were recorded for " + project.getProjectName() + " within " + WINDOW_MINUTES
                        + " minutes of deployment #" + targetDeployment.getId() + " (" + targetDeployment.getVersion() + ") on " + targetDeployment.getEnvironment()
                        + "; deployment health cannot be confirmed from logs alone."
                : "Recorded " + correlatedLogs.size() + " log(s) with no error or warning entries for " + project.getProjectName() + " within " + WINDOW_MINUTES
                        + " minutes of deployment #" + targetDeployment.getId() + " (" + targetDeployment.getVersion() + ") on " + targetDeployment.getEnvironment() + ".";
        String remediation = correlatedLogs.isEmpty()
                ? "Verify log ingestion, live metrics, and pod phases for " + project.getProjectName() + " before assessing deployment #" + targetDeployment.getId() + "."
                : "No log errors detected in the deployment window. Check live metrics and pod phases separately if needed.";

        AiDiagnosisResponse response = new AiDiagnosisResponse(
                prompt,
                rootCause,
                confidence,
                summary,
                remediation,
                targetDeployment.getId(),
                targetDeployment.getVersion(),
                correlatedLogs
        );
        response.setProjectId(project.getId());
        response.setLinks(links);
        return response;
    }

    private AiDiagnosisResponse reviewIncident(String prompt, User user, long incidentId, Long requestedProjectId) {
        if (db == null) {
            throw new ResourceNotFoundException("Project incident not found");
        }
        List<Long> projectRows = db.query("SELECT project_id FROM incidents WHERE id=?",
                (rs, n) -> {
                    long val = rs.getLong(1);
                    return rs.wasNull() ? null : val;
                }, incidentId);
        if (projectRows.isEmpty()) {
            throw new ResourceNotFoundException("Project incident not found");
        }
        Long actualProjectId = projectRows.get(0);
        requireProjectIdAccess(actualProjectId, user);
        if (requestedProjectId != null && !Objects.equals(requestedProjectId, actualProjectId)) {
            throw new IllegalArgumentException("Incident #" + incidentId + " does not belong to project #" + requestedProjectId);
        }

        List<String> facts = new ArrayList<>();
        if (actualProjectId != null) {
            facts.addAll(db.query("SELECT severity,status FROM incidents WHERE project_id=? AND id=?",
                    (rs, n) -> "Incident #" + incidentId + " · " + rs.getString(1) + " · " + rs.getString(2),
                    actualProjectId, incidentId));
            facts.addAll(db.query("""
                    SELECT finding, evidence FROM incident_investigations
                    WHERE incident_id=? AND project_id=? ORDER BY id DESC LIMIT 1
                    """, (rs, n) -> CopilotEvidenceSupport.redactSecrets(rs.getString(1) + "\n" + rs.getString(2)),
                    incidentId, actualProjectId));
            facts.addAll(CopilotEvidenceSupport.collectIncidentRemediationEvidence(db, actualProjectId, incidentId));
        } else {
            facts.addAll(db.query("SELECT severity,status FROM incidents WHERE id=? AND project_id IS NULL",
                    (rs, n) -> "Incident #" + incidentId + " (cross-project) · " + rs.getString(1) + " · " + rs.getString(2),
                    incidentId));
        }
        if (facts.size() < 2) {
            facts.add("No saved investigation yet.");
        }

        String evidence = String.join("\n", facts);
        String remediation = actualProjectId != null
                ? "1. Inspect Incident #" + incidentId + " timeline and saved investigation.\n2. Review recent project logs and deployments around onset.\n3. Run recovery verification once mitigated."
                : "1. Inspect Incident #" + incidentId + " details.\n2. Review linked pipeline or source logs.";
        List<DeepLink> links = actualProjectId != null
                ? List.of(
                        new DeepLink("Incident #" + incidentId, "/incidents?incident=" + incidentId + "&project=" + actualProjectId),
                        new DeepLink("Project timeline", "/operations?project=" + actualProjectId),
                        new DeepLink("Project logs", "/projects/" + actualProjectId + "/logs"))
                : List.of(new DeepLink("Incident #" + incidentId, "/incidents?incident=" + incidentId));

        AiDiagnosisResponse response = enrichWithAiChat(
                prompt,
                "Incident #" + incidentId + " evidence",
                evidence,
                remediation,
                null
        );
        response.setProjectId(actualProjectId);
        response.setIncidentId(incidentId);
        response.setLinks(links);
        response.setActionProposals(buildIncidentProposals(incidentId, actualProjectId, facts));
        return response;
    }

    private AiDiagnosisResponse reviewPipeline(String prompt, User user, long pipelineId, Long requestedProjectId) {
        PipelineRunEntity run = loadPipelineRun(pipelineId);
        Long actualProjectId = resolvePipelineProjectId(run);
        requireProjectIdAccess(actualProjectId, user);
        if (requestedProjectId != null && !Objects.equals(requestedProjectId, actualProjectId)) {
            throw new IllegalArgumentException("Pipeline #" + pipelineId + " does not belong to project #" + requestedProjectId);
        }

        String workflow = run.getWorkflowName() != null && !run.getWorkflowName().isBlank()
                ? run.getWorkflowName()
                : (run.getEventType() != null ? run.getEventType() : "CI/CD Workflow");
        String status = run.getStatus() != null ? run.getStatus() : "UNKNOWN";
        String branch = run.getBranch() != null ? run.getBranch() : "unknown";
        String sha = run.getCommitSha() != null && run.getCommitSha().length() >= 7
                ? run.getCommitSha().substring(0, 7)
                : (run.getCommitSha() != null ? run.getCommitSha() : "HEAD");

        List<String> facts = new ArrayList<>();
        facts.add("Pipeline #" + pipelineId + " · status=" + status + " · workflow=`" + CopilotEvidenceSupport.redactSecrets(workflow)
                + "` · branch=`" + branch + "` · commit=`" + sha + "`"
                + (run.getExitCode() != null ? " · exitCode=" + run.getExitCode() : ""));
        facts.add(actualProjectId != null
                ? "Scope: Project #" + actualProjectId
                : "Scope: Cross-project standalone pipeline source");
        if (run.getRepoUrl() != null && !run.getRepoUrl().isBlank()) {
            facts.add("Repository: `" + CopilotEvidenceSupport.redactSecrets(run.getRepoUrl()) + "`");
        }
        if (run.getCommitMessage() != null && !run.getCommitMessage().isBlank()) {
            facts.add("Commit message: " + CopilotEvidenceSupport.truncate(CopilotEvidenceSupport.redactSecrets(run.getCommitMessage()), 160));
        }

        List<String> failedJobs = CopilotEvidenceSupport.extractFailedJobs(run.getJobsSummaryJson());
        facts.addAll(failedJobs);

        if (run.getAiErrorCategory() != null && !run.getAiErrorCategory().isBlank()) {
            facts.add("Saved AI category: `" + run.getAiErrorCategory() + "`");
        }
        if (run.getAiRootCause() != null && !run.getAiRootCause().isBlank()) {
            facts.add("Saved root cause: " + CopilotEvidenceSupport.redactSecrets(run.getAiRootCause()));
        }

        List<String> errorLines = CopilotEvidenceSupport.extractPipelineErrorLines(run.getBuildLogs());
        if (!errorLines.isEmpty()) {
            facts.add("Key log lines:");
            for (String line : errorLines) {
                facts.add("- `" + line + "`");
            }
        } else {
            facts.add(run.getBuildLogs() == null || run.getBuildLogs().isBlank()
                    ? "Build logs: unavailable (no build logs recorded)."
                    : "Build logs: no error lines matched.");
        }

        if (db != null && actualProjectId != null) {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT id, severity, status FROM incidents
                    WHERE project_id = ? AND pipeline_run_id = ? ORDER BY id DESC LIMIT 3
                    """, new Object[]{actualProjectId, pipelineId},
                    (rs, n) -> "Linked incident #" + rs.getLong(1) + " · " + rs.getString(2) + " · " + rs.getString(3)));
        }

        boolean failed = "FAILED".equalsIgnoreCase(status) || "FAILURE".equalsIgnoreCase(status) || "ERROR".equalsIgnoreCase(status);
        String rootCause;
        String remediation;
        if (!failed) {
            rootCause = "Pipeline #" + pipelineId + " (" + workflow + ") is in status " + status;
            remediation = "1. Open Pipeline #" + pipelineId + " to inspect full job steps.\n2. No failure was recorded for this run.";
        } else {
            String category = CopilotEvidenceSupport.classifyPipelineFailure(run, errorLines);
            rootCause = (run.getAiRootCause() != null && !run.getAiRootCause().isBlank())
                    ? CopilotEvidenceSupport.redactSecrets(run.getAiRootCause())
                    : "Pipeline #" + pipelineId + " (" + workflow + ") failed [" + category + "]";
            remediation = (run.getAiRemediation() != null && !run.getAiRemediation().isBlank())
                    ? CopilotEvidenceSupport.redactSecrets(run.getAiRemediation())
                    : CopilotEvidenceSupport.pipelineRemediation(category, pipelineId);
        }

        List<DeepLink> links = new ArrayList<>();
        links.add(new DeepLink("Pipeline #" + pipelineId, "/pipelines/" + pipelineId));
        if (actualProjectId != null) {
            links.add(new DeepLink("Project logs", "/projects/" + actualProjectId + "/logs"));
            links.add(new DeepLink("Project timeline", "/operations?project=" + actualProjectId));
        }

        String evidence = String.join("\n", facts);
        AiDiagnosisResponse response = enrichWithAiChat(
                prompt,
                rootCause,
                evidence,
                remediation,
                actualProjectId != null ? "Project #" + actualProjectId : null
        );
        response.setProjectId(actualProjectId);
        response.setPipelineRunId(pipelineId);
        response.setLinks(links);
        return response;
    }

    private AiDiagnosisResponse reviewProject(String prompt, User user, long projectId) {
        Project project = projectAccess.require(projectId, user);
        CopilotEvidenceSupport.ProjectIntents intents = CopilotEvidenceSupport.ProjectIntents.detect(prompt);

        List<String> facts = new ArrayList<>();
        facts.add("Project #" + projectId + " (" + project.getProjectName() + ")");

        if (intents.metrics() || intents.summary()) {
            facts.addAll(CopilotEvidenceSupport.collectPrometheusEvidence(prometheusService, projectId));
            if (intents.metrics() && db != null) {
                facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                        SELECT event_type, severity, resource, message FROM alerts
                        WHERE project_id = ? AND UPPER(status) NOT IN ('CLOSED', 'RESOLVED')
                          AND UPPER(event_type) IN ('HIGH_CPU', 'HIGH_MEMORY')
                        ORDER BY created_at DESC LIMIT 5
                        """, new Object[]{projectId},
                        (rs, n) -> "Active metric alert · " + rs.getString(1) + " · " + rs.getString(2)
                                + (rs.getString(3) != null ? " · " + rs.getString(3) : "")));
            }
        }

        if (intents.pods() || intents.summary()) {
            facts.addAll(CopilotEvidenceSupport.collectPodEvidence(db, prometheusService, projectId));
        } else if (intents.metrics()) {
            facts.addAll(CopilotEvidenceSupport.collectRecordedPodEvidence(db, projectId));
        }

        if (intents.logs() || intents.summary()) {
            appendProjectLogFacts(facts, projectId, intents.logs());
        }

        if (intents.pipelines()) {
            appendProjectPipelineFacts(facts, projectId, 5);
        } else if (intents.summary()) {
            appendProjectOverviewFacts(facts, projectId);
            appendProjectPipelineFacts(facts, projectId, 2);
            facts.addAll(CopilotEvidenceSupport.collectRecurrenceEvidence(db, projectId));
        }

        if (intents.slo() || intents.summary()) {
            facts.addAll(CopilotEvidenceSupport.collectSloEvidence(db, projectId));
        }

        if (intents.cost()) {
            facts.addAll(CopilotEvidenceSupport.collectCostEvidence(db, projectId));
        }

        String evidence = String.join("\n", facts);
        String rootCause = resolveProjectRootCause(projectId, intents);
        String remediation = resolveProjectRemediation(projectId, intents);
        List<DeepLink> links = resolveProjectLinks(projectId, intents);

        AiDiagnosisResponse response = enrichWithAiChat(prompt, rootCause, evidence, remediation, project.getProjectName());
        response.setProjectId(projectId);
        response.setLinks(links);
        return response;
    }

    private void appendProjectLogFacts(List<String> facts, long projectId, boolean includeMessages) {
        if (db == null) return;
        LocalDateTime windowEnd = LocalDateTime.now();
        LocalDateTime windowStart = windowEnd.minusMinutes(30);
        facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                SELECT COUNT(*),
                       SUM(CASE WHEN UPPER(log_level) IN ('ERROR','FATAL','CRITICAL') THEN 1 ELSE 0 END)
                FROM logs l WHERE (l.project_id=? OR (l.project_id IS NULL AND EXISTS
                    (SELECT 1 FROM deployments d WHERE d.id=l.deployment_id AND d.project_id=?)))
                AND timestamp BETWEEN ? AND ?
                """, new Object[]{projectId, projectId, windowStart, windowEnd}, (rs, n) -> {
            long total = rs.getLong(1);
            long errors = rs.getLong(2);
            return total == 0
                    ? "Logs in the last 30 minutes: unavailable (no logs recorded in window; health cannot be confirmed from logs)."
                    : "Errors in the last 30 minutes · " + errors + " (across " + total + " recorded log(s))";
        }));

        if (includeMessages) {
            facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT l.log_level, l.source_service, l.message FROM logs l
                    WHERE (l.project_id=? OR (l.project_id IS NULL AND EXISTS
                        (SELECT 1 FROM deployments d WHERE d.id=l.deployment_id AND d.project_id=?)))
                      AND UPPER(l.log_level) IN ('ERROR','FATAL','CRITICAL')
                    ORDER BY l.timestamp DESC LIMIT 5
                    """, new Object[]{projectId, projectId},
                    (rs, n) -> "- [" + rs.getString(1) + "] " + rs.getString(2) + ": `"
                            + CopilotEvidenceSupport.truncate(CopilotEvidenceSupport.redactSecrets(rs.getString(3)), 180) + "`"));
        }
    }

    private void appendProjectOverviewFacts(List<String> facts, long projectId) {
        if (db == null) return;
        facts.addAll(db.query("""
                SELECT id,status,deployed_at FROM deployments WHERE project_id=? AND source <> 'SIMULATED'
                ORDER BY deployed_at DESC LIMIT 3
                """, (rs, n) -> "Deployment #" + rs.getLong(1) + " · " + rs.getString(2) + " · " + rs.getTimestamp(3), projectId));
        facts.addAll(db.query("""
                SELECT id,severity FROM incidents WHERE project_id=? AND status IN ('OPEN','INVESTIGATING')
                ORDER BY created_at DESC LIMIT 5
                """, (rs, n) -> "Active incident #" + rs.getLong(1) + " · " + rs.getString(2), projectId));
    }

    private void appendProjectPipelineFacts(List<String> facts, long projectId, int limit) {
        if (db == null) return;
        facts.addAll(CopilotEvidenceSupport.queryQuietly(db, """
                SELECT run_id, workflow_name, event_type, branch, status, exit_code
                FROM pipeline_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?
                """, new Object[]{projectId, limit}, (rs, n) -> {
            String wf = rs.getString(2);
            if (wf == null || wf.isBlank()) wf = rs.getString(3);
            int exitCode = rs.getInt(6);
            boolean hasExit = !rs.wasNull();
            return "Pipeline #" + rs.getLong(1) + " · " + rs.getString(5)
                    + " · " + CopilotEvidenceSupport.redactSecrets(wf)
                    + " (" + rs.getString(4) + ")"
                    + (hasExit ? " · exitCode=" + exitCode : "");
        }));
    }

    private static String resolveProjectRootCause(long projectId, CopilotEvidenceSupport.ProjectIntents intents) {
        if (intents.cost() && !intents.slo() && !intents.metrics() && !intents.pods()) return "Project #" + projectId + " AWS billing and capacity";
        if (intents.slo() && !intents.cost() && !intents.metrics() && !intents.pods()) return "Project #" + projectId + " SLOs and error budgets";
        if (intents.metrics() && !intents.pods()) return "Project #" + projectId + " CPU and memory telemetry";
        if (intents.pods() && !intents.metrics()) return "Project #" + projectId + " Kubernetes pod phases";
        if (intents.logs() && !intents.metrics() && !intents.pods()) return "Project #" + projectId + " error logs";
        if (intents.pipelines() && !intents.metrics() && !intents.pods()) return "Project #" + projectId + " pipeline status";
        return "Project #" + projectId + " operational evidence";
    }

    private static String resolveProjectRemediation(long projectId, CopilotEvidenceSupport.ProjectIntents intents) {
        if (intents.cost()) {
            return "1. Review Project #" + projectId + " AWS service spend and right-sizing recommendations in Live Operations.\n2. Verify 7-day p95 CPU/memory headroom before downsizing.";
        }
        if (intents.slo()) {
            return "1. Inspect breaching SLO objectives and attributed deployments/incidents for Project #" + projectId + ".\n2. Review error budget burn rates in Live Operations.";
        }
        if (intents.pods()) {
            return "1. Inspect pods in Failed/Pending/Unknown phase or recorded unhealthy pods for Project #" + projectId + ".\n2. Check container logs, readiness probes, and recent deployment changes.";
        }
        if (intents.metrics()) {
            return "1. Compare live CPU/memory readings against container limits and recent releases.\n2. Inspect active alerts on the Project #" + projectId + " timeline.";
        }
        if (intents.logs()) {
            return "1. Filter recent ERROR/FATAL entries in Project #" + projectId + " live logs.\n2. Correlate spikes with the latest deployment or incident.";
        }
        return "1. Review Project #" + projectId + " timeline for correlated deployments, alerts, and incidents.\n2. Open Project #" + projectId + " logs for detailed stack traces.";
    }

    private static List<DeepLink> resolveProjectLinks(long projectId, CopilotEvidenceSupport.ProjectIntents intents) {
        List<DeepLink> links = new ArrayList<>();
        if (intents.pods()) {
            links.add(new DeepLink("Kubernetes pods", "/kubernetes"));
            links.add(new DeepLink("Live pod logs", "/kubernetes/logs"));
        }
        if (intents.metrics()) {
            links.add(new DeepLink("Live monitoring", "/monitoring"));
        }
        if (intents.logs()) {
            links.add(new DeepLink("Project logs", "/projects/" + projectId + "/logs"));
        }
        if (intents.pipelines()) {
            links.add(new DeepLink("Pipelines", "/pipelines"));
        }
        links.add(new DeepLink("Project timeline", "/operations?project=" + projectId));
        if (!intents.logs()) {
            links.add(new DeepLink("Project logs", "/projects/" + projectId + "/logs"));
        }
        links.add(new DeepLink("Project overview", "/projects/" + projectId));
        return links;
    }

    private AiDiagnosisResponse enrichWithAiChat(
            String prompt,
            String rootCause,
            String evidence,
            String deterministicRemediation,
            String projectName) {
        List<String> evidenceLines = evidence != null && !evidence.isBlank()
                ? Arrays.stream(evidence.split("\\R"))
                        .map(String::trim)
                        .filter(line -> !line.isEmpty())
                        .limit(25)
                        .toList()
                : List.of();
        AiDiagnosisResponse answer = callSovereignAiChat(prompt, evidenceLines, projectName);
        String summary = evidence + (answer == null || answer.getSummary() == null || answer.getSummary().isBlank()
                ? ""
                : "\n\n" + answer.getSummary());
        String confidence = answer == null
                ? "Deterministic platform evidence (AI service unavailable)"
                : "Project-scoped records";
        AiDiagnosisResponse response = new AiDiagnosisResponse(
                prompt,
                rootCause,
                confidence,
                summary,
                deterministicRemediation,
                null,
                null,
                List.of()
        );
        if (answer != null) {
            response.setEngineModel(answer.getEngineModel());
            response.setInferenceLatencyMs(answer.getInferenceLatencyMs());
        }
        return response;
    }

    private PipelineRunEntity loadPipelineRun(long pipelineId) {
        if (pipelineRunRepository != null) {
            return pipelineRunRepository.findById(pipelineId)
                    .orElseThrow(() -> new ResourceNotFoundException("Pipeline run not found with id: " + pipelineId));
        }
        if (db == null) {
            throw new ResourceNotFoundException("Pipeline run not found with id: " + pipelineId);
        }
        List<PipelineRunEntity> rows = db.query("""
                SELECT run_id, project_id, event_type, branch, commit_sha, commit_message, author, status,
                       exit_code, build_logs, duration_ms, repo_url, workflow_name, html_url,
                       jobs_summary_json, ai_error_category, ai_root_cause, ai_remediation, created_at
                FROM pipeline_runs WHERE run_id = ?
                """, (rs, n) -> {
            PipelineRunEntity entity = new PipelineRunEntity();
            entity.setRunId(rs.getLong("run_id"));
            long pid = rs.getLong("project_id");
            if (!rs.wasNull()) {
                Project p = new Project();
                p.setId(pid);
                entity.setProject(p);
            }
            entity.setEventType(rs.getString("event_type"));
            entity.setBranch(rs.getString("branch"));
            entity.setCommitSha(rs.getString("commit_sha"));
            entity.setCommitMessage(rs.getString("commit_message"));
            entity.setAuthor(rs.getString("author"));
            entity.setStatus(rs.getString("status"));
            int exitCode = rs.getInt("exit_code");
            entity.setExitCode(rs.wasNull() ? null : exitCode);
            entity.setBuildLogs(rs.getString("build_logs"));
            long duration = rs.getLong("duration_ms");
            entity.setDurationMs(rs.wasNull() ? null : duration);
            entity.setRepoUrl(rs.getString("repo_url"));
            entity.setWorkflowName(rs.getString("workflow_name"));
            entity.setHtmlUrl(rs.getString("html_url"));
            entity.setJobsSummaryJson(rs.getString("jobs_summary_json"));
            entity.setAiErrorCategory(rs.getString("ai_error_category"));
            entity.setAiRootCause(rs.getString("ai_root_cause"));
            entity.setAiRemediation(rs.getString("ai_remediation"));
            Timestamp created = rs.getTimestamp("created_at");
            if (created != null) entity.setCreatedAt(created.toLocalDateTime());
            return entity;
        }, pipelineId);
        if (rows.isEmpty()) {
            throw new ResourceNotFoundException("Pipeline run not found with id: " + pipelineId);
        }
        return rows.get(0);
    }

    private static Long resolvePipelineProjectId(PipelineRunEntity run) {
        if (run.getProject() != null && run.getProject().getId() != null) {
            return run.getProject().getId();
        }
        if (run.getSource() != null && run.getSource().getProjectId() != null) {
            return run.getSource().getProjectId();
        }
        return null;
    }

    private void requireProjectIdAccess(Long projectId, User user) {
        if (user == null) {
            throw new ForbiddenException("Authentication is required");
        }
        if (projectId != null) {
            projectAccess.require(projectId, user);
        } else if (!ProjectAccess.isPrivileged(user)) {
            throw new ForbiddenException("You do not have permission to access this cross-project resource");
        }
    }

    private AiDiagnosisResponse callSovereignAiChat(String prompt) {
        return callSovereignAiChat(prompt, List.of(), null);
    }

    private AiDiagnosisResponse callSovereignAiChat(String prompt, List<String> evidenceLines, String projectName) {
        if (aiServiceUrl == null || aiServiceUrl.isBlank()) {
            return null;
        }
        try {
            Map<String, Object> payload = new HashMap<>();
            payload.put("prompt", prompt != null ? prompt : "");
            if (evidenceLines != null && !evidenceLines.isEmpty()) {
                payload.put("evidence", evidenceLines);
            }
            if (projectName != null && !projectName.isBlank()) {
                payload.put("projectName", projectName);
            }
            String requestBody = objectMapper.writeValueAsString(payload);
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/chat";

            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("Content-Type", "application/json")
                    .timeout(Duration.ofMillis(2500))
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                    .build();

            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() == 200) {
                JsonNode root = objectMapper.readTree(resp.body());
                return new AiDiagnosisResponse(
                        prompt,
                        "Sovereign AIOps Copilot",
                        "High (Neural Classification)",
                        root.path("reply").asText(""),
                        "",
                        null,
                        null,
                        List.of(),
                        root.path("model").asText("OpsPilot-NeuralTransformer-v2"),
                        root.path("inferenceTimeMs").asInt(1)
                );
            }
        } catch (Exception ignored) {
            // fallback
        }
        return null;
    }

    private AiDiagnosisResponse callSovereignAiService(
            String prompt,
            Deployment deployment,
            Project project,
            List<LogEntity> logs) {
        if (aiServiceUrl == null || aiServiceUrl.isBlank()) {
            return null;
        }
        try {
            List<Map<String, Object>> logList = new ArrayList<>();
            for (LogEntity log : logs) {
                Map<String, Object> item = new HashMap<>();
                item.put("logId", log.getLogId());
                item.put("sourceService", log.getSourceService());
                item.put("logLevel", log.getLogLevel());
                item.put("message", CopilotEvidenceSupport.redactSecrets(log.getMessage()));
                item.put("timestamp", log.getTimestamp() != null ? log.getTimestamp().toString() : null);
                logList.add(item);
            }

            Map<String, Object> payload = new HashMap<>();
            payload.put("deploymentId", deployment.getId());
            payload.put("projectName", project.getProjectName());
            payload.put("version", deployment.getVersion());
            payload.put("environment", deployment.getEnvironment());
            payload.put("prompt", prompt);
            payload.put("errorLogs", logList);

            String requestBody = objectMapper.writeValueAsString(payload);
            String url = aiServiceUrl + "/api/v1/ai/diagnose";

            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("Content-Type", "application/json")
                    .timeout(Duration.ofMillis(2500))
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                    .build();

            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() == 200) {
                JsonNode root = objectMapper.readTree(resp.body());
                return new AiDiagnosisResponse(
                        prompt,
                        root.path("rootCause").asText(""),
                        root.path("confidence").asText(""),
                        root.path("summary").asText(""),
                        root.path("suggestedRemediation").asText(""),
                        deployment.getId(),
                        deployment.getVersion(),
                        logs,
                        root.path("engineModel").asText("OpsPilot-AIOps-v1"),
                        root.path("inferenceLatencyMs").asInt(0)
                );
            }
        } catch (Exception ignored) {
            // Graceful fallback to deterministic rule engine
        }
        return null;
    }

    public Map<String, Object> chat(String prompt, Long deploymentId, User currentUser) {
        AiDiagnosisResponse diagnosis = diagnose(new AiQueryRequest(prompt, deploymentId), currentUser);
        String reply = diagnosis.getSummary() != null && !diagnosis.getSummary().isBlank()
                ? diagnosis.getSummary()
                : (diagnosis.getRootCause() != null ? diagnosis.getRootCause() : "");
        String model = diagnosis.getEngineModel() != null && !diagnosis.getEngineModel().isBlank()
                ? diagnosis.getEngineModel()
                : "OpsPilot-RuleBased-Fallback";
        int inferenceTimeMs = diagnosis.getInferenceLatencyMs() != null ? diagnosis.getInferenceLatencyMs() : 0;
        return Map.of(
                "reply", reply,
                "model", model,
                "inferenceTimeMs", inferenceTimeMs
        );
    }

    public static final int CLASSIFICATION_BATCH_LIMIT = 100;
    private static final Map<String, Object> UNCLASSIFIED = Map.of(
            "category", "UNCLASSIFIED", "severity", "UNKNOWN", "confidence", 0.0);

    private static boolean validClassification(Object value) {
        return value instanceof Map<?, ?> item
                && item.get("category") instanceof String category && !category.isBlank()
                && item.get("severity") instanceof String severity && !severity.isBlank()
                && item.get("confidence") instanceof Number score
                && score.doubleValue() >= 0 && score.doubleValue() <= 1;
    }

    private Map<String, Object> requestClassification(String path, Map<String, Object> payload, int timeoutMs) {
        if (aiServiceUrl == null || aiServiceUrl.isBlank()) return Map.of();
        try {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/classify" + path;
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("Content-Type", "application/json")
                    .timeout(Duration.ofMillis(timeoutMs))
                    .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(payload)))
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() == 200) {
                Map<String, Object> result = objectMapper.readValue(resp.body(), Map.class);
                if (result != null) return result;
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (java.io.IOException | IllegalArgumentException ignored) {
            // Enrichment is optional. A transport or decoding failure supplies no evidence.
        }
        return Map.of();
    }

    public Map<String, Object> classify(String logMessage) {
        String message = CopilotEvidenceSupport.redactSecrets(logMessage);
        if (message.isBlank()) return UNCLASSIFIED;
        Map<String, Object> response = requestClassification("", Map.of("logMessage", message), 1200);
        return validClassification(response) ? response : UNCLASSIFIED;
    }

    public Map<String, Object> classifyBatch(List<String> logMessages) {
        List<String> messages = logMessages == null ? List.of() : logMessages;
        if (messages.size() > CLASSIFICATION_BATCH_LIMIT) {
            throw new IllegalArgumentException("Too many log messages");
        }
        if (!messages.isEmpty()) {
            List<String> safe = messages.stream().map(CopilotEvidenceSupport::redactSecrets).toList();
            Map<String, Object> response = requestClassification("/batch", Map.of("logMessages", safe), 1800);
            if (response.get("results") instanceof List<?> items && items.size() == messages.size()
                    && items.stream().allMatch(AiAssistantService::validClassification)) {
                return response;
            }
        }
        return Map.of("results", java.util.Collections.nCopies(messages.size(), UNCLASSIFIED),
                "engineMode", "Offline", "inferenceTimeMs", 0);
    }

    public Map<String, Object> getAiHealth() {
        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/health";
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .timeout(Duration.ofSeconds(2))
                        .GET()
                        .build();

                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    return objectMapper.readValue(resp.body(), Map.class);
                }
            } catch (Exception ignored) {}
        }

        return Map.of(
                "status", "DEGRADED",
                "service", "opspilot-ai-service",
                "ready", false,
                "engine_mode", "Offline",
                "classes", 0,
                "model", "Unavailable"
        );
    }

    public Map<String, Object> getModelInfo() {
        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/model-info";
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .timeout(Duration.ofSeconds(2))
                        .GET()
                        .build();

                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    return objectMapper.readValue(resp.body(), Map.class);
                }
            } catch (Exception ignored) {}
        }

        return Map.of(
                "model_name", "Unavailable",
                "architecture", "Unavailable",
                "accuracy", "Unavailable (AI service offline)",
                "classes", 0,
                "engine_mode", "Offline",
                "device", "Unavailable",
                "privacy", "Unavailable"
        );
    }

    public Map<String, Object> getModelMetrics() {
        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/metrics";
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .timeout(Duration.ofSeconds(2))
                        .GET()
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    return objectMapper.readValue(resp.body(), Map.class);
                }
            } catch (Exception ignored) {}
        }
        return Map.of(
                "engine_mode", "Offline",
                "ready", false,
                "remediation_ready", false,
                "classes", 0
        );
    }

    public Map<String, Object> getCapabilities() {
        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/capabilities";
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .timeout(Duration.ofSeconds(2))
                        .GET()
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    return objectMapper.readValue(resp.body(), Map.class);
                }
            } catch (Exception ignored) {}
        }
        return Map.of(
                "ready", false,
                "remediation_ready", false,
                "engine_mode", "Offline",
                "classes_count", 0,
                "feature_map", Map.of()
        );
    }

    public Map<String, Object> assessRisk(Map<String, Object> requestBody, User currentUser) {
        if (currentUser == null) {
            throw new ForbiddenException("Authentication is required");
        }
        Map<String, Object> safeBody = new HashMap<>(requestBody != null ? requestBody : Map.of());
        Long authorizedProjectId = null;
        Project authorizedProject = null;
        if (safeBody.get("projectId") != null) {
            long projectId;
            try {
                projectId = Long.parseLong(safeBody.get("projectId").toString());
            } catch (NumberFormatException ex) {
                throw new IllegalArgumentException("Invalid projectId");
            }
            authorizedProject = projectAccess.require(projectId, currentUser);
            authorizedProjectId = projectId;
            safeBody.putIfAbsent("projectName", authorizedProject.getProjectName());
        }

        List<String> gaps = new ArrayList<>();
        int observedLogsCount = 0;
        String latestLogAt = null;
        if (authorizedProjectId != null && db != null) {
            LocalDateTime since = LocalDateTime.now().minusHours(24);
            List<Map<String, Object>> logRows = CopilotEvidenceSupport.queryQuietly(db, """
                    SELECT message, timestamp FROM logs
                    WHERE project_id = ? AND timestamp >= ?
                      AND UPPER(COALESCE(log_level, '')) IN ('ERROR', 'FATAL', 'CRITICAL', 'WARN', 'WARNING')
                    ORDER BY timestamp DESC LIMIT 20
                    """, new Object[]{authorizedProjectId, Timestamp.valueOf(since)}, (rs, n) -> {
                Map<String, Object> m = new HashMap<>();
                m.put("message", rs.getString(1));
                m.put("timestamp", rs.getTimestamp(2) != null ? rs.getTimestamp(2).toInstant().toString() : null);
                return m;
            });
            List<String> redactedLogs = new ArrayList<>();
            for (Map<String, Object> row : logRows) {
                Object rawMsg = row.get("message");
                if (rawMsg != null && !rawMsg.toString().isBlank()) {
                    redactedLogs.add(CopilotEvidenceSupport.redactSecrets(rawMsg.toString()));
                }
                if (latestLogAt == null && row.get("timestamp") != null) {
                    latestLogAt = row.get("timestamp").toString();
                }
            }
            observedLogsCount = redactedLogs.size();
            if (!redactedLogs.isEmpty()) {
                safeBody.put("logs", redactedLogs);
            } else {
                gaps.add("No warning/error logs observed in the last 24h");
            }

            List<Integer> openInc = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT COUNT(*) FROM incidents WHERE project_id = ? AND status IN ('OPEN', 'INVESTIGATING')",
                    new Object[]{authorizedProjectId}, (rs, n) -> rs.getInt(1));
            if (!openInc.isEmpty()) safeBody.put("openIncidents", openInc.get(0));
            else gaps.add("Open incident count unavailable");

            List<Integer> activeAlerts = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT COUNT(*) FROM alerts WHERE project_id = ? AND UPPER(status) NOT IN ('CLOSED', 'RESOLVED')",
                    new Object[]{authorizedProjectId}, (rs, n) -> rs.getInt(1));
            if (!activeAlerts.isEmpty()) safeBody.put("activeAlerts", activeAlerts.get(0));
            else gaps.add("Active alert count unavailable");

            List<Integer> failedRuns = CopilotEvidenceSupport.queryQuietly(db,
                    "SELECT COUNT(*) FROM pipeline_runs WHERE project_id = ? AND created_at >= ? AND UPPER(status) IN ('FAILED', 'FAILURE', 'ERROR')",
                    new Object[]{authorizedProjectId, Timestamp.valueOf(since)}, (rs, n) -> rs.getInt(1));
            if (!failedRuns.isEmpty()) safeBody.put("recentFailedPipelines", failedRuns.get(0));
            else gaps.add("Recent pipeline failure count unavailable");
        } else if (authorizedProjectId != null) {
            gaps.add("Database telemetry unavailable; only caller-supplied fields were evaluated");
        }

        Map<String, Object> evidenceMeta = new HashMap<>();
        evidenceMeta.put("source", authorizedProjectId != null && db != null ? "server_observed" : "caller_supplied");
        if (authorizedProjectId != null) evidenceMeta.put("projectId", authorizedProjectId);
        evidenceMeta.put("observedLogsCount", observedLogsCount);
        evidenceMeta.put("latestLogAt", latestLogAt);
        evidenceMeta.put("gaps", gaps);
        evidenceMeta.put("collectedAt", java.time.Instant.now().toString());

        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/assess-risk";
            try {
                if (safeBody.get("logs") instanceof List<?> rawLogs) {
                    safeBody.put("logs", rawLogs.stream()
                            .filter(Objects::nonNull)
                            .map(item -> CopilotEvidenceSupport.redactSecrets(item.toString()))
                            .limit(40)
                            .toList());
                }
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .header("Content-Type", "application/json")
                        .timeout(Duration.ofSeconds(3))
                        .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(safeBody)))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> result = new HashMap<>(objectMapper.readValue(resp.body(), Map.class));
                    result.put("evidenceMeta", evidenceMeta);
                    return result;
                }
            } catch (Exception ignored) {}
        }
        Map<String, Object> offline = new HashMap<>();
        offline.put("riskScore", 0);
        offline.put("riskLevel", "UNKNOWN");
        offline.put("dominantCategory", "UNCLASSIFIED");
        offline.put("topSignals", List.of());
        offline.put("recommendations", List.of("AI service is currently offline; review deployments, alerts, and SLOs directly."));
        offline.put("engineModel", "Offline");
        offline.put("evidenceMeta", evidenceMeta);
        return offline;
    }

    /** Internal scheduler path for platform-wide drift monitoring (redacted samples only, never exposed to users). */
    public Map<String, Object> checkGlobalDriftForScheduler() {
        User systemAdmin = new User();
        com.opspilot.entity.Role adminRole = new com.opspilot.entity.Role();
        adminRole.setRoleName("ADMIN");
        systemAdmin.setRoles(java.util.Set.of(adminRole));
        return checkDrift(null, null, systemAdmin);
    }

    public Map<String, Object> checkDrift(Long projectId, List<String> customSamples, User currentUser) {
        if (currentUser == null) {
            throw new ForbiddenException("Authentication is required");
        }
        if (projectId != null) {
            projectAccess.require(projectId, currentUser);
        }

        List<String> samples = new ArrayList<>();
        if (customSamples != null && !customSamples.isEmpty()) {
            for (String s : customSamples) {
                if (s != null && !s.isBlank()) {
                    samples.add(CopilotEvidenceSupport.redactSecrets(s));
                    if (samples.size() >= 100) break;
                }
            }
        } else {
            if (projectId == null && !ProjectAccess.isPrivileged(currentUser)) {
                throw new ForbiddenException("Cross-project drift checks require privileged access");
            }
            if (db != null) {
                List<String> rows = projectId != null
                        ? CopilotEvidenceSupport.queryQuietly(db,
                                "SELECT message FROM logs WHERE project_id = ? ORDER BY timestamp DESC LIMIT 100",
                                new Object[]{projectId}, (rs, n) -> rs.getString(1))
                        : CopilotEvidenceSupport.queryQuietly(db,
                                "SELECT message FROM logs ORDER BY timestamp DESC LIMIT 100",
                                new Object[]{}, (rs, n) -> rs.getString(1));
                for (String msg : rows) {
                    if (msg != null && !msg.isBlank()) {
                        samples.add(CopilotEvidenceSupport.redactSecrets(msg));
                    }
                }
            } else if (logRepository != null && projectId == null) {
                List<LogEntity> all = logRepository.findAllByOrderByTimestampDesc();
                for (LogEntity entry : all) {
                    if (entry.getMessage() != null && !entry.getMessage().isBlank()) {
                        samples.add(CopilotEvidenceSupport.redactSecrets(entry.getMessage()));
                        if (samples.size() >= 100) break;
                    }
                }
            }
        }

        if (samples.isEmpty()) {
            return Map.of(
                    "sample_count", 0,
                    "oov_rate_pct", 0.0,
                    "avg_confidence_pct", 0.0,
                    "drift_status", "INSUFFICIENT_DATA",
                    "recommendation", "No log samples found in the requested scope."
            );
        }

        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/drift-check";
            try {
                String body = objectMapper.writeValueAsString(Map.of("samples", samples));
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .header("Content-Type", "application/json")
                        .timeout(Duration.ofSeconds(3))
                        .POST(HttpRequest.BodyPublishers.ofString(body))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    return objectMapper.readValue(resp.body(), Map.class);
                }
            } catch (Exception ignored) {}
        }

        return Map.of(
                "sample_count", samples.size(),
                "oov_rate_pct", 0.0,
                "avg_confidence_pct", 0.0,
                "drift_status", "OFFLINE",
                "recommendation", "AI service is currently offline."
        );
    }

    private AgentToolExecutor toolExecutor() {
        return new AgentToolExecutor(
                projectAccess,
                projectRepository,
                deploymentRepository,
                logRepository,
                pipelineRunRepository,
                prometheusService,
                db
        );
    }

    private AiDiagnosisResponse runAgentLoop(AiQueryRequest request, User currentUser) {
        String prompt = request != null && request.getPrompt() != null ? request.getPrompt() : "";
        Long activeProjectId = request != null ? request.getProjectId() : null;
        AgentToolExecutor executor = toolExecutor();
        List<String> workspaceSummary = executor.buildWorkspaceSummary(currentUser);

        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            List<Map<String, Object>> history = new ArrayList<>();
            if (request != null && request.getHistory() != null) {
                for (AiQueryRequest.HistoryItem item : request.getHistory()) {
                    if (item != null && item.getRole() != null && item.getContent() != null && !item.getContent().isBlank()) {
                        history.add(Map.of("role", item.getRole(), "content", item.getContent()));
                    }
                }
            }

            List<Map<String, Object>> observations = new ArrayList<>();
            List<AgentStep> steps = new ArrayList<>();
            List<Map<String, Object>> schemas = executor.availableToolSchemas();
            Long observedProjectId = activeProjectId;
            Long observedIncidentId = null;
            Long observedPipelineId = null;
            int maxSteps = 4;

            for (int step = 0; step < maxSteps; step++) {
                try {
                    Map<String, Object> payload = new HashMap<>();
                    payload.put("prompt", prompt);
                    payload.put("history", history);
                    if (activeProjectId != null) payload.put("activeProjectId", activeProjectId);
                    payload.put("workspaceSummary", workspaceSummary);
                    payload.put("toolObservations", observations);
                    payload.put("availableTools", schemas);
                    payload.put("step", step);
                    payload.put("maxSteps", maxSteps);

                    String body = objectMapper.writeValueAsString(payload);
                    String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/agent";
                    HttpRequest req = HttpRequest.newBuilder()
                            .uri(URI.create(url))
                            .header("Content-Type", "application/json")
                            .timeout(Duration.ofSeconds(16))
                            .POST(HttpRequest.BodyPublishers.ofString(body))
                            .build();

                    HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                    if (resp.statusCode() != 200) {
                        break;
                    }
                    JsonNode root = objectMapper.readTree(resp.body());
                    String type = root.path("type").asText("final");
                    if ("tool_call".equalsIgnoreCase(type) && step < maxSteps - 1) {
                        String toolName = root.path("tool").asText("");
                        @SuppressWarnings("unchecked")
                        Map<String, Object> args = root.has("arguments") && root.get("arguments").isObject()
                                ? objectMapper.convertValue(root.get("arguments"), Map.class)
                                : Map.of();
                        AgentToolExecutor.ToolResult toolResult = executor.execute(toolName, args, currentUser);
                        if (toolResult.projectId() != null) observedProjectId = toolResult.projectId();
                        if (toolResult.incidentId() != null) observedIncidentId = toolResult.incidentId();
                        if (toolResult.pipelineRunId() != null) observedPipelineId = toolResult.pipelineRunId();

                        Map<String, Object> obsEntry = new HashMap<>();
                        obsEntry.put("tool", toolName);
                        obsEntry.put("arguments", args);
                        obsEntry.put("result", toolResult.output());
                        obsEntry.put("ok", toolResult.ok());
                        observations.add(obsEntry);
                        steps.add(new AgentStep(toolName, toolResult.summary(), toolResult.ok()));
                        continue;
                    }

                    String reply = root.path("reply").asText("");
                    String rootCause = root.path("rootCause").asText("Sovereign AI Agent");
                    String confidence = root.path("confidence").asText("Hybrid Agent");
                    String suggestedRem = root.path("suggestedRemediation").asText("");
                    String engineModel = root.path("engineModel").asText("OpsPilot-HybridAgent");
                    int latencyMs = root.path("inferenceTimeMs").asInt(1);

                    List<ActionProposal> proposals = parseProposals(root.path("proposals"));
                    AiDiagnosisResponse response = new AiDiagnosisResponse(
                            prompt,
                            rootCause,
                            confidence,
                            reply,
                            suggestedRem,
                            null,
                            null,
                            List.of(),
                            engineModel,
                            latencyMs
                    );
                    response.setProjectId(observedProjectId);
                    response.setIncidentId(observedIncidentId);
                    response.setPipelineRunId(observedPipelineId);
                    response.setAgentSteps(steps);
                    response.setActionProposals(proposals);
                    response.setLinks(buildAgentLinks(observedProjectId, observedIncidentId, observedPipelineId));
                    return response;
                } catch (Exception ignored) {
                    break;
                }
            }
        }

        // Offline / deterministic agent fallback
        String lower = prompt.trim().toLowerCase(Locale.ROOT);
        boolean isGreeting = lower.matches("^(hi+|hello+|hey+|yo|help|good\\s+(morning|afternoon|evening)|what\\s+can\\s+you\\s+do)[!?. ]*$");
        if (isGreeting) {
            StringBuilder sb = new StringBuilder("### OpsPilot Sovereign AI Agent\n\n");
            if (workspaceSummary.isEmpty()) {
                sb.append("No projects are currently assigned to your account. Open **Projects** to create or connect a service.");
            } else {
                sb.append("**Accessible Workspace Snapshot**:\n");
                for (String line : workspaceSummary) {
                    sb.append("- ").append(line).append("\n");
                }
                sb.append("\nAsk about any `project #<id>`, `incident #<id>`, or `pipeline #<id>`.");
            }
            AiDiagnosisResponse greetingResp = new AiDiagnosisResponse(
                    prompt,
                    "OpsPilot Sovereign AI Agent Ready",
                    "Workspace-scoped deterministic agent",
                    sb.toString().trim(),
                    "",
                    null,
                    null,
                    List.of(),
                    "OpsPilot-DeterministicAgent",
                    1
            );
            greetingResp.setProjectId(activeProjectId);
            greetingResp.setLinks(buildAgentLinks(activeProjectId, null, null));
            return greetingResp;
        }

        String fallbackSummary = workspaceSummary.isEmpty()
                ? "Include project #, incident #, pipeline # or deployment # followed by its ID to review operational data."
                : "Accessible projects:\n" + String.join("\n", workspaceSummary.stream().map(s -> "- " + s).toList())
                        + "\n\nInclude `project #<id>`, `incident #<id>`, or `pipeline #<id>` to investigate live telemetry.";
        return new AiDiagnosisResponse(
                prompt,
                "No project selected",
                "No live evidence",
                fallbackSummary,
                "",
                null,
                null,
                List.of()
        );
    }

    private List<ActionProposal> parseProposals(JsonNode node) {
        List<ActionProposal> out = new ArrayList<>();
        if (node == null || !node.isArray()) return out;
        for (JsonNode item : node) {
            @SuppressWarnings("unchecked")
            Map<String, Object> payload = item.has("payload") && item.get("payload").isObject()
                    ? objectMapper.convertValue(item.get("payload"), Map.class)
                    : Map.of();
            out.add(new ActionProposal(
                    item.path("proposalId").asText(""),
                    item.path("actionKind").asText(""),
                    item.path("title").asText(""),
                    item.path("description").asText(""),
                    item.hasNonNull("projectId") ? item.get("projectId").asLong() : null,
                    item.hasNonNull("incidentId") ? item.get("incidentId").asLong() : null,
                    item.hasNonNull("pipelineRunId") ? item.get("pipelineRunId").asLong() : null,
                    payload,
                    item.path("requiresApproval").asBoolean(true)
            ));
        }
        return out;
    }

    private List<ActionProposal> buildIncidentProposals(long incidentId, Long projectId, List<String> facts) {
        List<ActionProposal> out = new ArrayList<>();
        String joined = String.join("\n", facts).toLowerCase(Locale.ROOT);
        if (joined.contains("no saved investigation yet")) {
            out.add(new ActionProposal(
                    "investigate-" + incidentId,
                    "RUN_INVESTIGATION",
                    "Run Automated Investigation (Incident #" + incidentId + ")",
                    "Gather correlated logs, deployments, and metric anomalies for Incident #" + incidentId + ".",
                    projectId,
                    incidentId,
                    null,
                    Map.of("incidentId", incidentId),
                    true
            ));
        }
        if (joined.contains("open") || joined.contains("investigating")) {
            String observedService = null;
            if (db != null && projectId != null) {
                List<String> svcRows = CopilotEvidenceSupport.queryQuietly(db,
                        "SELECT affected_service FROM incidents WHERE id = ? AND project_id = ?",
                        new Object[]{incidentId, projectId},
                        (rs, n) -> rs.getString(1));
                if (!svcRows.isEmpty() && svcRows.get(0) != null && !svcRows.get(0).isBlank()) {
                    observedService = svcRows.get(0).trim();
                }
            }
            if (observedService != null && (joined.contains("oom") || joined.contains("crashloop") || joined.contains("pod"))) {
                out.add(new ActionProposal(
                        "remediate-" + incidentId + "-K8S_POD_RESTART",
                        "EXECUTE_REMEDIATION",
                        "Restart Failing Pod (Incident #" + incidentId + ")",
                        "Execute `K8S_RESTART_POD` via KUBERNETES on `" + observedService + "`. Requires explicit human approval.",
                        projectId,
                        incidentId,
                        null,
                        Map.of(
                                "incidentId", incidentId,
                                "runbookId", "K8S_POD_RESTART",
                                "actionType", "K8S_RESTART_POD",
                                "targetProvider", "KUBERNETES",
                                "targetResource", observedService
                        ),
                        true
                ));
            }
        }
        return out;
    }

    private static List<DeepLink> buildAgentLinks(Long projectId, Long incidentId, Long pipelineId) {
        List<DeepLink> links = new ArrayList<>();
        if (incidentId != null && projectId != null) {
            links.add(new DeepLink("Incident #" + incidentId, "/incidents?incident=" + incidentId + "&project=" + projectId));
        }
        if (pipelineId != null) {
            links.add(new DeepLink("Pipeline #" + pipelineId, "/pipelines/" + pipelineId));
        }
        if (projectId != null) {
            links.add(new DeepLink("Project timeline", "/operations?project=" + projectId));
            links.add(new DeepLink("Project logs", "/projects/" + projectId + "/logs"));
        }
        return links;
    }
}

package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.security.credential.CredentialMasker;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Maps failed CI/CD / GitHub Actions / Git pipeline runs to the Sovereign AI Service,
 * persists root-cause &amp; remediation onto the run, and emits an AI-enriched notification
 * explaining how the error occurred and how to rectify it.
 */
@Service
public class PipelineAiAnalysisService {

    private static final Logger log = LoggerFactory.getLogger(PipelineAiAnalysisService.class);
    public static final String NOTIFICATION_TYPE_AI_DIAGNOSIS = "PIPELINE_AI_DIAGNOSIS";

    @Autowired
    private PipelineRunRepository pipelineRunRepository;

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired(required = false)
    private IncidentRepository incidentRepository;

    @Value("${opspilot.ai.service-url:http://localhost:8086}")
    private String aiServiceUrl = "http://localhost:8086";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(1500))
            .build();

    private final ObjectMapper objectMapper = new ObjectMapper();

    public PipelineRunEntity analyzeAndNotify(PipelineRunEntity run) {
        return analyzeAndNotify(run, false);
    }

    public PipelineRunEntity analyzeAndNotify(PipelineRunEntity run, boolean forceRefresh) {
        if (run == null) return null;

        if (!forceRefresh && run.getAiRootCause() != null && !run.getAiRootCause().isBlank()) {
            ensureNotification(run);
            return run;
        }

        AnalysisResult result = callAiOrFallback(run);
        run.setAiErrorCategory(result.errorCategory());
        run.setAiRootCause(result.howItOccurred());
        run.setAiRemediation(result.howToRectify());
        run.setAiAnalyzedAt(LocalDateTime.now());
        run = pipelineRunRepository.save(run);

        ensureNotification(run, result);
        enrichLinkedIncidents(run, result);
        return run;
    }

    private AnalysisResult callAiOrFallback(PipelineRunEntity run) {
        if (aiServiceUrl != null && !aiServiceUrl.isBlank()) {
            try {
                Map<String, Object> payload = new HashMap<>();
                payload.put("runId", run.getRunId());
                payload.put("projectName", run.getProject() != null ? run.getProject().getProjectName() : resolveRepoLabel(run));
                payload.put("workflowName", run.getWorkflowName() != null ? run.getWorkflowName() : run.getEventType());
                payload.put("provider", resolveSourceType(run));
                payload.put("branch", run.getBranch());
                payload.put("commitSha", run.getCommitSha());
                payload.put("commitMessage", CredentialMasker.mask(run.getCommitMessage()));
                payload.put("author", run.getAuthor());
                payload.put("status", run.getStatus());
                payload.put("exitCode", run.getExitCode());
                payload.put("logs", CredentialMasker.mask(truncateLogsForAi(run.getBuildLogs())));

                String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/analyze-pipeline";
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .header("Content-Type", "application/json")
                        .timeout(Duration.ofSeconds(3))
                        .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(payload)))
                        .build();

                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    JsonNode root = objectMapper.readTree(resp.body());
                    String cat = root.path("errorCategory").asText("PIPELINE_EXECUTION_FAILURE");
                    String how = root.path("howItOccurred").asText("");
                    String rectify = root.path("howToRectify").asText("");
                    String summary = root.path("summary").asText("");
                    if (!how.isBlank() && !rectify.isBlank()) {
                        return new AnalysisResult(
                                cat,
                                CredentialMasker.mask(how),
                                CredentialMasker.mask(rectify),
                                CredentialMasker.mask(summary)
                        );
                    }
                }
            } catch (Exception e) {
                log.debug("AI service unavailable for pipeline run {}, using deterministic fallback: {}", run.getRunId(), e.getMessage());
            }
        }
        return deterministicFallback(run);
    }

    AnalysisResult deterministicFallback(PipelineRunEntity run) {
        String logs = CredentialMasker.mask(run.getBuildLogs() != null ? run.getBuildLogs() : "");
        String lower = logs.toLowerCase(Locale.ROOT);
        String branch = run.getBranch() != null ? run.getBranch() : "main";
        String sha = run.getCommitSha() != null && run.getCommitSha().length() >= 7
                ? run.getCommitSha().substring(0, 7)
                : (run.getCommitSha() != null ? run.getCommitSha() : "HEAD");
        String workflow = run.getWorkflowName() != null && !run.getWorkflowName().isBlank()
                ? run.getWorkflowName()
                : (run.getEventType() != null ? run.getEventType() : "CI/CD Workflow");
        String firstErrorLine = extractFirstErrorLine(logs);

        String category;
        String how;
        String rectify;

        if (lower.contains("401 unauthorized") || lower.contains("403 forbidden") || lower.contains("permission denied") || lower.contains("bad credentials")) {
            category = "CI_PERMISSION_AUTH_ERROR";
            how = "Workflow '" + workflow + "' on branch `" + branch + "` (`" + sha + "`) failed due to an authentication or permission rejection"
                    + (firstErrorLine.isEmpty() ? "." : ": `" + firstErrorLine + "`.");
            rectify = "1. Verify repository secrets and token scopes (`GITHUB_TOKEN` or integration PAT) in workflow settings.\n"
                    + "2. Grant required `permissions:` blocks in the workflow YAML.\n"
                    + "3. Rotate expired credentials and re-run the workflow.";
        } else if (lower.contains("failed to solve") || lower.contains("dockerfile") || lower.contains("copy failed")) {
            category = "DOCKER_BUILD_FAILURE";
            how = "Container image build in '" + workflow + "' (`" + branch + "` @ `" + sha + "`) failed"
                    + (firstErrorLine.isEmpty() ? "." : ": `" + firstErrorLine + "`.");
            rectify = "1. Check `COPY`/`ADD` paths and `.dockerignore` in the repository.\n"
                    + "2. Run `docker build --no-cache .` locally to isolate the failing build step.\n"
                    + "3. Verify registry authentication before image push.";
        } else if (lower.contains("tests failed") || lower.contains("assertionerror") || lower.contains("surefire") || lower.contains("vitest") || lower.contains("pytest")) {
            category = "TEST_FAILURE";
            how = "Automated test verification in '" + workflow + "' failed on branch `" + branch + "` (`" + sha + "`)"
                    + (firstErrorLine.isEmpty() ? "." : ": `" + firstErrorLine + "`.");
            rectify = "1. Run the failing test suite locally against commit `" + sha + "`.\n"
                    + "2. Compare the diff against the broken assertion or test fixture.\n"
                    + "3. Push the fix commit to `" + branch + "` to re-verify CI.";
        } else if (lower.contains("error ts") || lower.contains("eslint") || lower.contains("oxlint") || lower.contains("typecheck")) {
            category = "LINT_TYPECHECK_ERROR";
            how = "Type-checking or lint validation failed during '" + workflow + "' on `" + branch + "` (`" + sha + "`)"
                    + (firstErrorLine.isEmpty() ? "." : ": `" + firstErrorLine + "`.");
            rectify = "1. Run `npx tsc --noEmit` or the project linter locally.\n"
                    + "2. Resolve the reported type mismatch or lint violation.\n"
                    + "3. Commit and push the fix to `" + branch + "`.";
        } else if (lower.contains("compilation") || lower.contains("cannot find symbol") || lower.contains("build failed") || lower.contains("syntaxerror")) {
            category = "BUILD_COMPILE_ERROR";
            how = "Source compilation failed in '" + workflow + "' on branch `" + branch + "` (`" + sha + "`)"
                    + (firstErrorLine.isEmpty() ? "." : ": `" + firstErrorLine + "`.");
            rectify = "1. Inspect the first compiler error in the build output.\n"
                    + "2. Run a clean local build (`./mvnw clean compile` or `npm run build`).\n"
                    + "3. Push the corrected code to `" + branch + "`.";
        } else if (lower.contains("out of memory") || lower.contains("oomkilled") || lower.contains("exit code 137")) {
            category = "KUBERNETES_OOM_KILLED";
            how = "Process execution in '" + workflow + "' exceeded available memory and was terminated with OOM / Exit 137 on `" + branch + "`.";
            rectify = "1. Increase runner/JVM memory limits (e.g., `-Xmx` or container memory request).\n"
                    + "2. Split heavy parallel test or build tasks across jobs.\n"
                    + "3. Re-run the pipeline after adjusting memory ergonomics.";
        } else {
            category = "PIPELINE_EXECUTION_FAILURE";
            how = "Pipeline run #" + run.getRunId() + " (" + workflow + ") failed on branch `" + branch + "` at commit `" + sha + "`"
                    + (firstErrorLine.isEmpty() ? "." : " with error: `" + firstErrorLine + "`.");
            rectify = "1. Review the error lines in the execution log for run #" + run.getRunId() + ".\n"
                    + "2. Reproduce the failing command locally on branch `" + branch + "`.\n"
                    + "3. Verify environment variables/secrets and push a fix commit.";
        }

        String summary = "[" + category + "] " + workflow + " failed on " + branch + " (" + sha + ")"
                + (firstErrorLine.isEmpty() ? "" : ": " + firstErrorLine);
        String labeledHow = "[Fallback — AI unavailable] " + CredentialMasker.mask(how);
        return new AnalysisResult(category, labeledHow, CredentialMasker.mask(rectify), CredentialMasker.mask(truncate(summary, 950)));
    }

    private void ensureNotification(PipelineRunEntity run) {
        ensureNotification(run, new AnalysisResult(
                run.getAiErrorCategory() != null ? run.getAiErrorCategory() : "PIPELINE_EXECUTION_FAILURE",
                run.getAiRootCause(),
                run.getAiRemediation(),
                ""
        ));
    }

    private void ensureNotification(PipelineRunEntity run, AnalysisResult result) {
        if (run.getRunId() == null) return;
        try {
            if (notificationRepository.existsByPipelineRunIdAndType(run.getRunId(), NOTIFICATION_TYPE_AI_DIAGNOSIS)) {
                return;
            }
            Project project = run.getProject();
            User owner = project != null ? project.getOwner() : null;
            String repoLabel = resolveRepoLabel(run);
            String workflow = run.getWorkflowName() != null && !run.getWorkflowName().isBlank()
                    ? run.getWorkflowName()
                    : "Pipeline #" + run.getRunId();

            NotificationEntity notif = new NotificationEntity();
            notif.setUser(owner);
            notif.setType(NOTIFICATION_TYPE_AI_DIAGNOSIS);
            notif.setTitle("AI Error Analysis · " + workflow + " (" + result.errorCategory() + ")");
            String msg = result.summary() != null && !result.summary().isBlank()
                    ? result.summary()
                    : repoLabel + " (" + run.getBranch() + ") failed in " + workflow + " — AI diagnosis ready.";
            notif.setMessage(CredentialMasker.mask(truncate(msg, 1000)));
            notif.setAiExplanation(CredentialMasker.mask(result.howItOccurred()));
            notif.setAiRemediation(CredentialMasker.mask(result.howToRectify()));
            notif.setPipelineRunId(run.getRunId());
            notif.setProjectId(project != null ? project.getId() : null);
            notif.setSourceType(resolveSourceType(run));
            notificationRepository.save(notif);
        } catch (Exception e) {
            log.warn("Failed to create AI failure notification for pipeline run {}: {}", run.getRunId(), e.getMessage());
        }
    }

    private void enrichLinkedIncidents(PipelineRunEntity run, AnalysisResult result) {
        if (incidentRepository == null || run.getRunId() == null) return;
        try {
            List<Incident> all = run.getProject() != null
                    ? incidentRepository.findByProject_IdOrderByCreatedAtDesc(run.getProject().getId())
                    : List.of();
            for (Incident inc : all) {
                if (inc.getRelatedPipelineRun() != null
                        && run.getRunId().equals(inc.getRelatedPipelineRun().getRunId())
                        && (inc.getDescription() == null || !inc.getDescription().contains("AI Diagnosis"))) {
                    String base = inc.getDescription() != null ? inc.getDescription() + "\n\n" : "";
                    inc.setDescription(base + "AI Diagnosis (" + result.errorCategory() + "):\n"
                            + "How it occurred: " + result.howItOccurred() + "\n\n"
                            + "How to rectify:\n" + result.howToRectify());
                    incidentRepository.save(inc);
                }
            }
        } catch (Exception e) {
            log.debug("Could not enrich linked incident for run {}: {}", run.getRunId(), e.getMessage());
        }
    }

    private static String extractFirstErrorLine(String logs) {
        if (logs == null || logs.isBlank()) return "";
        for (String line : logs.split("\\R")) {
            String clean = line.replaceFirst("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z\\s*", "").trim();
            if (clean.isEmpty()) continue;
            String lower = clean.toLowerCase(Locale.ROOT);
            if (lower.contains("##[error]") || lower.contains("error:") || lower.contains("[error]")
                    || lower.contains("exception") || lower.contains("failed") || lower.contains("fatal:")) {
                return truncate(clean.replace("##[error]", "").trim(), 180);
            }
        }
        return "";
    }

    private static String truncateLogsForAi(String logs) {
        if (logs == null) return "";
        if (logs.length() <= 24000) return logs;
        return logs.substring(logs.length() - 24000);
    }

    private static String resolveRepoLabel(PipelineRunEntity run) {
        if (run.getProject() != null && run.getProject().getProjectName() != null) {
            return run.getProject().getProjectName();
        }
        if (run.getRepoUrl() != null && !run.getRepoUrl().isBlank()) {
            return run.getRepoUrl();
        }
        return "Repository";
    }

    private static String resolveSourceType(PipelineRunEntity run) {
        if (run.getSource() != null && run.getSource().getProvider() != null) {
            return run.getSource().getProvider();
        }
        if (run.getEventType() != null && run.getEventType().toLowerCase(Locale.ROOT).contains("jenkins")) {
            return "JENKINS";
        }
        if (run.getEventType() != null && run.getEventType().toLowerCase(Locale.ROOT).contains("gitlab")) {
            return "GITLAB_CI";
        }
        return "GITHUB_ACTIONS";
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 3) + "...";
    }

    public record AnalysisResult(String errorCategory, String howItOccurred, String howToRectify, String summary) {}
}

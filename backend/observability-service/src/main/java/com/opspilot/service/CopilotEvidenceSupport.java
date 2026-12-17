package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.PipelineRunEntity;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.OptionalDouble;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Target parsing, secret redaction, and strictly project-scoped telemetry/evidence helpers
 * for the Copilot endpoint.
 */
final class CopilotEvidenceSupport {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static final Pattern TRAILING_JSON = Pattern.compile("(?s)^(.+?)\\s+(\\{\"[^\"\\r\\n]+\":.*\\})\\s*$");
    private static final Pattern PROJECT_REF = Pattern.compile("(?i)\\bproject\\s*#?\\s*(\\d+)\\b");
    private static final Pattern INCIDENT_REF = Pattern.compile("(?i)\\bincident\\s*#?\\s*(\\d+)\\b");
    private static final Pattern PIPELINE_REF = Pattern.compile("(?i)\\b(?:pipeline(?:\\s+run)?|workflow\\s+run|ci\\s+run)\\s*#?\\s*(\\d+)\\b");
    private static final Pattern DEPLOYMENT_REF = Pattern.compile("(?i)\\b(?:deployment|deploy|release)\\s*#?\\s*(\\d+)\\b");
    private static final Pattern SHORTHAND_REF = Pattern.compile("(?i)(?<!pr\\s)(?<!pull\\srequest\\s)#(\\d+)\\b");

    private static final int MAX_POD_PHASE_EVIDENCE = 8;

    private static final Pattern URL_CREDS = Pattern.compile("(https?://)([^:@/\\s]+):([^@/\\s]+)@");
    private static final Pattern DSN_CREDS = Pattern.compile("(?i)((?:postgres(?:ql)?|mysql|mongodb(?:\\+srv)?|redis|amqp)://[^:@/\\s]+:)([^@/\\s]+)(@)");
    private static final Pattern AUTH_HEADER = Pattern.compile("(?i)(authorization\\s*[:=]\\s*(?:bearer|basic|token)\\s+)([^\\s,;]+)");
    private static final Pattern BEARER_TOKEN = Pattern.compile("(?i)\\b(bearer\\s+)[A-Za-z0-9._~+/=-]{8,}");
    private static final Pattern KNOWN_TOKEN = Pattern.compile("\\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,})\\b");
    private static final Pattern PEM_KEY = Pattern.compile("(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----");
    private static final Pattern SECRET_KV = Pattern.compile("(?i)\\b((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|webhook[_-]?secret|client[_-]?secret|jwt[_-]?secret|private[_-]?key|secret[_-]?key|aws[_-]?secret[_-]?access[_-]?key|password|passwd|pwd|secret|token)\\s*[:=]\\s*)(?:\"[^\"]*\"|'[^']*'|[^\\s,;]+)");

    private CopilotEvidenceSupport() {}

    record ParsedTargets(Long projectId, Long incidentId, Long pipelineId, Long deploymentId) {
        boolean hasEntityTarget() {
            return incidentId != null || pipelineId != null || deploymentId != null;
        }
    }

    record ProjectIntents(boolean metrics, boolean pods, boolean logs, boolean pipelines, boolean slo, boolean cost, boolean summary) {
        static ProjectIntents detect(String prompt) {
            String lower = prompt == null ? "" : prompt.toLowerCase(Locale.ROOT);
            boolean metrics = containsAny(lower, "cpu", "memory", "ram", "utilization", "prometheus", "metric", "capacity", "saturation");
            boolean pods = containsAny(lower, "pod", "pods", "kubernetes", "k8s", "unhealthy", "crashloop", "oom", "restart");
            boolean logs = containsAny(lower, "log", "logs", "error", "exception", "timeout", "stack", "trace");
            boolean pipelines = containsAny(lower, "pipeline", "ci/cd", "cicd", "workflow", "github action", "build");
            boolean slo = containsAny(lower, "slo", "sli", "error budget", "burn rate", "latency", "availability", "breach");
            boolean cost = containsAny(lower, "cost", "spend", "billing", "aws", "right-sizing", "rightsizing", "savings");
            boolean summary = (!metrics && !pods && !logs && !pipelines && !slo && !cost)
                    || containsAny(lower, "summar", "overview", "status", "health", "review", "what is happening");
            return new ProjectIntents(metrics, pods, logs, pipelines, slo, cost, summary);
        }
    }

    static ParsedTargets parseTargets(String prompt, Long explicitDeploymentId, Long explicitProjectId) {
        String text = stripTrailingJson(prompt != null ? prompt : "");
        StringBuilder masked = new StringBuilder(text);
        Set<Long> projects = extractIdsAndMask(PROJECT_REF, text, masked);
        if (explicitProjectId != null) projects.add(explicitProjectId);
        Set<Long> incidents = extractIdsAndMask(INCIDENT_REF, text, masked);
        Set<Long> pipelines = extractIdsAndMask(PIPELINE_REF, text, masked);
        Set<Long> deployments = extractIdsAndMask(DEPLOYMENT_REF, text, masked);
        if (explicitDeploymentId != null) deployments.add(explicitDeploymentId);

        Set<Long> shorthand = extractIds(SHORTHAND_REF, masked.toString());
        if (projects.isEmpty() && incidents.isEmpty() && pipelines.isEmpty() && deployments.isEmpty()) {
            if (shorthand.size() > 1) {
                throw new IllegalArgumentException("Multiple targets referenced; specify a single project, incident, pipeline, or deployment ID.");
            }
            deployments.addAll(shorthand);
        } else if (!shorthand.isEmpty()) {
            throw new IllegalArgumentException("Multiple targets referenced; specify a single project, incident, pipeline, or deployment ID.");
        }

        if (projects.size() > 1) {
            throw new IllegalArgumentException("Multiple projects referenced; specify a single project ID.");
        }
        if (incidents.size() > 1) {
            throw new IllegalArgumentException("Multiple incidents referenced; specify a single incident ID.");
        }
        if (pipelines.size() > 1) {
            throw new IllegalArgumentException("Multiple pipeline runs referenced; specify a single pipeline ID.");
        }
        if (deployments.size() > 1) {
            throw new IllegalArgumentException("Multiple deployments referenced; specify a single deployment ID.");
        }

        int entityKinds = (incidents.isEmpty() ? 0 : 1) + (pipelines.isEmpty() ? 0 : 1) + (deployments.isEmpty() ? 0 : 1);
        if (entityKinds > 1) {
            throw new IllegalArgumentException("Multiple target types referenced; ask about one incident, pipeline, or deployment at a time.");
        }

        return new ParsedTargets(firstOrNull(projects), firstOrNull(incidents), firstOrNull(pipelines), firstOrNull(deployments));
    }

    static boolean isUnscopedLiveQuery(String prompt) {
        if (prompt == null || prompt.isBlank()) return false;
        String lower = prompt.toLowerCase(Locale.ROOT);
        if (lower.contains("deploy")) return false;
        return lower.matches(".*\\b(which|what|show|list|check|get|how\\s+is|how\\s+are|status\\s+of)\\b.*\\b(pods?|cpu|memory|ram|metrics?|pipelines?)\\b.*")
                || lower.matches(".*\\b(cpu|memory)\\s+(usage|utilization|for|in)\\b.*")
                || lower.matches(".*\\bunhealthy\\s+pods?\\b.*")
                || lower.matches(".*\\bwhy\\s+did\\s+(?:the\\s+)?pipeline\\b.*");
    }

    static String redactSecrets(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String out = PEM_KEY.matcher(raw).replaceAll("[REDACTED_PRIVATE_KEY]");
        out = URL_CREDS.matcher(out).replaceAll("$1[REDACTED]@");
        out = DSN_CREDS.matcher(out).replaceAll("$1[REDACTED]$3");
        out = AUTH_HEADER.matcher(out).replaceAll("$1[REDACTED]");
        out = BEARER_TOKEN.matcher(out).replaceAll("$1[REDACTED]");
        out = KNOWN_TOKEN.matcher(out).replaceAll("[REDACTED]");
        out = SECRET_KV.matcher(out).replaceAll("$1[REDACTED]");
        return out;
    }

    static List<String> collectPrometheusEvidence(PrometheusService prom, long projectId) {
        List<String> lines = new ArrayList<>();
        if (prom == null) {
            lines.add("Live Prometheus CPU/memory: unavailable (Prometheus service is not configured).");
            return lines;
        }

        String label = "project=\"" + projectId + "\"";
        OptionalDouble cpu = finite(prom.query("100 - 100 * avg(rate(node_cpu_seconds_total{mode=\"idle\"," + label + "}[5m]))"), true);
        if (cpu.isEmpty()) {
            cpu = finite(prom.query("avg(rate(container_cpu_usage_seconds_total{" + label + "}[5m])) * 100"), false);
        }

        OptionalDouble mem = finite(prom.query("100 * (1 - sum(node_memory_MemAvailable_bytes{" + label + "}) / sum(node_memory_MemTotal_bytes{" + label + "}))"), true);
        boolean memIsPercent = mem.isPresent();
        if (mem.isEmpty()) {
            mem = finite(prom.query("avg(container_memory_usage_bytes{" + label + "})"), false);
        }

        if (cpu.isEmpty() && mem.isEmpty() && !prom.isAvailable()) {
            lines.add("Live Prometheus CPU/memory: unavailable (Prometheus unreachable or disabled).");
            return lines;
        }

        if (cpu.isPresent()) {
            lines.add("Live Prometheus CPU (project #" + projectId + "): "
                    + String.format(Locale.ROOT, "%.1f%%", cpu.getAsDouble()));
        } else {
            lines.add("Live Prometheus CPU (project #" + projectId + "): no matching project-scoped samples (unavailable; not 0%).");
        }

        if (mem.isPresent()) {
            String formatted = memIsPercent
                    ? String.format(Locale.ROOT, "%.1f%%", mem.getAsDouble())
                    : formatBytes(mem.getAsDouble());
            lines.add("Live Prometheus memory (project #" + projectId + "): " + formatted);
        } else {
            lines.add("Live Prometheus memory (project #" + projectId + "): no matching project-scoped samples (unavailable; not 0%).");
        }

        return lines;
    }

    static List<String> collectSloEvidence(JdbcTemplate db, long projectId) {
        if (db == null) return List.of();
        List<String> lines = new ArrayList<>();
        lines.addAll(queryQuietly(db, """
                SELECT name, service, environment, availability_target, latency_target_ms
                FROM slo_objectives WHERE project_id = ? ORDER BY id DESC LIMIT 5
                """, new Object[]{projectId}, (rs, n) -> String.format(Locale.ROOT,
                "SLO `%s` (%s / %s) · target >=%.3f%% avail, <=%dms latency",
                redactSecrets(rs.getString(1)), redactSecrets(rs.getString(2)),
                redactSecrets(rs.getString(3)), rs.getDouble(4), rs.getInt(5))));
        lines.addAll(queryQuietly(db, """
                SELECT breach_type, observed_value, target_value, burn_rate, attribution_summary
                FROM slo_breach_attributions WHERE project_id = ? ORDER BY id DESC LIMIT 5
                """, new Object[]{projectId}, (rs, n) -> String.format(Locale.ROOT,
                "SLO breach [%s] observed %.3f vs target %.3f (%.2fx burn) · %s",
                rs.getString(1), rs.getDouble(2), rs.getDouble(3), rs.getDouble(4),
                redactSecrets(rs.getString(5)))));
        return lines;
    }

    static List<String> collectCostEvidence(JdbcTemplate db, long projectId) {
        if (db == null) return List.of();
        return queryQuietly(db, """
                SELECT service_name, SUM(amount_usd), MAX(currency)
                FROM aws_cost_snapshots
                WHERE project_id = ?
                GROUP BY service_name
                ORDER BY SUM(amount_usd) DESC LIMIT 5
                """, new Object[]{projectId}, (rs, n) -> String.format(Locale.ROOT,
                "AWS billing · %s: $%.2f %s",
                redactSecrets(rs.getString(1)), rs.getDouble(2), rs.getString(3)));
    }

    static List<String> collectRecurrenceEvidence(JdbcTemplate db, long projectId) {
        if (db == null) return List.of();
        return queryQuietly(db, """
                SELECT environment, service_or_resource, event_type, occurrence_count, incident_count
                FROM alert_recurrence_stats WHERE project_id = ?
                ORDER BY occurrence_count DESC LIMIT 4
                """, new Object[]{projectId}, (rs, n) -> "Recurring alert · " + redactSecrets(rs.getString(2))
                + (rs.getString(1) != null && !rs.getString(1).isBlank() ? " (" + redactSecrets(rs.getString(1)) + ")" : "")
                + " · " + rs.getString(3) + " ×" + rs.getLong(4) + " across " + rs.getLong(5) + " incident(s)");
    }

    static List<String> collectIncidentRemediationEvidence(JdbcTemplate db, long projectId, long incidentId) {
        if (db == null) return List.of();
        List<String> lines = new ArrayList<>();
        lines.addAll(queryQuietly(db, """
                SELECT environment, blast_radius, blast_radius_score
                FROM incidents WHERE id = ? AND project_id = ?
                """, new Object[]{incidentId, projectId}, (rs, n) -> "Blast radius · "
                + (rs.getString(1) != null && !rs.getString(1).isBlank() ? rs.getString(1) + " · " : "")
                + rs.getString(2) + " (score " + rs.getInt(3) + ")"));
        lines.addAll(queryQuietly(db, """
                SELECT action_type, target_resource, status, approved_by_name, outcome_message
                FROM remediation_executions WHERE incident_id = ? AND project_id = ?
                ORDER BY id DESC LIMIT 3
                """, new Object[]{incidentId, projectId}, (rs, n) -> "Remediation [" + rs.getString(1) + "] on `"
                + redactSecrets(rs.getString(2)) + "` -> " + rs.getString(3)
                + " (approved by " + redactSecrets(rs.getString(4)) + "): " + redactSecrets(rs.getString(5))));
        return lines;
    }

    static List<String> collectPodEvidence(JdbcTemplate db, PrometheusService prom, long projectId) {
        List<String> lines = new ArrayList<>();
        if (prom == null) {
            lines.add("Live Kubernetes pod phases: unavailable (Prometheus service is not configured).");
        } else {
            String expectedProject = Long.toString(projectId);
            List<PrometheusService.PrometheusResult> rows = prom.queryVector(
                    "kube_pod_status_phase{project=\"" + projectId + "\"} == 1");
            Map<String, String> phasesByPod = new LinkedHashMap<>();
            if (rows != null) {
                for (PrometheusService.PrometheusResult row : rows) {
                    if (row == null || row.metric() == null) continue;
                    if (!Double.isFinite(row.value()) || Math.abs(row.value() - 1.0) > 1e-9) continue;
                    if (!expectedProject.equals(row.metric().get("project"))) continue;
                    String ns = trimToNull(row.metric().get("namespace"));
                    String pod = trimToNull(row.metric().get("pod"));
                    String phase = trimToNull(row.metric().get("phase"));
                    if (ns == null || pod == null || phase == null) continue;
                    String podKey = ns + "/" + pod;
                    String existing = phasesByPod.get(podKey);
                    if (existing == null || (isHealthyPodPhase(existing) && !isHealthyPodPhase(phase))) {
                        phasesByPod.put(podKey, phase);
                    }
                }
            }

            if (phasesByPod.isEmpty()) {
                if (!prom.isAvailable()) {
                    lines.add("Live Kubernetes pod phases: unavailable (Prometheus unreachable or disabled).");
                } else {
                    lines.add("Live Kubernetes pod phases (project #" + projectId + "): unavailable (no matching project-scoped pod phase metrics).");
                }
            } else {
                List<Map.Entry<String, String>> unhealthy = phasesByPod.entrySet().stream()
                        .filter(e -> !isHealthyPodPhase(e.getValue()))
                        .toList();
                lines.add("Live Kubernetes pod phases (project #" + projectId + "): " + phasesByPod.size()
                        + " pod(s) observed (" + unhealthy.size()
                        + " in Failed/Pending/Unknown phase; Running phase does not confirm container readiness).");
                int shown = 0;
                for (Map.Entry<String, String> entry : unhealthy) {
                    if (shown >= MAX_POD_PHASE_EVIDENCE) {
                        lines.add("- ... and " + (unhealthy.size() - shown) + " more pod(s) in Failed/Pending/Unknown phase.");
                        break;
                    }
                    lines.add("- Unhealthy pod phase `" + redactSecrets(entry.getKey()) + "` · phase=" + redactSecrets(entry.getValue()));
                    shown++;
                }
            }
        }

        lines.addAll(collectRecordedPodEvidence(db, projectId));

        return lines;
    }

    static List<String> collectRecordedPodEvidence(JdbcTemplate db, long projectId) {
        List<String> lines = new ArrayList<>();
        if (db != null) {
            List<String> recordedPodRows = queryQuietly(db, """
                    SELECT p.pod_name, p.namespace, p.pod_status, p.cpu_usage, p.memory_usage
                    FROM pods p
                    JOIN containers c ON p.container_id = c.container_id
                    JOIN deployments d ON c.deployment_id = d.id
                    WHERE d.project_id = ? AND COALESCE(d.source, '') <> 'SIMULATED'
                    ORDER BY p.pod_id DESC LIMIT 10
                    """, new Object[]{projectId}, (rs, n) -> {
                String name = rs.getString(1);
                String ns = rs.getString(2);
                String status = rs.getString(3);
                String cpu = rs.getString(4);
                String mem = rs.getString(5);
                return "Recorded pod (DB) `" + (ns != null ? ns + "/" : "") + (name != null ? name : "unnamed")
                        + "` · status=" + status
                        + (cpu != null ? " · cpu=" + cpu : "")
                        + (mem != null ? " · memory=" + mem : "");
            });
            lines.addAll(recordedPodRows);

            List<String> resourceCounts = queryQuietly(db, """
                    SELECT status, COUNT(*) FROM resources WHERE project_id = ? AND UPPER(resource_type) = 'POD' GROUP BY status
                    """, new Object[]{projectId}, (rs, n) -> "Recorded pods (DB) · " + rs.getString(1) + " · " + rs.getLong(2));
            lines.addAll(resourceCounts);

            List<String> unhealthyRecorded = queryQuietly(db, """
                    SELECT name, status FROM resources
                    WHERE project_id = ? AND UPPER(resource_type) = 'POD'
                      AND UPPER(status) NOT IN ('RUNNING', 'HEALTHY', 'READY', 'ACTIVE', 'UP', 'SUCCEEDED')
                    ORDER BY updated_at DESC LIMIT 6
                    """, new Object[]{projectId}, (rs, n) -> "- Recorded unhealthy pod (DB) `" + rs.getString(1) + "` · status=" + rs.getString(2));
            lines.addAll(unhealthyRecorded);
        }

        return lines;
    }

    static List<String> extractPipelineErrorLines(String buildLogs) {
        if (buildLogs == null || buildLogs.isBlank()) return List.of();
        List<String> errors = new ArrayList<>();
        List<String> tail = new ArrayList<>();
        for (String line : buildLogs.split("\\R")) {
            String clean = line.replaceFirst("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z\\s*", "").trim();
            if (clean.isEmpty()) continue;
            tail.add(clean);
            if (tail.size() > 3) tail.remove(0);
            String lower = clean.toLowerCase(Locale.ROOT);
            if (lower.contains("##[error]") || lower.contains("error") || lower.contains("exception")
                    || lower.contains("failed") || lower.contains("fatal") || lower.contains("oomkilled") || lower.contains("exit code")) {
                errors.add(truncate(redactSecrets(clean.replace("##[error]", "").trim()), 200));
                if (errors.size() >= 5) break;
            }
        }
        if (!errors.isEmpty()) return errors;
        List<String> out = new ArrayList<>();
        for (String line : tail) out.add(truncate(redactSecrets(line), 200));
        return out;
    }

    static List<String> extractFailedJobs(String jobsSummaryJson) {
        if (jobsSummaryJson == null || jobsSummaryJson.isBlank()) return List.of();
        List<String> failed = new ArrayList<>();
        try {
            JsonNode jobs = JSON.readTree(jobsSummaryJson);
            if (!jobs.isArray()) return List.of();
            for (JsonNode job : jobs) {
                String conclusion = job.path("conclusion").asText("");
                String status = job.path("status").asText("");
                if ("failure".equalsIgnoreCase(conclusion) || "timed_out".equalsIgnoreCase(conclusion) || "failed".equalsIgnoreCase(status)) {
                    String jobName = job.path("name").asText("job");
                    StringBuilder item = new StringBuilder("Failed job `" + redactSecrets(jobName) + "`");
                    List<String> failedSteps = new ArrayList<>();
                    for (JsonNode step : job.path("steps")) {
                        String stepConclusion = step.path("conclusion").asText("");
                        if ("failure".equalsIgnoreCase(stepConclusion) || "timed_out".equalsIgnoreCase(stepConclusion)) {
                            failedSteps.add(redactSecrets(step.path("name").asText("step")));
                        }
                    }
                    if (!failedSteps.isEmpty()) {
                        item.append(" (steps: ").append(String.join(", ", failedSteps)).append(")");
                    }
                    failed.add(item.toString());
                    if (failed.size() >= 5) break;
                }
            }
        } catch (Exception ignored) {}
        return failed;
    }

    static String classifyPipelineFailure(PipelineRunEntity run, List<String> errorLines) {
        if (run.getAiErrorCategory() != null && !run.getAiErrorCategory().isBlank()) {
            return run.getAiErrorCategory();
        }
        String combined = (String.join("\n", errorLines) + "\n" + (run.getBuildLogs() != null ? run.getBuildLogs() : ""))
                .toLowerCase(Locale.ROOT);
        if (combined.contains("401") || combined.contains("403") || combined.contains("permission denied") || combined.contains("bad credentials")) {
            return "CI_PERMISSION_AUTH_ERROR";
        }
        if (combined.contains("dockerfile") || combined.contains("failed to solve") || combined.contains("copy failed")) {
            return "DOCKER_BUILD_FAILURE";
        }
        if (combined.contains("tests failed") || combined.contains("assertionerror") || combined.contains("surefire") || combined.contains("vitest") || combined.contains("pytest")) {
            return "TEST_FAILURE";
        }
        if (combined.contains("error ts") || combined.contains("eslint") || combined.contains("typecheck")) {
            return "LINT_TYPECHECK_ERROR";
        }
        if (combined.contains("compilation") || combined.contains("cannot find symbol") || combined.contains("build failed")) {
            return "BUILD_COMPILE_ERROR";
        }
        if (combined.contains("out of memory") || combined.contains("oomkilled") || combined.contains("exit code 137")
                || (run.getExitCode() != null && run.getExitCode() == 137)) {
            return "KUBERNETES_OOM_KILLED";
        }
        return "PIPELINE_EXECUTION_FAILURE";
    }

    static String pipelineRemediation(String category, Long runId) {
        return switch (category) {
            case "CI_PERMISSION_AUTH_ERROR" ->
                    "1. Verify CI integration permissions and rotate any expired credentials (do not log raw tokens).\n2. Inspect workflow permission scopes for run #" + runId + ".\n3. Re-run the pipeline after updating access configuration.";
            case "DOCKER_BUILD_FAILURE" ->
                    "1. Verify Dockerfile `COPY`/`ADD` paths and `.dockerignore`.\n2. Reproduce locally with `docker build --no-cache .`.\n3. Check registry reachability and retry run #" + runId + ".";
            case "TEST_FAILURE" ->
                    "1. Run the failing test suite locally against the commit from run #" + runId + ".\n2. Inspect the failing assertion and test fixture changes.\n3. Push a fix commit and monitor the next run.";
            case "LINT_TYPECHECK_ERROR" ->
                    "1. Run the project typechecker/linter locally.\n2. Fix the reported type or lint violations.\n3. Push the fix commit to re-verify CI.";
            case "BUILD_COMPILE_ERROR" ->
                    "1. Inspect the first compiler error in pipeline #" + runId + ".\n2. Run a clean local build (`./mvnw clean compile` or `npm run build`).\n3. Commit the fix and trigger CI.";
            case "KUBERNETES_OOM_KILLED" ->
                    "1. Increase runner/JVM memory limits for the failing job.\n2. Split heavy test or build steps.\n3. Re-run pipeline #" + runId + " and monitor memory usage.";
            default ->
                    "1. Inspect the failing step and error lines on Pipeline #" + runId + ".\n2. Reproduce the failing command locally on the same branch.\n3. Fix the root cause and re-run the workflow.";
        };
    }

    static String formatBytes(double bytes) {
        if (bytes >= 1024.0 * 1024.0 * 1024.0) {
            return String.format(Locale.ROOT, "%.2f GiB", bytes / (1024.0 * 1024.0 * 1024.0));
        }
        if (bytes >= 1024.0 * 1024.0) {
            return String.format(Locale.ROOT, "%.1f MiB", bytes / (1024.0 * 1024.0));
        }
        return String.format(Locale.ROOT, "%.0f KiB", bytes / 1024.0);
    }

    static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, Math.max(0, max - 3)) + "...";
    }

    static <T> List<T> queryQuietly(JdbcTemplate db, String sql, Object[] args, RowMapper<T> mapper) {
        if (db == null) return List.of();
        try {
            return db.query(sql, mapper, args);
        } catch (DataAccessException ignored) {
            return List.of();
        }
    }

    private static String stripTrailingJson(String prompt) {
        Matcher m = TRAILING_JSON.matcher(prompt);
        return m.matches() ? m.group(1) : prompt;
    }

    private static Set<Long> extractIdsAndMask(Pattern pattern, String text, StringBuilder masked) {
        Set<Long> ids = new LinkedHashSet<>();
        Matcher matcher = pattern.matcher(text);
        while (matcher.find()) {
            ids.add(Long.parseLong(matcher.group(1)));
            for (int i = matcher.start(); i < matcher.end(); i++) {
                masked.setCharAt(i, ' ');
            }
        }
        return ids;
    }

    private static Set<Long> extractIds(Pattern pattern, String text) {
        Set<Long> ids = new LinkedHashSet<>();
        Matcher matcher = pattern.matcher(text);
        while (matcher.find()) {
            ids.add(Long.parseLong(matcher.group(1)));
        }
        return ids;
    }

    private static Long firstOrNull(Set<Long> values) {
        return values.isEmpty() ? null : values.iterator().next();
    }

    private static boolean containsAny(String haystack, String... needles) {
        for (String n : needles) {
            if (haystack.contains(n)) return true;
        }
        return false;
    }

    private static OptionalDouble finite(OptionalDouble val, boolean percentage) {
        if (val == null || val.isEmpty()) return OptionalDouble.empty();
        double v = val.getAsDouble();
        if (!Double.isFinite(v) || v < 0) return OptionalDouble.empty();
        if (percentage && v > 100.0) return OptionalDouble.empty();
        return val;
    }

    private static boolean isHealthyPodPhase(String phase) {
        return "Running".equalsIgnoreCase(phase) || "Succeeded".equalsIgnoreCase(phase);
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}

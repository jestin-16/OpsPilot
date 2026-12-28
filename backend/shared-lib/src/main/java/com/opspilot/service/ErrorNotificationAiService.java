package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.NotificationRepository;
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
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Enriches cross-tool notifications (Kubernetes, Docker, Blackbox probes, System Logs,
 * Deployments, Incidents, and CI/CD pipelines) with AI root-cause and remediation guidance.
 */
@Service
public class ErrorNotificationAiService {

    private static final Logger log = LoggerFactory.getLogger(ErrorNotificationAiService.class);

    @Autowired
    private NotificationRepository notificationRepository;

    @Value("${opspilot.ai.service-url:http://localhost:8086}")
    private String aiServiceUrl = "http://localhost:8086";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(1500))
            .build();

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final java.util.concurrent.atomic.AtomicLong aiBackoffUntilMs = new java.util.concurrent.atomic.AtomicLong(0L);
    private static final long AI_FAILURE_COOLDOWN_MS = 30_000L;

    /**
     * Populates AI diagnosis fields when missing, normalizes sourceType/title, and persists.
     */
    public NotificationEntity enrichAndSaveNotification(
            NotificationEntity notif,
            String projectName,
            String resourceName,
            String contextLogs) {
        if (notif == null) return null;

        String normalizedTool = normalizeSourceType(notif.getSourceType(), notif.getType(), notif.getMessage(), contextLogs);
        notif.setSourceType(normalizedTool);
        if (notif.getTitle() == null || notif.getTitle().isBlank()) {
            notif.setTitle(buildDefaultTitle(normalizedTool, projectName, notif.getMessage()));
        }

        if (notif.getAiExplanation() == null || notif.getAiExplanation().isBlank()
                || notif.getAiRemediation() == null || notif.getAiRemediation().isBlank()) {
            AiErrorInsight insight = callAiOrFallback(normalizedTool, notif.getTitle(), notif.getMessage(),
                    projectName, resourceName, contextLogs);
            if (notif.getAiExplanation() == null || notif.getAiExplanation().isBlank()) {
                notif.setAiExplanation(insight.howItOccurred());
            }
            if (notif.getAiRemediation() == null || notif.getAiRemediation().isBlank()) {
                notif.setAiRemediation(insight.howToRectify());
            }
        }
        sanitizeColumns(notif);
        return notificationRepository.save(notif);
    }

    /**
     * Re-evaluates and populates AI analysis fields on an existing notification without saving it,
     * allowing callers to persist only AI columns without racing with concurrent read-state writes.
     */
    public NotificationEntity populateAnalysis(NotificationEntity notif) {
        if (notif == null) return null;
        String tool = normalizeSourceType(notif.getSourceType(), notif.getType(), notif.getMessage(), notif.getTitle());
        notif.setSourceType(tool);
        if (notif.getTitle() == null || notif.getTitle().isBlank()) {
            notif.setTitle(buildDefaultTitle(tool, null, notif.getMessage()));
        }
        AiErrorInsight insight = callAiOrFallback(tool, notif.getTitle(), notif.getMessage(), null, null, notif.getMessage());
        notif.setAiExplanation(insight.howItOccurred());
        notif.setAiRemediation(insight.howToRectify());
        sanitizeColumns(notif);
        return notif;
    }

    /**
     * Re-evaluates and persists AI analysis on an existing notification (used by Notification Center).
     */
    public NotificationEntity analyzeExisting(NotificationEntity notif) {
        if (notif == null) return null;
        return notificationRepository.save(populateAnalysis(notif));
    }

    static String normalizeSourceType(String explicitSource, String type, String message, String context) {
        if (explicitSource != null && !explicitSource.isBlank()) {
            return canonicalToolName(explicitSource);
        }
        String combined = ((type != null ? type : "") + " " + (message != null ? message : "") + " " + (context != null ? context : ""))
                .toLowerCase(Locale.ROOT);
        if (combined.contains("pipeline") || combined.contains("github") || combined.contains("jenkins")
                || combined.contains("workflow") || combined.contains("pull_request")) {
            return "GITHUB_ACTIONS";
        }
        if (combined.contains("kube") || combined.contains("pod") || combined.contains("crashloop")
                || combined.contains("oomkilled") || combined.contains("kubectl")) {
            return "KUBERNETES";
        }
        if (combined.contains("docker") || combined.contains("container")) {
            return "DOCKER";
        }
        if (combined.contains("blackbox") || combined.contains("probe") || combined.contains("tls")
                || combined.contains("ssl") || combined.contains("dns") || combined.contains("http 5")) {
            return "BLACKBOX";
        }
        if (combined.contains("slo") || combined.contains("error budget") || combined.contains("burn rate")) {
            return "SLO";
        }
        if (combined.contains("aws cost") || combined.contains("billing") || combined.contains("right-sizing") || combined.contains("cost anomaly")) {
            return "CAPACITY_COST";
        }
        if (combined.contains("deploy")) {
            return "DEPLOYMENT";
        }
        if (combined.contains("hikari") || combined.contains("log") || combined.contains("exception")
                || combined.contains("cpu") || combined.contains("memory")) {
            return "SYSTEM_LOGS";
        }
        if ("INCIDENT_OPENED".equalsIgnoreCase(type) || "INCIDENT_RESOLVED".equalsIgnoreCase(type)) {
            return "INCIDENT";
        }
        return "SYSTEM_LOGS";
    }

    private static final Pattern CI_ALIAS_PATTERN =
            Pattern.compile("(?:^|[^A-Z0-9])(CI|CICD|CIRCLECI)(?:$|[^A-Z0-9])");
    private static final Pattern SOURCE_LABEL_PATTERN =
            Pattern.compile("\\b(?:for\\s+)?source\\s+['\"][^'\"]{1,200}['\"]");
    private static final Pattern WEBHOOK_KEY_PATTERN =
            Pattern.compile("\\(webhook:\\d+\\)");
    public static final int MAX_MESSAGE_LENGTH = 1024;
    public static final int MAX_TITLE_LENGTH = 512;

    private static String canonicalToolName(String raw) {
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        return switch (upper) {
            case "KUBERNETES", "DOCKER", "BLACKBOX", "GITHUB_ACTIONS", "GITLAB", "GITLAB_CI", "JENKINS", "SLO",
                 "CAPACITY_COST", "ANOMALY", "DEPLOYMENT", "INCIDENT",
                 "PROMETHEUS", "SYSTEM_LOGS" -> upper;
            default -> {
                if (upper.contains("KUBE") || upper.contains("K8S")) yield "KUBERNETES";
                if (upper.contains("DOCKER")) yield "DOCKER";
                if (upper.contains("BLACKBOX") || upper.contains("PROBE")) yield "BLACKBOX";
                if (upper.contains("GITLAB")) yield "GITLAB_CI";
                if (upper.contains("JENKINS")) yield "JENKINS";
                if (upper.contains("GITHUB") || CI_ALIAS_PATTERN.matcher(upper).find()) yield "GITHUB_ACTIONS";
                if (upper.contains("SLO") || upper.contains("BUDGET")) yield "SLO";
                if (upper.contains("COST") || upper.contains("BILLING") || upper.contains("CAPACITY")) yield "CAPACITY_COST";
                if (upper.contains("ANOMALY")) yield "ANOMALY";
                if (upper.contains("DEPLOY")) yield "DEPLOYMENT";
                if (upper.contains("INCIDENT")) yield "INCIDENT";
                if (upper.contains("PROMETHEUS")) yield "PROMETHEUS";
                if (upper.contains("LOG") || upper.contains("ALERT")) yield "SYSTEM_LOGS";
                yield upper;
            }
        };
    }

    private static String buildDefaultTitle(String tool, String projectName, String message) {
        String scope = (projectName != null && !projectName.isBlank()) ? projectName + " · " : "";
        String prefix = switch (tool) {
            case "KUBERNETES" -> "Kubernetes Alert";
            case "DOCKER" -> "Docker Runtime Alert";
            case "BLACKBOX" -> "Probe Failure";
            case "GITHUB_ACTIONS" -> "CI/CD Failure";
            case "GITLAB", "GITLAB_CI" -> "GitLab CI Failure";
            case "JENKINS" -> "Jenkins Failure";
            case "DEPLOYMENT" -> "Deployment Alert";
            case "INCIDENT" -> "Incident Alert";
            case "SLO" -> "SLO / Error Budget Alert";
            case "CAPACITY_COST" -> "Capacity & Cost Alert";
            case "ANOMALY" -> "Metric Anomaly Alert";
            default -> "System Telemetry Alert";
        };
        if (message != null && !message.isBlank()) {
            String single = message.replaceAll("\\s+", " ").trim();
            if (single.length() <= 72) {
                return scope + prefix + " · " + single;
            }
        }
        return scope + prefix;
    }

    AiErrorInsight callAiOrFallback(String tool, String title, String message, String projectName, String resourceName, String logs) {
        String safeTitle = CredentialMasker.mask(title);
        String safeMessage = CredentialMasker.mask(message);
        String safeLogs = CredentialMasker.mask(logs);
        if (aiServiceUrl != null && !aiServiceUrl.isBlank() && System.currentTimeMillis() >= aiBackoffUntilMs.get()) {
            try {
                Map<String, Object> payload = new HashMap<>();
                payload.put("tool", tool);
                payload.put("title", safeTitle != null ? safeTitle : "");
                payload.put("message", safeMessage != null ? safeMessage : "");
                payload.put("projectName", projectName != null ? projectName : "");
                payload.put("resourceName", resourceName != null ? resourceName : "");
                payload.put("logs", safeLogs != null ? truncate(safeLogs, 8000) : "");

                String url = aiServiceUrl.replaceAll("/+$", "") + "/api/v1/ai/analyze-error";
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .header("Content-Type", "application/json")
                        .timeout(Duration.ofSeconds(3))
                        .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(payload)))
                        .build();

                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    aiBackoffUntilMs.set(0L);
                    JsonNode root = objectMapper.readTree(resp.body());
                    String cat = root.path("errorCategory").asText(tool + "_ERROR");
                    String how = root.path("howItOccurred").asText("");
                    String rectify = root.path("howToRectify").asText("");
                    if (!how.isBlank() && !rectify.isBlank()) {
                        return new AiErrorInsight(cat, how, rectify);
                    }
                } else {
                    aiBackoffUntilMs.set(System.currentTimeMillis() + AI_FAILURE_COOLDOWN_MS);
                }
            } catch (Exception e) {
                aiBackoffUntilMs.set(System.currentTimeMillis() + AI_FAILURE_COOLDOWN_MS);
                log.debug("AI analyze-error unavailable for tool {}, using deterministic rescue fallback for 30s: {}", tool, e.getMessage());
            }
        }
        return deterministicFallback(tool, safeMessage, projectName, resourceName);
    }

    static AiErrorInsight deterministicFallback(String tool, String message, String projectName, String resourceName) {
        String target = (projectName != null && !projectName.isBlank()) ? projectName
                : (resourceName != null && !resourceName.isBlank() ? resourceName : "workspace");
        String signal = message != null && !message.isBlank() ? truncate(message.replaceAll("\\s+", " ").trim(), 220) : "operational anomaly detected";
        String lower = stripNamedIdentifiers(signal.toLowerCase(Locale.ROOT), projectName, resourceName);

        if (lower.contains("oomkilled") || lower.contains("out of memory") || lower.contains("exit code 137")) {
            return new AiErrorInsight("KUBERNETES_OOM_KILLED",
                    "Memory pressure in **" + target + "** triggered an out-of-memory kill (`" + signal + "`).",
                    "1. Raise container/JVM memory limits (`resources.limits.memory` or `-XX:MaxRAMPercentage=75.0`).\n"
                            + "2. Check recent heap allocations or large payload processing spikes.\n"
                            + "3. Re-verify pod/container stability after rollout.");
        }
        if (lower.contains("crashloop") || lower.contains("beancreationexception") || lower.contains("failed to start")) {
            return new AiErrorInsight("KUBERNETES_CRASHLOOP_BACKOFF",
                    "Workload startup failed in **" + target + "**, causing repeated restarts (`" + signal + "`).",
                    "1. Stream previous container logs (`kubectl logs <pod> --previous` or `docker logs <container>`).\n"
                            + "2. Check mounted Secrets, ConfigMaps, and required environment variables.\n"
                            + "3. Roll back to the last known good release if configuration is invalid.");
        }
        if (lower.contains("hikari") || lower.contains("connection pool") || lower.contains("deadlock")) {
            return new AiErrorInsight("DATABASE_CONTENTION",
                    "Database connection or transaction contention occurred in **" + target + "** (`" + signal + "`).",
                    "1. Inspect active queries in PostgreSQL (`SELECT pid, state, query FROM pg_stat_activity WHERE state != 'idle';`).\n"
                            + "2. Verify HikariCP pool bounds and transaction durations.\n"
                            + "3. Eliminate long external calls inside `@Transactional` blocks.");
        }

        return switch (tool) {
            case "KUBERNETES" -> new AiErrorInsight("KUBERNETES_ERROR",
                    "Kubernetes resource alert for **" + target + "**: `" + signal + "`.",
                    "1. Run `kubectl describe pod <pod>` to inspect scheduling/probe failures.\n"
                            + "2. Check `kubectl logs <pod> --previous` for runtime exceptions.\n"
                            + "3. Verify readiness/liveness probe thresholds and resource requests.");
            case "DOCKER" -> new AiErrorInsight("DOCKER_ERROR",
                    "Docker container error detected for **" + target + "**: `" + signal + "`.",
                    "1. Inspect container exit status and stderr (`docker ps -a` and `docker logs --tail 100 <container>`).\n"
                            + "2. Check port conflicts, volume permissions, and env configuration.\n"
                            + "3. Recreate and health-check the affected service.");
            case "BLACKBOX" -> new AiErrorInsight("BLACKBOX_PROBE_FAILURE",
                    "External endpoint availability/TLS probe failed for **" + target + "**: `" + signal + "`.",
                    "1. Verify upstream application health and open listener port.\n"
                            + "2. Confirm DNS records, TLS certificate validity, and ingress routes.\n"
                            + "3. Re-run Blackbox probe once upstream recovers.");
            case "DEPLOYMENT" -> new AiErrorInsight("DEPLOYMENT_FAILURE",
                    "Deployment for **" + target + "** failed during rollout (`" + signal + "`).",
                    "1. Inspect correlated deployment logs and failing startup checks.\n"
                            + "2. Confirm environment variables and database migrations succeeded.\n"
                            + "3. Roll back to the previous healthy version if impact persists.");
            default -> new AiErrorInsight(tool + "_ERROR",
                    "Operational error reported by **" + tool + "** on **" + target + "**: `" + signal + "`.",
                    "1. Inspect correlated logs around the alert timestamp.\n"
                            + "2. Check dependent database, cache, and upstream network health.\n"
                            + "3. Open AI Copilot from this alert for guided verification commands.");
        };
    }

    private static String stripNamedIdentifiers(String lower, String projectName, String resourceName) {
        String sanitized = SOURCE_LABEL_PATTERN.matcher(lower).replaceAll(" ");
        sanitized = WEBHOOK_KEY_PATTERN.matcher(sanitized).replaceAll(" ");
        if (resourceName != null && resourceName.trim().length() >= 3) {
            sanitized = sanitized.replace(resourceName.trim().toLowerCase(Locale.ROOT), " ");
        }
        if (projectName != null && projectName.trim().length() >= 3) {
            sanitized = sanitized.replace(projectName.trim().toLowerCase(Locale.ROOT), " ");
        }
        return sanitized;
    }

    private static void sanitizeColumns(NotificationEntity notif) {
        String msg = notif.getMessage();
        if (msg == null || msg.isBlank()) {
            notif.setMessage("Operational notification recorded");
        } else {
            notif.setMessage(truncateColumn(msg, MAX_MESSAGE_LENGTH));
        }
        if (notif.getTitle() != null) {
            notif.setTitle(truncateColumn(notif.getTitle(), MAX_TITLE_LENGTH));
        }
    }

    public static String truncateColumn(String s, int max) {
        if (s == null || max <= 0 || s.length() <= max) return s;
        if (max <= 3) return s.substring(0, max);
        int end = max - 3;
        if (end > 0 && Character.isHighSurrogate(s.charAt(end - 1))) {
            end--;
        }
        return s.substring(0, end) + "...";
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return truncateColumn(s, max);
    }

    public record AiErrorInsight(String category, String howItOccurred, String howToRectify) {}
}

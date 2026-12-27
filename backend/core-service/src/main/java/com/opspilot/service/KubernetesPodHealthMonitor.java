package com.opspilot.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.impl.KubernetesConnector;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.Integration;
import com.opspilot.entity.Project;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.security.credential.CredentialMasker;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Bounded, read-only scheduled check that inspects connected Kubernetes integrations
 * with unambiguous project and namespace ownership, queuing deduplicated POD_CRASHED
 * alerts (retaining CrashLoopBackOff, OOMKilled, or Failed reason) into the existing
 * AlertEvaluator -> AlertCorrelationQueue pipeline.
 *
 * Enablement settings:
 * - {@code kubernetes.enabled} (env {@code KUBERNETES_ENABLED}, default {@code true})
 * - {@code opspilot.kubernetes.pod-check-enabled} (default {@code true})
 * - {@code opspilot.kubernetes.pod-check-ms} (default {@code 60000} ms)
 * - {@code opspilot.kubernetes.pod-check-initial-delay-ms} (default {@code 30000} ms)
 */
@Component
public class KubernetesPodHealthMonitor {

    private static final Logger log = LoggerFactory.getLogger(KubernetesPodHealthMonitor.class);
    static final String RULE_POD_CRASHED = "POD_CRASHED";
    private static final int MAX_RESOURCE_CHARS = 255;
    private static final int MAX_ENV_CHARS = 50;
    private static final int MAX_SERVICE_CHARS = 120;

    private final IntegrationRepository integrationRepository;
    private final AlertRuleRepository alertRuleRepository;
    private final KubernetesConnector kubernetesConnector;
    private final AlertEvaluator alertEvaluator;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    private boolean kubernetesEnabled = true;
    private boolean podCheckEnabled = true;
    private long dedupCooldownMinutes = 15L;

    /** Tracks the active failure fingerprint and timestamp per project|cluster|namespace|pod. */
    private final Map<String, ObservedFailure> observedFailures = new ConcurrentHashMap<>();

    private record ObservedFailure(String fingerprint, Instant observedAt) {}

    @Autowired
    public KubernetesPodHealthMonitor(IntegrationRepository integrationRepository,
                                      AlertRuleRepository alertRuleRepository,
                                      KubernetesConnector kubernetesConnector,
                                      AlertEvaluator alertEvaluator,
                                      ObjectMapper objectMapper) {
        this(integrationRepository, alertRuleRepository, kubernetesConnector, alertEvaluator,
                objectMapper, Clock.systemUTC());
    }

    KubernetesPodHealthMonitor(IntegrationRepository integrationRepository,
                               AlertRuleRepository alertRuleRepository,
                               KubernetesConnector kubernetesConnector,
                               AlertEvaluator alertEvaluator,
                               ObjectMapper objectMapper,
                               Clock clock) {
        this.integrationRepository = integrationRepository;
        this.alertRuleRepository = alertRuleRepository;
        this.kubernetesConnector = kubernetesConnector;
        this.alertEvaluator = alertEvaluator;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Value("${kubernetes.enabled:true}")
    void setKubernetesEnabled(boolean kubernetesEnabled) {
        this.kubernetesEnabled = kubernetesEnabled;
    }

    @Value("${opspilot.kubernetes.pod-check-enabled:true}")
    void setPodCheckEnabled(boolean podCheckEnabled) {
        this.podCheckEnabled = podCheckEnabled;
    }

    @Value("${opspilot.kubernetes.pod-check-cooldown-minutes:15}")
    void setDedupCooldownMinutes(long dedupCooldownMinutes) {
        this.dedupCooldownMinutes = dedupCooldownMinutes;
    }

    @Scheduled(
            fixedDelayString = "${opspilot.kubernetes.pod-check-ms:60000}",
            initialDelayString = "${opspilot.kubernetes.pod-check-initial-delay-ms:30000}"
    )
    public void scanFailingPods() {
        if (!kubernetesEnabled || !podCheckEnabled) {
            return;
        }
        Instant staleCutoff = Instant.now(clock).minus(Duration.ofMinutes(Math.max(1L, dedupCooldownMinutes) * 2L));
        observedFailures.entrySet().removeIf(entry -> entry.getValue().observedAt().isBefore(staleCutoff));
        List<AlertRule> rules = alertRuleRepository.findByEnabledTrue().stream()
                .filter(r -> RULE_POD_CRASHED.equals(r.getEventType()))
                .toList();
        if (rules.isEmpty()) {
            return;
        }
        List<Integration> integrations = integrationRepository.findActiveKubernetesIntegrationsWithProject();
        if (integrations.isEmpty()) {
            return;
        }

        for (Integration integration : integrations) {
            try {
                scanIntegration(integration, rules);
            } catch (Exception e) {
                log.warn("Kubernetes pod health check failed for integration {} ({})",
                        integration.getId(), e.getClass().getSimpleName());
            }
        }
    }

    private void scanIntegration(Integration integration, List<AlertRule> podRules) {
        Project project = integration.getProject();
        if (project == null || project.getId() == null) {
            return;
        }
        Map<String, String> settings = parseStringMap(integration.getConfiguration());
        String namespace = resolveExplicitNamespace(settings);
        if (namespace == null) {
            log.debug("Skipping Kubernetes integration {}: explicit single namespace is required", integration.getId());
            return;
        }
        Map<String, String> secrets = parseStringMap(integration.getCredentialReference());
        ConnectorConfig config = new ConnectorConfig(
                project.getId(),
                integration.getId(),
                integration.getProvider(),
                integration.getName(),
                new java.util.LinkedHashMap<String, Object>(settings),
                secrets
        );

        String clusterKey = resolveClusterKey(integration, settings);
        List<KubernetesConnector.PodSnapshot> snapshots = kubernetesConnector.fetchPodSnapshots(config, namespace);
        Instant now = Instant.now(clock);

        for (KubernetesConnector.PodSnapshot pod : snapshots) {
            String identityKey = project.getId() + "|" + clusterKey + "|" + pod.namespace() + "|" + pod.name();
            if (pod.healthy() || pod.failureReason() == null) {
                observedFailures.remove(identityKey);
                continue;
            }
            String resourceKey = buildResourceKey(clusterKey, pod.namespace(), pod.name());
            List<AlertRule> matchingRules = podRules.stream()
                    .filter(rule -> matchesRule(rule, project.getId(), integration.getId(), resourceKey))
                    .toList();
            if (matchingRules.isEmpty()) {
                continue;
            }
            if (!shouldEmit(identityKey, pod.failureFingerprint(), now)) {
                continue;
            }
            String message = String.format(
                    "Kubernetes pod %s in namespace %s (cluster %s) reported %s (phase=%s, restarts=%d).",
                    CredentialMasker.mask(pod.name()),
                    CredentialMasker.mask(pod.namespace()),
                    CredentialMasker.mask(clusterKey),
                    pod.failureReason(),
                    pod.phase(),
                    pod.restartCount()
            );
            String env = truncate(project.getEnvironment(), MAX_ENV_CHARS);
            String service = truncate(CredentialMasker.mask(pod.name()), MAX_SERVICE_CHARS);
            for (AlertRule rule : matchingRules) {
                alertEvaluator.queueAlert(rule, project.getId(), resourceKey, env, service, message);
            }
        }
    }

    private boolean shouldEmit(String identityKey, String fingerprint, Instant now) {
        String safeFp = fingerprint != null ? fingerprint : "unknown";
        Duration cooldown = Duration.ofMinutes(Math.max(1L, dedupCooldownMinutes));
        boolean[] emit = {false};
        observedFailures.compute(identityKey, (k, previous) -> {
            if (previous == null) {
                emit[0] = true;
                return new ObservedFailure(safeFp, now);
            }
            boolean sameFailure = safeFp.equals(previous.fingerprint());
            if (!sameFailure) {
                emit[0] = true;
                return new ObservedFailure(safeFp, now);
            }
            if (!previous.observedAt().plus(cooldown).isAfter(now)) {
                // Re-emit only after cooldown expires if still failing with the same fingerprint.
                emit[0] = true;
                return new ObservedFailure(safeFp, now);
            }
            return previous;
        });
        return emit[0];
    }

    private static boolean matchesRule(AlertRule rule, Long projectId, Long integrationId, String resourceKey) {
        if (rule.getProjectId() != null && !rule.getProjectId().equals(projectId)) {
            return false;
        }
        if (rule.getIntegrationId() != null && !rule.getIntegrationId().equals(integrationId)) {
            return false;
        }
        String scopedResource = rule.getResource();
        if (scopedResource != null && !scopedResource.isBlank() && !scopedResource.trim().equals(resourceKey)) {
            return false;
        }
        return true;
    }

    private static String resolveExplicitNamespace(Map<String, String> settings) {
        String raw = settings.get("namespace");
        if (raw == null) return null;
        String ns = raw.trim();
        if (ns.isEmpty() || "*".equals(ns) || "all".equalsIgnoreCase(ns) || ns.contains(",")) {
            return null;
        }
        return ns;
    }

    private static String resolveClusterKey(Integration integration, Map<String, String> settings) {
        for (String key : new String[]{"clusterName", "cluster"}) {
            String val = settings.get(key);
            if (val != null && !val.isBlank()) {
                return val.trim().toLowerCase(Locale.ROOT);
            }
        }
        String server = settings.get("apiServer");
        if (server != null && !server.isBlank()) {
            try {
                URI uri = URI.create(server.trim());
                if (uri.getHost() != null) {
                    return uri.getHost().toLowerCase(Locale.ROOT) + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
                }
            } catch (IllegalArgumentException ignored) {
                // Fall back to integration ID below.
            }
        }
        return "integration-" + integration.getId();
    }

    static String buildResourceKey(String clusterKey, String namespace, String podName) {
        String key = "k8s:" + clusterKey + "/" + namespace + "/" + podName;
        return key.length() <= MAX_RESOURCE_CHARS ? key : key.substring(0, MAX_RESOURCE_CHARS);
    }

    private Map<String, String> parseStringMap(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            Map<String, Object> raw = objectMapper.readValue(json, new TypeReference<>() {});
            Map<String, String> result = new java.util.LinkedHashMap<>();
            raw.forEach((k, v) -> {
                if (k != null && v != null) {
                    result.put(k, String.valueOf(v));
                }
            });
            return result;
        } catch (Exception e) {
            return Map.of();
        }
    }

    private static String truncate(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }
}

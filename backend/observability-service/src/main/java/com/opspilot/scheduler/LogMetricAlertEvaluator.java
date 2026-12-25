package com.opspilot.scheduler;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.DockerLogSource;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.enums.ProviderType;
import com.opspilot.logstore.LogStore;
import com.opspilot.logstore.PromQlBuilder;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.DockerLogSourceRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.service.PrometheusService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.math.BigInteger;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;

@Component
public class LogMetricAlertEvaluator {

    private static final Logger log = LoggerFactory.getLogger(LogMetricAlertEvaluator.class);
    private static final String REPEATED_ERROR_LOGS = "REPEATED_ERROR_LOGS";
    private static final int MAX_ENVIRONMENT_CHARS = 50;
    private static final int MAX_SERVICE_CHARS = 120;
    private static final int METADATA_BATCH_SIZE = 500;
    private static final ObjectReader METADATA_READER = new ObjectMapper()
            .readerFor(JsonNode.class)
            .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    private final AlertRuleRepository ruleRepository;
    private final DockerLogSourceRepository sourceRepository;
    private final LogSourceRepository logSourceRepository;
    private final LogRepository logRepository;
    private final PrometheusService prometheusService;
    private final LogStore logStore;
    private final AlertEvaluator alertEvaluator;
    private final Clock clock;

    @Autowired
    public LogMetricAlertEvaluator(AlertRuleRepository ruleRepository,
                                   DockerLogSourceRepository sourceRepository,
                                   LogSourceRepository logSourceRepository,
                                   LogRepository logRepository,
                                   PrometheusService prometheusService,
                                   LogStore logStore,
                                   AlertEvaluator alertEvaluator) {
        this(ruleRepository, sourceRepository, logSourceRepository, logRepository,
                prometheusService, logStore, alertEvaluator, Clock.systemDefaultZone());
    }

    LogMetricAlertEvaluator(AlertRuleRepository ruleRepository,
                            DockerLogSourceRepository sourceRepository,
                            LogSourceRepository logSourceRepository,
                            LogRepository logRepository,
                            PrometheusService prometheusService,
                            LogStore logStore,
                            AlertEvaluator alertEvaluator,
                            Clock clock) {
        this.ruleRepository = ruleRepository;
        this.sourceRepository = sourceRepository;
        this.logSourceRepository = logSourceRepository;
        this.logRepository = logRepository;
        this.prometheusService = prometheusService;
        this.logStore = logStore;
        this.alertEvaluator = alertEvaluator;
        this.clock = clock;
    }

    public static String webhookResourceKey(Long sourceId) {
        return "webhook:" + sourceId;
    }

    @Scheduled(fixedDelayString = "${opspilot.alert.evaluation-ms:60000}")
    public void evaluateRules() {
        List<AlertRule> rules = ruleRepository.findByEnabledTrue();
        if (rules.isEmpty()) return;

        boolean hasMetricOrLogRule = rules.stream().anyMatch(rule -> isMetricOrLogRule(rule.getEventType()));
        if (!hasMetricOrLogRule) return;

        boolean hasLogRule = rules.stream().anyMatch(rule -> REPEATED_ERROR_LOGS.equals(rule.getEventType()));

        List<DockerLogSource> dockerSources = sourceRepository.findAll();
        List<LogSourceEntity> webhookSources = hasLogRule
                ? logSourceRepository.findActiveWebhookSourcesWithProject()
                : Collections.emptyList();
        if (dockerSources.isEmpty() && webhookSources.isEmpty()) return;

        for (AlertRule rule : rules) {
            String eventType = rule.getEventType();
            if (!isMetricOrLogRule(eventType)) continue;

            for (DockerLogSource source : dockerSources) {
                if (rule.getProjectId() != null && !rule.getProjectId().equals(source.getProjectId())) {
                    continue;
                }
                if (rule.getResource() != null && !rule.getResource().equals(source.getId().toString())) {
                    continue;
                }
                evaluateSourceRule(rule, source);
            }

            if (REPEATED_ERROR_LOGS.equals(eventType)) {
                for (LogSourceEntity source : webhookSources) {
                    evaluateWebhookSourceRule(rule, source);
                }
            }
        }
    }

    private boolean isMetricOrLogRule(String eventType) {
        return "HIGH_CPU".equals(eventType) || 
               "HIGH_MEMORY".equals(eventType) || 
               REPEATED_ERROR_LOGS.equals(eventType);
    }

    private void evaluateSourceRule(AlertRule rule, DockerLogSource source) {
        try {
            if ("HIGH_CPU".equals(rule.getEventType()) || "HIGH_MEMORY".equals(rule.getEventType())) {
                evaluateMetric(rule, source);
            } else if (REPEATED_ERROR_LOGS.equals(rule.getEventType())) {
                evaluateLog(rule, source);
            }
        } catch (Exception e) {
            log.warn("Failed to evaluate rule {} for source {}: {}", rule.getEventType(), source.getId(), e.getMessage());
        }
    }

    private void evaluateWebhookSourceRule(AlertRule rule, LogSourceEntity source) {
        if (source == null || source.getSourceId() == null) return;
        if (!Boolean.TRUE.equals(source.getIsActive())) return;
        if (!ProviderType.WEBHOOK.name().equalsIgnoreCase(source.getIngestionMode())) return;
        Project project = source.getProject();
        if (project == null || project.getId() == null) return;
        // Generic log_sources rows are not Integration rows (integrationId stays null on their log rows).
        if (rule.getIntegrationId() != null) return;

        Long projectId = project.getId();
        if (rule.getProjectId() != null && !rule.getProjectId().equals(projectId)) {
            return;
        }

        String resource = webhookResourceKey(source.getSourceId());
        String scopedResource = rule.getResource();
        if (scopedResource != null && !scopedResource.isBlank() && !scopedResource.trim().equals(resource)) {
            return;
        }

        Integer threshold = rule.getThreshold();
        Integer timeWindow = rule.getTimeWindow();
        if (threshold == null || threshold <= 0 || timeWindow == null || timeWindow <= 0) {
            log.debug("Skipping rule {} for {}: invalid threshold {} or timeWindow {}",
                    rule.getId(), resource, threshold, timeWindow);
            return;
        }

        try {
            LocalDateTime now = LocalDateTime.now(clock);
            LocalDateTime from = now.minusMinutes(timeWindow);
            long[] scan = countWebhookSevereLogs(projectId, source.getSourceId(), from, now, threshold);
            long count = scan[0];
            boolean moreAvailable = scan[1] == 1L;
            if (count >= threshold) {
                String maskedSourceName = CredentialMasker.mask(source.getSourceName());
                String sourceLabel = maskedSourceName != null && !maskedSourceName.isBlank() ? maskedSourceName : resource;
                String countLabel = moreAvailable ? count + "+" : String.valueOf(count);
                String evidenceMessage = String.format(
                        "Repeated error logs detected for source '%s' (%s): %s severe logs (ERROR/FATAL/CRITICAL) observed in the last %d min (threshold: %d).",
                        sourceLabel,
                        resource,
                        countLabel,
                        timeWindow,
                        threshold
                );
                alertEvaluator.queueAlert(
                        rule,
                        projectId,
                        resource,
                        truncate(project.getEnvironment(), MAX_ENVIRONMENT_CHARS),
                        truncate(maskedSourceName, MAX_SERVICE_CHARS),
                        evidenceMessage
                );
            }
        } catch (Exception e) {
            log.warn("Failed to evaluate rule {} for webhook source {}: {}",
                    rule.getEventType(), source.getSourceId(), e.getClass().getSimpleName());
        }
    }

    private long[] countWebhookSevereLogs(Long projectId, Long sourceId, LocalDateTime from, LocalDateTime to, int threshold) {
        String sourceIdText = String.valueOf(sourceId);
        BigInteger sourceIdNumber = BigInteger.valueOf(sourceId);
        long afterId = 0L;
        long matched = 0L;
        while (true) {
            List<Object[]> batch = logRepository.findSevereMetadataBatchAfter(
                    projectId,
                    ProviderType.WEBHOOK.name(),
                    from,
                    to,
                    afterId,
                    PageRequest.of(0, METADATA_BATCH_SIZE)
            );
            if (batch == null || batch.isEmpty()) {
                return new long[]{matched, 0L};
            }
            for (Object[] row : batch) {
                if (row == null || row.length < 2) continue;
                if (row[0] instanceof Number idNum) {
                    afterId = idNum.longValue();
                }
                if (row[1] instanceof String metadataJson && metadataMatchesSourceId(metadataJson, sourceIdText, sourceIdNumber)) {
                    matched++;
                }
            }
            if (batch.size() < METADATA_BATCH_SIZE) {
                return new long[]{matched, 0L};
            }
            if (matched >= threshold) {
                // Avoid unbounded scans during large storms while reporting accurately that more rows exist.
                return new long[]{matched, 1L};
            }
        }
    }

    static boolean metadataMatchesSourceId(String metadataJson, String sourceIdText, BigInteger sourceIdNumber) {
        if (metadataJson == null || metadataJson.isBlank()) return false;
        try {
            JsonNode root = METADATA_READER.readTree(metadataJson);
            if (root == null || !root.isObject()) return false;
            JsonNode value = root.get("logSourceId");
            if (value == null || value.isNull()) return false;
            if (value.isTextual()) {
                return sourceIdText.equals(value.asText());
            }
            if (value.isIntegralNumber()) {
                return sourceIdNumber.equals(value.bigIntegerValue());
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private static String truncate(String value, int maxChars) {
        if (value == null) return null;
        return value.length() <= maxChars ? value : value.substring(0, maxChars);
    }

    private void evaluateMetric(AlertRule rule, DockerLogSource source) {
        if (!prometheusService.isAvailable()) return;
        
        PromQlBuilder.Filter filter = new PromQlBuilder.Filter(
                Collections.singletonList(source.getProjectId()),
                Collections.singletonList(source.getId())
        );

        String query = "HIGH_CPU".equals(rule.getEventType()) 
            ? PromQlBuilder.buildCpuQuery(filter, rule.getTimeWindow())
            : PromQlBuilder.buildMemoryQuery(filter);

        List<PrometheusService.PrometheusResult> results = prometheusService.queryVector(query);
        for (PrometheusService.PrometheusResult result : results) {
            if (result.value() >= rule.getThreshold()) {
                alertEvaluator.queueAlert(rule, source.getProjectId(), source.getId().toString(),
                        source.getEnvironment(), source.getName());
            }
        }
    }

    private void evaluateLog(AlertRule rule, DockerLogSource source) {
        if (!logStore.isEnabled()) return;
        
        String query = String.format("count_over_time({project=\"%s\", source=\"%s\"} |~ \"(?i)\\\\b(error|fatal|panic|critical)\\\\b\" [%dm])",
                source.getProjectId(), source.getId(), rule.getTimeWindow());
                
        // Loki query range backward to get the scalar vector at "now"
        Instant now = Instant.now();
        List<LogStore.LogStream> streams = logStore.query(query, now.minusSeconds(10), now, 1);
        
        for (LogStore.LogStream stream : streams) {
            if (!stream.lines().isEmpty()) {
                try {
                    double count = Double.parseDouble(stream.lines().get(0).line());
                    if (count >= rule.getThreshold()) {
                        alertEvaluator.queueAlert(rule, source.getProjectId(), source.getId().toString(),
                                source.getEnvironment(), source.getName());
                    }
                } catch (NumberFormatException ignored) {}
            }
        }
    }
}

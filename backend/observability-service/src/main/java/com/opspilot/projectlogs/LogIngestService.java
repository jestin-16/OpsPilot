package com.opspilot.projectlogs;

import com.opspilot.connector.LogEntry;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.Project;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.service.AiAssistantService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Single write path for every source: connectors, pushed app logs and webhooks. */
@Service
public class LogIngestService {

    private static final int MAX_AI_ENRICH_PER_BATCH = 5;

    private final LogRepository logRepository;
    private final ProjectRepository projectRepository;
    private final LogHub hub;
    private final AiAssistantService aiAssistantService;

    public LogIngestService(LogRepository logRepository, ProjectRepository projectRepository, LogHub hub) {
        this(logRepository, projectRepository, hub, null);
    }

    @Autowired
    public LogIngestService(LogRepository logRepository, ProjectRepository projectRepository, LogHub hub,
                            @Autowired(required = false) AiAssistantService aiAssistantService) {
        this.logRepository = logRepository;
        this.projectRepository = projectRepository;
        this.hub = hub;
        this.aiAssistantService = aiAssistantService;
    }

    /**
     * Stamps ownership, masks secrets in the message, enriches error logs with AI neural anomalies,
     * stores, then publishes to live subscribers.
     * The entries' ids become the stored row ids, which the SSE stream uses as event ids.
     */
    @Transactional
    public List<LogEntry> ingest(Long projectId, Long integrationId, String sourceName, List<LogEntry> entries) {
        if (entries == null || entries.isEmpty()) {
            return List.of();
        }
        Project ref = projectRepository.getReferenceById(projectId);
        List<LogEntity> rows = new ArrayList<>(entries.size());
        List<LogEntry> severeBatch = new ArrayList<>(MAX_AI_ENRICH_PER_BATCH);

        for (LogEntry entry : entries) {
            entry.owned(projectId, integrationId);
            entry.setMessage(CredentialMasker.mask(entry.getMessage()));

            if (severeBatch.size() < MAX_AI_ENRICH_PER_BATCH && isSevere(entry.getLevel())) {
                severeBatch.add(entry);
            }
        }
        // LogMapper snapshots metadata as JSON, so enrich before serializing the stored rows.
        enrichSevereBatch(severeBatch);
        for (LogEntry entry : entries) {
            rows.add(LogMapper.toEntity(entry, ref, sourceName));
        }
        List<LogEntity> saved = logRepository.saveAll(rows);
        for (int i = 0; i < saved.size(); i++) {
            entries.get(i).setId(String.valueOf(saved.get(i).getLogId()));
        }
        entries.forEach(hub::publish);
        return entries;
    }

    private boolean isSevere(String level) {
        if (level == null) return false;
        String l = level.trim().toUpperCase();
        return "ERROR".equals(l) || "FATAL".equals(l) || "CRITICAL".equals(l);
    }

    private void enrichSevereBatch(List<LogEntry> severeEntries) {
        if (aiAssistantService == null || severeEntries.isEmpty()) {
            return;
        }
        if (severeEntries.size() == 1) {
            enrichWithAiIfError(severeEntries.get(0));
            return;
        }
        try {
            List<String> messages = severeEntries.stream()
                    .map(entry -> entry.getMessage() != null ? entry.getMessage() : "")
                    .toList();
            Map<String, Object> batchResponse = aiAssistantService.classifyBatch(messages);
            Object rawResults = batchResponse != null ? batchResponse.get("results") : null;
            if (rawResults instanceof List<?> results && results.size() == severeEntries.size()) {
                for (int i = 0; i < severeEntries.size(); i++) {
                    Object item = results.get(i);
                    if (item instanceof Map<?, ?> classification) {
                        applyClassification(severeEntries.get(i), classification);
                    }
                }
                return;
            }
        } catch (Exception ignored) {
            // Fall through cleanly so ingestion throughput is never impacted
        }
        for (LogEntry entry : severeEntries) {
            enrichWithAiIfError(entry);
        }
    }

    private void enrichWithAiIfError(LogEntry entry) {
        if (aiAssistantService == null || entry == null || entry.getMessage() == null) {
            return;
        }
        try {
            Map<String, Object> classification = aiAssistantService.classify(entry.getMessage());
            applyClassification(entry, classification);
        } catch (Exception ignored) {
            // Neural enrichment must never impede real-time ingestion throughput
        }
    }

    private static void applyClassification(LogEntry entry, Map<?, ?> classification) {
        if (classification == null || !classification.containsKey("category")) {
            return;
        }
        Object rawCategory = classification.get("category");
        String category = rawCategory != null ? rawCategory.toString() : "";
        if (!category.isBlank() && !"NORMAL_TELEMETRY".equalsIgnoreCase(category)
                && !"UNCLASSIFIED".equalsIgnoreCase(category)) {
            entry.getMetadata().put("ai_category", category);
            if (classification.containsKey("confidence")) {
                entry.getMetadata().put("ai_confidence", String.valueOf(classification.get("confidence")));
            }
            if (classification.containsKey("severity")) {
                entry.getMetadata().put("ai_severity", String.valueOf(classification.get("severity")));
            }
        }
    }
}

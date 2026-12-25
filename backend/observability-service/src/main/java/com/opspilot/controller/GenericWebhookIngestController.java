package com.opspilot.controller;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.opspilot.connector.LogEntry;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.enums.ProviderType;
import com.opspilot.projectlogs.LogIngestService;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.service.FieldMappingService;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.ForkJoinPool;

@RestController
@RequestMapping({"/api/v1/ingest", "/api/ingest"})
public class GenericWebhookIngestController {

    private static final Logger log = LoggerFactory.getLogger(GenericWebhookIngestController.class);
    private static final ZoneId ZONE = ZoneId.systemDefault();

    @Autowired
    private LogSourceRepository logSourceRepository;

    @Autowired
    private LogRepository logRepository;

    @Autowired
    private FieldMappingService fieldMappingService;

    @Autowired
    private LogIngestService logIngestService;

    private final ObjectMapper objectMapper = new ObjectMapper();
    /** Refuses trailing content so NDJSON starting with "{" is not mistaken for a single JSON document. */
    private final ObjectReader singleDocument = objectMapper.readerFor(JsonNode.class)
            .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private Executor ingestExecutor = ForkJoinPool.commonPool();

    void setIngestExecutor(Executor ingestExecutor) {
        this.ingestExecutor = ingestExecutor != null ? ingestExecutor : ForkJoinPool.commonPool();
    }

    @PostMapping("/webhook/{sourceId}")
    public ResponseEntity<String> handleWebhook(
            @PathVariable String sourceId,
            @RequestBody String rawPayload,
            HttpServletRequest request
    ) {
        Optional<LogSourceEntity> sourceOpt = logSourceRepository.findByPublicId(sourceId);

        // Fallback to Long ID for legacy webhooks
        if (sourceOpt.isEmpty()) {
            try {
                sourceOpt = logSourceRepository.findById(Long.parseLong(sourceId));
            } catch (NumberFormatException e) {
                // Not a number, ignore
            }
        }

        if (sourceOpt.isEmpty() || !Boolean.TRUE.equals(sourceOpt.get().getIsActive())) {
            return ResponseEntity.notFound().build();
        }

        LogSourceEntity source = sourceOpt.get();
        if (!"WEBHOOK".equalsIgnoreCase(source.getIngestionMode())) {
            return ResponseEntity.badRequest().body("Source is not configured for WEBHOOK mode");
        }

        // Validate Authentication
        if (!validateAuth(source, request)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Unauthorized");
        }

        // Process async to return 200 OK immediately
        CompletableFuture.runAsync(() -> processPayload(rawPayload, source), ingestExecutor);

        return ResponseEntity.ok("Accepted");
    }

    private void processPayload(String rawPayload, LogSourceEntity source) {
        try {
            List<LogEntity> mappedLogs = parseMappedLogs(rawPayload, source);
            if (mappedLogs.isEmpty()) {
                return;
            }
            Long projectId = source.getProject() != null ? source.getProject().getId() : null;
            if (projectId != null) {
                List<LogEntry> entries = new ArrayList<>(mappedLogs.size());
                for (LogEntity mapped : mappedLogs) {
                    entries.add(toLogEntry(mapped, source));
                }
                // A log_sources row is not an Integration row, so integrationId stays null.
                logIngestService.ingest(projectId, null, source.getSourceName(), entries);
            } else {
                for (LogEntity mapped : mappedLogs) {
                    mapped.setDeployment(null);
                    mapped.setProject(null);
                    mapped.setSourceType(ProviderType.WEBHOOK.name());
                    mapped.setMessage(CredentialMasker.mask(mapped.getMessage()));
                    logRepository.save(mapped);
                }
            }
        } catch (Exception e) {
            log.warn("Failed to process webhook payload for source {} ({})",
                    source.getSourceId(), e.getClass().getSimpleName());
        }
    }

    private List<LogEntity> parseMappedLogs(String rawPayload, LogSourceEntity source) {
        if (rawPayload == null || rawPayload.isBlank()) {
            return List.of();
        }
        String trimmed = rawPayload.strip();
        List<LogEntity> mapped = new ArrayList<>();
        if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
            try {
                JsonNode root = singleDocument.readTree(trimmed);
                if (root.isArray()) {
                    for (JsonNode node : root) {
                        if (node != null && node.isObject()) {
                            fieldMappingService.mapPayload(node.toString(), source.getFieldMapping(), source.getSourceName())
                                    .ifPresent(mapped::add);
                        }
                    }
                    return mapped;
                }
                if (root.isObject()) {
                    fieldMappingService.mapPayload(root.toString(), source.getFieldMapping(), source.getSourceName())
                            .ifPresent(mapped::add);
                    return mapped;
                }
            } catch (Exception ignored) {
                // Fall through to NDJSON line parsing (e.g. multiple JSON objects starting with "{").
            }
        }
        for (String line : rawPayload.split("\\R")) {
            String candidate = line.strip();
            if (candidate.isEmpty()) {
                continue;
            }
            try {
                // Validate strictly with Jackson because JsonPath uses permissive parsing by default.
                JsonNode lineNode = singleDocument.readTree(candidate);
                if (!lineNode.isObject()) {
                    continue;
                }
                fieldMappingService.mapPayload(lineNode.toString(), source.getFieldMapping(), source.getSourceName())
                        .ifPresent(mapped::add);
            } catch (Exception e) {
                log.warn("Skipping malformed webhook NDJSON line for source {} ({})",
                        source.getSourceId(), e.getClass().getSimpleName());
            }
        }
        return mapped;
    }

    private static LogEntry toLogEntry(LogEntity mapped, LogSourceEntity source) {
        Instant timestamp = mapped.getTimestamp() != null
                ? mapped.getTimestamp().atZone(ZONE).toInstant()
                : Instant.now();
        Map<String, String> metadata = new HashMap<>();
        if (mapped.getSourceService() != null && !mapped.getSourceService().isBlank()) {
            metadata.put("service", mapped.getSourceService());
        }
        if (source.getSourceId() != null) {
            metadata.put("logSourceId", String.valueOf(source.getSourceId()));
        }
        if (source.getPublicId() != null && !source.getPublicId().isBlank()) {
            metadata.put("logSourcePublicId", source.getPublicId());
        }
        metadata.put("providerSource", "generic-ingest");
        return LogEntry.of(ProviderType.WEBHOOK, mapped.getLogLevel(), mapped.getMessage(), timestamp, metadata);
    }

    private boolean validateAuth(LogSourceEntity source, HttpServletRequest request) {
        String authMethod = source.getAuthMethod();
        if ("NONE".equalsIgnoreCase(authMethod)) {
            return true;
        }

        try {
            String configJson = source.getAuthConfig();
            if (configJson == null || configJson.isBlank()) {
                return false;
            }
            @SuppressWarnings("unchecked")
            Map<String, String> authConfig = objectMapper.readValue(configJson, Map.class);

            if ("HEADER_SECRET".equalsIgnoreCase(authMethod)) {
                String headerName = authConfig.get("headerName");
                String expectedValue = authConfig.get("secretValue");
                if (headerName == null || headerName.isBlank() || expectedValue == null) {
                    return false;
                }
                return constantTimeEquals(expectedValue, request.getHeader(headerName));
            } else if ("BEARER_TOKEN".equalsIgnoreCase(authMethod)) {
                String expectedToken = authConfig.get("token");
                String authHeader = request.getHeader("Authorization");
                if (expectedToken != null && authHeader != null && authHeader.startsWith("Bearer ")) {
                    return constantTimeEquals(expectedToken, authHeader.substring(7));
                }
                return false;
            } else if ("BASIC_AUTH".equalsIgnoreCase(authMethod)) {
                String expectedUser = authConfig.get("username");
                String expectedPass = authConfig.get("password");
                String authHeader = request.getHeader("Authorization");
                if (expectedUser != null && expectedPass != null && authHeader != null && authHeader.startsWith("Basic ")) {
                    String expectedBase64 = Base64.getEncoder()
                            .encodeToString((expectedUser + ":" + expectedPass).getBytes(StandardCharsets.UTF_8));
                    return constantTimeEquals(expectedBase64, authHeader.substring(6));
                }
                return false;
            }
        } catch (Exception e) {
            log.debug("Webhook authentication failed for source {} ({})",
                    source.getSourceId(), e.getClass().getSimpleName());
        }
        return false;
    }

    private static boolean constantTimeEquals(String expected, String actual) {
        if (expected == null || actual == null) {
            return false;
        }
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                actual.getBytes(StandardCharsets.UTF_8));
    }
}

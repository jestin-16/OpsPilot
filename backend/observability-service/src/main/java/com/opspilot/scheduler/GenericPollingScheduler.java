package com.opspilot.scheduler;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.service.FieldMappingService;
import com.opspilot.util.PublicUrls;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Component
@EnableScheduling
public class GenericPollingScheduler {

    private static final Logger logger = LoggerFactory.getLogger(GenericPollingScheduler.class);
    private static final int CONNECT_TIMEOUT_MS = 5_000;
    private static final int READ_TIMEOUT_MS = 10_000;

    @Autowired
    private LogSourceRepository logSourceRepository;

    @Autowired
    private LogRepository logRepository;

    @Autowired
    private FieldMappingService fieldMappingService;

    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public GenericPollingScheduler() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(CONNECT_TIMEOUT_MS);
        factory.setReadTimeout(READ_TIMEOUT_MS);
        this.restTemplate = new RestTemplate(factory);
    }

    @Scheduled(fixedDelay = 10000) // Check every 10 seconds
    public void pollLogSources() {
        List<LogSourceEntity> pollSources = logSourceRepository.findByIngestionModeAndIsActiveTrue("POLL");
        LocalDateTime now = LocalDateTime.now();

        for (LogSourceEntity source : pollSources) {
            if (source.getProject() == null || source.getPollEndpointUrl() == null || source.getPollEndpointUrl().isBlank()) {
                continue;
            }
            LocalDateTime lastPolled = source.getLastPolledAt();
            int interval = Math.max(10, source.getPollIntervalSeconds() != null ? source.getPollIntervalSeconds() : 60);

            if (lastPolled == null || ChronoUnit.SECONDS.between(lastPolled, now) >= interval) {
                try {
                    executePoll(source);
                    source.setLastPolledAt(LocalDateTime.now());
                    logSourceRepository.save(source);
                } catch (Exception e) {
                    logger.warn("Failed to poll source {} ({})", source.getSourceId(), e.getClass().getSimpleName());
                }
            }
        }
    }

    void executePoll(LogSourceEntity source) throws Exception {
        URI target = PublicUrls.requirePublic(source.getPollEndpointUrl());
        HttpHeaders headers = new HttpHeaders();

        // Setup Authentication
        String authMethod = source.getAuthMethod();
        if (!"NONE".equalsIgnoreCase(authMethod) && source.getAuthConfig() != null) {
            @SuppressWarnings("unchecked")
            Map<String, String> authConfig = objectMapper.readValue(source.getAuthConfig(), Map.class);
            if ("HEADER_SECRET".equalsIgnoreCase(authMethod)) {
                String headerName = authConfig.get("headerName");
                String secretValue = authConfig.get("secretValue");
                if (headerName != null && !headerName.isBlank() && secretValue != null) {
                    headers.set(headerName, secretValue);
                }
            } else if ("BEARER_TOKEN".equalsIgnoreCase(authMethod)) {
                String token = authConfig.get("token");
                if (token != null && !token.isBlank()) {
                    headers.setBearerAuth(token);
                }
            } else if ("BASIC_AUTH".equalsIgnoreCase(authMethod)) {
                String credentials = authConfig.get("username") + ":" + authConfig.get("password");
                String base64Credentials = Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));
                headers.set("Authorization", "Basic " + base64Credentials);
            }
        }

        HttpEntity<String> entity = new HttpEntity<>(headers);
        ResponseEntity<String> response = restTemplate.exchange(target, HttpMethod.GET, entity, String.class);

        if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
            String rawPayload = response.getBody().trim();

            if (rawPayload.startsWith("[")) {
                try {
                    @SuppressWarnings("unchecked")
                    List<Map<String, Object>> arrayPayload = objectMapper.readValue(rawPayload, List.class);
                    for (Map<String, Object> item : arrayPayload) {
                        String itemJson = objectMapper.writeValueAsString(item);
                        Optional<LogEntity> mapped = fieldMappingService.mapPayload(itemJson, source.getFieldMapping(), source.getSourceName());
                        mapped.ifPresent(entry -> savePolledEntry(entry, source));
                    }
                } catch (Exception e) {
                    logger.warn("Failed to parse JSON array payload for source {} ({})", source.getSourceId(), e.getClass().getSimpleName());
                }
            } else {
                Optional<LogEntity> mapped = fieldMappingService.mapPayload(rawPayload, source.getFieldMapping(), source.getSourceName());
                mapped.ifPresent(entry -> savePolledEntry(entry, source));
            }
        }
    }

    private void savePolledEntry(LogEntity entry, LogSourceEntity source) {
        entry.setProject(source.getProject());
        entry.setSourceType("POLL");
        entry.setMessage(CredentialMasker.mask(entry.getMessage()));
        logRepository.save(entry);
    }
}

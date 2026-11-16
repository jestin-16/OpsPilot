package com.opspilot.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.IntegrationRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Component
public class WebhookNotificationChannel implements NotificationChannel {

    private static final Logger log = LoggerFactory.getLogger(WebhookNotificationChannel.class);
    private final RestTemplate restTemplate;
    private final IntegrationRepository integrationRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public WebhookNotificationChannel(@Autowired(required = false) IntegrationRepository integrationRepository) {
        this.restTemplate = new RestTemplate();
        this.integrationRepository = integrationRepository;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.WEBHOOK;
    }

    @Override
    public boolean deliver(String message, NotificationPolicy policy, Object context) {
        String targetUrl = resolveWebhookUrl(policy);
        if (targetUrl == null || targetUrl.isBlank()) {
            log.info("No webhook URL configured for policy {}, skipping external dispatch", policy.getId());
            return true;
        }

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);

            Map<String, Object> payload = new HashMap<>();
            payload.put("eventType", policy.getEventType() != null ? policy.getEventType() : "ALERT");
            payload.put("severity", policy.getMinimumSeverity() != null ? policy.getMinimumSeverity() : "INFO");
            payload.put("message", message);
            payload.put("policyId", policy.getId());
            payload.put("projectId", policy.getProjectId());
            payload.put("timestamp", Instant.now().toString());

            HttpEntity<String> entity = new HttpEntity<>(objectMapper.writeValueAsString(payload), headers);
            ResponseEntity<String> response = restTemplate.postForEntity(targetUrl, entity, String.class);
            return response.getStatusCode().is2xxSuccessful();
        } catch (Exception e) {
            log.warn("Failed to deliver webhook notification to {}: {}", targetUrl, e.getMessage());
            return false;
        }
    }

    private String resolveWebhookUrl(NotificationPolicy policy) {
        if (integrationRepository == null || policy.getProjectId() == null) {
            return null;
        }
        List<Integration> integrations = integrationRepository.findByProjectId(policy.getProjectId());
        for (Integration i : integrations) {
            try {
                Map<String, Object> cfg = ConnectorConfig.parseObject(i.getConfiguration());
                if (cfg.containsKey("webhookUrl")) {
                    return String.valueOf(cfg.get("webhookUrl"));
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }
}

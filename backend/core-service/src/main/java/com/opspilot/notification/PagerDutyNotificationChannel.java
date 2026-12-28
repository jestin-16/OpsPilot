package com.opspilot.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.enums.ProviderType;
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

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Dispatches notifications to PagerDuty Events API v2 for incident management.
 * Supplies a deterministic dedup_key per delivery record when available so retries
 * after timeouts do not open duplicate PagerDuty incidents.
 */
@Component
public class PagerDutyNotificationChannel implements DeliveryAwareNotificationChannel {

    private static final Logger log = LoggerFactory.getLogger(PagerDutyNotificationChannel.class);
    private static final String PAGERDUTY_EVENTS_URL = "https://events.pagerduty.com/v2/enqueue";

    private final RestTemplate restTemplate;
    private final IntegrationRepository integrationRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public PagerDutyNotificationChannel(@Autowired(required = false) IntegrationRepository integrationRepository) {
        this.restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate();
        this.integrationRepository = integrationRepository;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.PAGERDUTY;
    }

    @Override
    public boolean deliver(String message, NotificationPolicy policy, Object context) {
        NotificationDelivery delivery = new NotificationDelivery();
        delivery.setMessage(message);
        return deliverAttempt(delivery, policy, context).delivered();
    }

    @Override
    public ChannelDeliveryResult deliverAttempt(
            NotificationDelivery delivery,
            NotificationPolicy policy,
            Object context) {
        String routingKey = resolveRoutingKey(policy);
        if (routingKey == null || routingKey.isBlank()) {
            log.info("No PagerDuty routing key configured for project {}, skipping dispatch", policy.getProjectId());
            return ChannelDeliveryResult.ok();
        }

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);

            String message = delivery != null ? delivery.getMessage() : null;
            Map<String, Object> payloadMap = new HashMap<>();
            payloadMap.put("summary", message != null ? message : "OpsPilot Alert Triggered");
            payloadMap.put("source", "OpsPilot Incident Monitor");
            payloadMap.put("severity", "critical");

            Map<String, Object> body = new HashMap<>();
            body.put("routing_key", routingKey);
            body.put("event_action", "trigger");
            String dedupKey = ChannelDeliveryHelper.idempotencyKey(delivery, policy);
            if (dedupKey != null) {
                body.put("dedup_key", dedupKey);
            }
            body.put("payload", payloadMap);

            HttpEntity<String> entity = new HttpEntity<>(objectMapper.writeValueAsString(body), headers);
            ResponseEntity<String> response = restTemplate.postForEntity(PAGERDUTY_EVENTS_URL, entity, String.class);
            return ChannelDeliveryHelper.classifyHttpStatus("PAGERDUTY", response.getStatusCode());
        } catch (Exception e) {
            ChannelDeliveryResult result = ChannelDeliveryHelper.classifyException("PAGERDUTY", e);
            log.warn("Failed to dispatch PagerDuty alert for policy {}: {}", policy.getId(), result.errorMessage());
            return result;
        }
    }

    private String resolveRoutingKey(NotificationPolicy policy) {
        if (integrationRepository == null || policy.getProjectId() == null) {
            return null;
        }
        List<Integration> integrations = integrationRepository.findByProjectId(policy.getProjectId());
        for (Integration i : integrations) {
            if (i.getProvider() == ProviderType.PAGERDUTY) {
                try {
                    Map<String, Object> secrets = ConnectorConfig.parseObject(i.getCredentialReference());
                    if (secrets.containsKey("routingKey")) return String.valueOf(secrets.get("routingKey"));
                    if (secrets.containsKey("integrationKey")) return String.valueOf(secrets.get("integrationKey"));

                    Map<String, Object> cfg = ConnectorConfig.parseObject(i.getConfiguration());
                    if (cfg.containsKey("routingKey")) return String.valueOf(cfg.get("routingKey"));
                    if (cfg.containsKey("integrationKey")) return String.valueOf(cfg.get("integrationKey"));
                } catch (Exception ignored) {
                }
            }
        }
        return null;
    }
}

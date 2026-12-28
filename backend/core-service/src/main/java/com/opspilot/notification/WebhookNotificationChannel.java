package com.opspilot.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationDelivery;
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
public class WebhookNotificationChannel implements DeliveryAwareNotificationChannel {

    private static final Logger log = LoggerFactory.getLogger(WebhookNotificationChannel.class);
    private final RestTemplate restTemplate;
    private final IntegrationRepository integrationRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public WebhookNotificationChannel(@Autowired(required = false) IntegrationRepository integrationRepository) {
        this.restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate();
        this.integrationRepository = integrationRepository;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.WEBHOOK;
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
        WebhookTarget target = resolveWebhookTarget(policy);
        if (target == null || target.url() == null || target.url().isBlank()) {
            log.info("No webhook URL configured for policy {}, skipping external dispatch", policy.getId());
            return ChannelDeliveryResult.ok();
        }

        try {
            Map<String, Object> payload = new HashMap<>();
            payload.put("eventType", policy.getEventType() != null ? policy.getEventType() : "ALERT");
            payload.put("severity", policy.getMinimumSeverity() != null ? policy.getMinimumSeverity() : "INFO");
            payload.put("message", delivery != null ? delivery.getMessage() : null);
            payload.put("policyId", policy.getId());
            payload.put("projectId", policy.getProjectId());
            payload.put("timestamp", Instant.now().toString());

            String json = objectMapper.writeValueAsString(payload);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            String idempotencyKey = ChannelDeliveryHelper.idempotencyKey(delivery, policy);
            if (idempotencyKey != null) {
                headers.set("Idempotency-Key", idempotencyKey);
                headers.set("X-OpsPilot-Delivery-Id", idempotencyKey);
            }
            if (target.signingSecret() != null && !target.signingSecret().isBlank()) {
                headers.set("X-OpsPilot-Signature", com.opspilot.util.WebhookSignature.sign(
                        target.signingSecret(), json.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            }

            HttpEntity<String> entity = new HttpEntity<>(json, headers);
            ResponseEntity<String> response = restTemplate.postForEntity(target.url(), entity, String.class);
            return ChannelDeliveryHelper.classifyHttpStatus("WEBHOOK", response.getStatusCode());
        } catch (Exception e) {
            ChannelDeliveryResult result = ChannelDeliveryHelper.classifyException("WEBHOOK", e);
            // Do not log webhook URLs or raw exception messages (they may embed secret path tokens).
            log.warn("Failed to deliver webhook notification for policy {}: {}", policy.getId(), result.errorMessage());
            return result;
        }
    }

    private record WebhookTarget(String url, String signingSecret) {}

    private WebhookTarget resolveWebhookTarget(NotificationPolicy policy) {
        if (integrationRepository == null || policy.getProjectId() == null) {
            return null;
        }
        List<Integration> integrations = integrationRepository.findByProjectId(policy.getProjectId());
        for (Integration i : integrations) {
            if (i.getProvider() != null && i.getProvider() != com.opspilot.enums.ProviderType.WEBHOOK) {
                continue;
            }
            try {
                Map<String, Object> secrets = ConnectorConfig.parseObject(i.getCredentialReference());
                Map<String, Object> cfg = ConnectorConfig.parseObject(i.getConfiguration());
                String url = secrets.containsKey("webhookUrl")
                        ? String.valueOf(secrets.get("webhookUrl"))
                        : cfg.containsKey("webhookUrl") ? String.valueOf(cfg.get("webhookUrl")) : null;
                if (url != null && !url.isBlank()) {
                    String secret = secrets.containsKey("signingSecret") ? String.valueOf(secrets.get("signingSecret")) : null;
                    return new WebhookTarget(url, secret);
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }
}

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

@Component
public class SlackNotificationChannel implements DeliveryAwareNotificationChannel {

    private static final Logger log = LoggerFactory.getLogger(SlackNotificationChannel.class);
    private final RestTemplate restTemplate;
    private final IntegrationRepository integrationRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public SlackNotificationChannel(@Autowired(required = false) IntegrationRepository integrationRepository) {
        this.restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate();
        this.integrationRepository = integrationRepository;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.SLACK;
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
        String webhookUrl = resolveSlackWebhook(policy);
        if (webhookUrl == null || webhookUrl.isBlank()) {
            log.info("No Slack webhook integration configured for project {}, skipping dispatch", policy.getProjectId());
            return ChannelDeliveryResult.ok();
        }

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);

            Map<String, Object> payload = new HashMap<>();
            payload.put("text", "🚨 *[OpsPilot Alert]* " + (delivery != null ? delivery.getMessage() : ""));

            HttpEntity<String> entity = new HttpEntity<>(objectMapper.writeValueAsString(payload), headers);
            ResponseEntity<String> response = restTemplate.postForEntity(webhookUrl, entity, String.class);
            return ChannelDeliveryHelper.classifyHttpStatus("SLACK", response.getStatusCode());
        } catch (Exception e) {
            ChannelDeliveryResult result = ChannelDeliveryHelper.classifyException("SLACK", e);
            log.warn("Failed to deliver Slack alert for policy {}: {}", policy.getId(), result.errorMessage());
            return result;
        }
    }

    private String resolveSlackWebhook(NotificationPolicy policy) {
        if (integrationRepository == null || policy.getProjectId() == null) {
            return null;
        }
        List<Integration> integrations = integrationRepository.findByProjectId(policy.getProjectId());
        for (Integration i : integrations) {
            if (i.getProvider() == ProviderType.SLACK) {
                try {
                    Map<String, Object> secrets = ConnectorConfig.parseObject(i.getCredentialReference());
                    if (secrets.containsKey("webhookUrl")) {
                        return String.valueOf(secrets.get("webhookUrl"));
                    }
                    Map<String, Object> cfg = ConnectorConfig.parseObject(i.getConfiguration());
                    if (cfg.containsKey("webhookUrl")) {
                        return String.valueOf(cfg.get("webhookUrl"));
                    }
                } catch (Exception ignored) {
                }
            }
        }
        return null;
    }
}

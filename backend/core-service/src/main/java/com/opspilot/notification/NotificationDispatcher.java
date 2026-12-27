package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.messaging.EventEnvelope;
import com.opspilot.messaging.EventSubscriber;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

@Service
public class NotificationDispatcher implements EventSubscriber {
    private static final Logger log = LoggerFactory.getLogger(NotificationDispatcher.class);
    
    private final NotificationPolicyRepository policyRepository;
    private final NotificationDeliveryRepository deliveryRepository;
    private final Map<ChannelType, NotificationChannel> channels;

    public NotificationDispatcher(
            NotificationPolicyRepository policyRepository, 
            NotificationDeliveryRepository deliveryRepository, 
            List<NotificationChannel> channelList) {
        this.policyRepository = policyRepository;
        this.deliveryRepository = deliveryRepository;
        this.channels = channelList.stream().collect(Collectors.toMap(NotificationChannel::getChannelType, c -> c));
    }

    @Override
    @EventListener
    public void onEvent(EventEnvelope event) {
        if (event == null || event.getEventType() == null) return;
        if ("ALERT_TRIGGERED".equals(event.getEventType().name()) && event.getPayload() instanceof Alert) {
            processAlert((Alert) event.getPayload(), false);
        } else if (event.getPayload() instanceof Incident incident) {
            processIncident(incident);
        }
    }

    private void processIncident(Incident incident) {
        if (incident == null || incident.getProject() == null) return;
        List<NotificationPolicy> policies = policyRepository.findByEnabledTrue();
        for (NotificationPolicy policy : policies) {
            if ((policy.getProjectId() == null || policy.getProjectId().equals(incident.getProject().getId()))
                    && meetsMinimumSeverity(policy.getMinimumSeverity(), incident.getSeverity())) {
                dispatchToChannels(policy, "incident-" + incident.getId(),
                        "🚨 Incident #" + incident.getId() + " [" + incident.getSeverity() + "]: " + incident.getTitle(), incident, false);
            }
        }
    }

    // Queued telemetry is for the local inbox. Do not send external messages
    // from a retriable database transaction.
    public void processInboxAlert(Alert alert) {
        processAlert(alert, true);
    }

    private void processAlert(Alert alert, boolean inboxOnly) {
        List<NotificationPolicy> policies = policyRepository.findByEnabledTrue();
        for (NotificationPolicy policy : policies) {
            if (matches(policy, alert)) {
                dispatchToChannels(policy, "alert-" + alert.getId(), alert.getMessage(), alert, inboxOnly);
            }
        }
    }

    private boolean matches(NotificationPolicy policy, Alert alert) {
        if (policy.getProjectId() != null && !policy.getProjectId().equals(alert.getProjectId())) return false;
        if (policy.getEventType() != null && !policy.getEventType().equals(alert.getEventType())) return false;
        return meetsMinimumSeverity(policy.getMinimumSeverity(), alert.getSeverity());
    }

    static boolean meetsMinimumSeverity(String minimumSeverity, String actualSeverity) {
        if (minimumSeverity == null || minimumSeverity.isBlank()) return true;
        if (actualSeverity == null || actualSeverity.isBlank()) return true;
        int minRank = severityRank(minimumSeverity);
        int actualRank = severityRank(actualSeverity);
        // Unknown labels fail open for backward compatibility rather than dropping alerts silently.
        if (minRank == 0 || actualRank == 0) {
            log.debug("Unrecognized severity level in policy check (min='{}', actual='{}')", minimumSeverity, actualSeverity);
            return true;
        }
        return actualRank >= minRank;
    }

    static int severityRank(String severity) {
        if (severity == null || severity.isBlank()) return 0;
        return switch (severity.trim().toUpperCase(Locale.ROOT)) {
            case "TRACE", "DEBUG", "INFO" -> 1;
            case "LOW" -> 2;
            case "WARN", "WARNING", "MEDIUM" -> 3;
            case "ERROR", "HIGH" -> 4;
            case "CRITICAL", "FATAL", "SEVERE" -> 5;
            default -> 0;
        };
    }

    private void dispatchToChannels(NotificationPolicy policy, String eventId, String message, Object context, boolean inboxOnly) {
        if (policy.getSelectedChannels() == null) return;
        
        String[] selectedChannels = policy.getSelectedChannels().split(",");
        for (String ch : selectedChannels) {
            ChannelType channelType;
            try {
                channelType = ChannelType.valueOf(ch.trim());
            } catch (Exception e) {
                continue;
            }
            
            if (inboxOnly && channelType != ChannelType.IN_APP) continue;

            // A different incident under the same global policy must not suppress this inbox entry.
            boolean linkedInbox = channelType == ChannelType.IN_APP &&
                    (context instanceof Incident || context instanceof Alert alert && alert.getIncidentId() != null);
            boolean coolingDown = !linkedInbox &&
                    !deliveryRepository.findByPolicyIdAndChannelAndLastAttemptAtAfter(
                            policy.getId(), channelType.name(),
                            LocalDateTime.now().minusMinutes(Math.max(1, policy.getCooldown()))).isEmpty();
            if (coolingDown || deliveryRepository.existsByEventIdAndPolicyIdAndChannel(eventId, policy.getId(), channelType.name())) {
                log.debug("Skipping notification delivery for event {} on channel {} due to deduplication/cooldown", eventId, channelType);
                continue;
            }
            
            NotificationDelivery delivery = new NotificationDelivery();
            delivery.setPolicyId(policy.getId());
            delivery.setEventId(eventId);
            delivery.setChannel(channelType.name());
            delivery.setStatus("PENDING");
            delivery.setMessage(message);
            delivery.setLastAttemptAt(LocalDateTime.now());
            deliveryRepository.save(delivery);
            
            attemptDelivery(delivery, policy, context);
            if (inboxOnly && !"DELIVERED".equals(delivery.getStatus())) {
                // Retry with the original scoped alert instead of losing its context.
                throw new IllegalStateException("Queued alert inbox delivery failed");
            }
        }
    }

    private void attemptDelivery(NotificationDelivery delivery, NotificationPolicy policy, Object context) {
        ChannelType channelType = ChannelType.valueOf(delivery.getChannel());
        NotificationChannel channel = channels.get(channelType);
        
        if (channel == null) {
            delivery.setStatus("FAILED");
            delivery.setErrorMessage("Channel implementation not found");
            deliveryRepository.save(delivery);
            return;
        }
        
        delivery.setLastAttemptAt(LocalDateTime.now());
        delivery.setRetryCount(delivery.getRetryCount() + 1);
        
        try {
            boolean success = channel.deliver(delivery.getMessage(), policy, context);
            if (success) {
                delivery.setStatus("DELIVERED");
                delivery.setErrorMessage(null);
            } else {
                delivery.setStatus("FAILED");
                delivery.setErrorMessage("Channel returned false");
            }
        } catch (Exception e) {
            delivery.setStatus("FAILED");
            delivery.setErrorMessage("Delivery failed due to exception");
            log.warn("Delivery failed for channel {} on event {}", channelType, delivery.getEventId());
        }
        
        deliveryRepository.save(delivery);
    }
    
    @Scheduled(fixedDelay = 60000)
    public void retryFailedDeliveries() {
        LocalDateTime now = LocalDateTime.now();
        List<NotificationDelivery> failedDeliveries =
                deliveryRepository.findTop100ByStatusAndRetryCountLessThanOrderByLastAttemptAtAsc("FAILED", 3);
        for (NotificationDelivery delivery : failedDeliveries) {
            // IN_APP retries require Alert/Incident context; retrying with null creates duplicate unscoped notices.
            // Queued alerts are already retried transactionally by AlertCorrelationQueue.
            if (ChannelType.IN_APP.name().equals(delivery.getChannel())) {
                continue;
            }
            // Exponential backoff avoids hammering failing external channels every 60s.
            if (!isDueForRetry(delivery, now)) {
                continue;
            }
            // Re-fetch policy for retry context
            NotificationPolicy policy = policyRepository.findById(delivery.getPolicyId()).orElse(null);
            if (policy != null) {
                attemptDelivery(delivery, policy, null);
            }
        }
    }

    static boolean isDueForRetry(NotificationDelivery delivery, LocalDateTime now) {
        if (delivery.getLastAttemptAt() == null) return true;
        int retries = delivery.getRetryCount();
        long backoffMinutes = retries <= 1 ? 2L : 10L;
        return !delivery.getLastAttemptAt().isAfter(now.minusMinutes(backoffMinutes));
    }
}

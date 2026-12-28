package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.messaging.EventEnvelope;
import com.opspilot.messaging.EventSubscriber;
import com.opspilot.repository.NotificationDeliveryClaimRepository;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

@Service
public class NotificationDispatcher implements EventSubscriber {
    private static final Logger log = LoggerFactory.getLogger(NotificationDispatcher.class);
    static final int MAX_RETRY_ATTEMPTS = 3;
    static final int RETRY_BATCH_SIZE = NotificationDeliveryClaimRepository.MAX_BATCH_SIZE;
    static final int DEFAULT_CLAIM_CHUNK_SIZE = 1;
    static final Duration RETRY_LEASE_DURATION = Duration.ofMinutes(2);

    private final NotificationPolicyRepository policyRepository;
    private final NotificationDeliveryRepository deliveryRepository;
    private final NotificationDeliveryClaimRepository claimRepository;
    private final Map<ChannelType, NotificationChannel> channels;
    private Clock clock;

    public NotificationDispatcher(
            NotificationPolicyRepository policyRepository,
            NotificationDeliveryRepository deliveryRepository,
            List<NotificationChannel> channelList) {
        this(policyRepository, deliveryRepository, null, channelList, Clock.systemDefaultZone());
    }

    @Autowired
    public NotificationDispatcher(
            NotificationPolicyRepository policyRepository,
            NotificationDeliveryRepository deliveryRepository,
            @Autowired(required = false) NotificationDeliveryClaimRepository claimRepository,
            List<NotificationChannel> channelList) {
        this(policyRepository, deliveryRepository, claimRepository, channelList, Clock.systemDefaultZone());
    }

    NotificationDispatcher(
            NotificationPolicyRepository policyRepository,
            NotificationDeliveryRepository deliveryRepository,
            NotificationDeliveryClaimRepository claimRepository,
            List<NotificationChannel> channelList,
            Clock clock) {
        this.policyRepository = policyRepository;
        this.deliveryRepository = deliveryRepository;
        this.claimRepository = claimRepository;
        this.channels = channelList.stream().collect(Collectors.toMap(NotificationChannel::getChannelType, c -> c));
        this.clock = clock == null ? Clock.systemDefaultZone() : clock;
    }

    public void setClock(Clock clock) {
        this.clock = clock == null ? Clock.systemDefaultZone() : clock;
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

    static boolean isChannelSelected(NotificationPolicy policy, String channelName) {
        if (policy == null || policy.getSelectedChannels() == null || channelName == null) {
            return false;
        }
        String target = channelName.trim().toUpperCase(Locale.ROOT);
        if (target.isEmpty()) return false;
        for (String token : policy.getSelectedChannels().split(",")) {
            if (token.trim().toUpperCase(Locale.ROOT).equals(target)) {
                return true;
            }
        }
        return false;
    }

    private void dispatchToChannels(NotificationPolicy policy, String eventId, String message, Object context, boolean inboxOnly) {
        if (policy.getSelectedChannels() == null) return;

        LocalDateTime now = LocalDateTime.now(clock);
        String[] selectedChannels = policy.getSelectedChannels().split(",");
        for (String ch : selectedChannels) {
            ChannelType channelType;
            try {
                channelType = ChannelType.valueOf(ch.trim().toUpperCase(Locale.ROOT));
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
                            now.minusMinutes(Math.max(1, policy.getCooldown()))).isEmpty();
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
            delivery.setLastAttemptAt(now);
            deliveryRepository.save(delivery);

            attemptDelivery(delivery, policy, context);
            if (inboxOnly && !NotificationDeliveryClaimRepository.STATUS_DELIVERED.equals(delivery.getStatus())) {
                // Retry with the original scoped alert instead of losing its context.
                throw new IllegalStateException("Queued alert inbox delivery failed");
            }
        }
    }

    private void attemptDelivery(NotificationDelivery delivery, NotificationPolicy policy, Object context) {
        ChannelType channelType;
        try {
            channelType = ChannelType.valueOf(delivery.getChannel());
        } catch (Exception e) {
            delivery.setStatus(NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT);
            delivery.setErrorMessage("Unsupported notification channel");
            deliveryRepository.save(delivery);
            return;
        }
        NotificationChannel channel = channels.get(channelType);

        if (channel == null) {
            delivery.setStatus(NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT);
            delivery.setErrorMessage("Channel implementation not found");
            deliveryRepository.save(delivery);
            return;
        }

        int currentRetries = delivery.getRetryCount() == null ? 0 : delivery.getRetryCount();
        delivery.setLastAttemptAt(LocalDateTime.now(clock));
        delivery.setRetryCount(currentRetries + 1);

        ChannelDeliveryResult result = invokeChannel(channel, channelType, delivery, policy, context);
        if (result.delivered()) {
            delivery.setStatus(NotificationDeliveryClaimRepository.STATUS_DELIVERED);
            delivery.setErrorMessage(null);
        } else {
            delivery.setStatus(result.retryable()
                    ? NotificationDeliveryClaimRepository.STATUS_FAILED
                    : NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT);
            delivery.setErrorMessage(result.errorMessage());
            log.warn("Delivery failed for channel {} on event {}: {}", channelType, delivery.getEventId(), result.errorMessage());
        }

        deliveryRepository.save(delivery);
    }

    private ChannelDeliveryResult invokeChannel(
            NotificationChannel channel,
            ChannelType channelType,
            NotificationDelivery delivery,
            NotificationPolicy policy,
            Object context) {
        if (channelType == ChannelType.IN_APP && !(context instanceof Alert) && !(context instanceof Incident)) {
            return ChannelDeliveryResult.permanentFailure("IN_APP delivery requires Alert or Incident context");
        }
        try {
            if (channel instanceof DeliveryAwareNotificationChannel awareChannel) {
                ChannelDeliveryResult result = awareChannel.deliverAttempt(delivery, policy, context);
                return result != null
                        ? result
                        : ChannelDeliveryResult.retryableFailure("Channel returned null result");
            }
            boolean success = channel.deliver(delivery.getMessage(), policy, context);
            return success
                    ? ChannelDeliveryResult.ok()
                    : ChannelDeliveryResult.retryableFailure("Channel returned false");
        } catch (Exception e) {
            if (channelType == ChannelType.EMAIL && e instanceof IllegalStateException) {
                return ChannelDeliveryResult.permanentFailure("Email transport is not configured");
            }
            return ChannelDeliveryHelper.classifyException(channelType.name(), e);
        }
    }

    /**
     * Intentionally NOT @Transactional: just-in-time claiming, atomic pre-dispatch
     * ownership + policy verification (with lease renewal), and fenced finalization each
     * execute in short database operations so no JDBC lock or transaction stays open
     * across external HTTP or SMTP requests, and unsent queued rows do not consume their
     * retry budget when a worker stalls.
     */
    @Scheduled(fixedDelay = 60000)
    public void retryFailedDeliveries() {
        if (claimRepository != null) {
            retryWithDatabaseClaims();
            return;
        }
        LocalDateTime now = LocalDateTime.now(clock);
        // Fallback path for unit tests constructing NotificationDispatcher without a claim repository.
        List<NotificationDelivery> failedDeliveries =
                deliveryRepository.findTop100ByStatusAndRetryCountLessThanOrderByLastAttemptAtAsc(
                        NotificationDeliveryClaimRepository.STATUS_FAILED, MAX_RETRY_ATTEMPTS);
        for (NotificationDelivery delivery : failedDeliveries) {
            if (ChannelType.IN_APP.name().equalsIgnoreCase(delivery.getChannel())) {
                continue;
            }
            if (!isDueForRetry(delivery, now)) {
                continue;
            }
            NotificationPolicy policy = delivery.getPolicyId() == null
                    ? null
                    : policyRepository.findById(delivery.getPolicyId()).orElse(null);
            if (policy != null && Boolean.TRUE.equals(policy.getEnabled())
                    && isChannelSelected(policy, delivery.getChannel())) {
                attemptDelivery(delivery, policy, null);
            }
        }
    }

    private void retryWithDatabaseClaims() {
        LocalDateTime sweepNow = LocalDateTime.now(clock);
        claimRepository.finalizeExpiredExhaustedRetries(sweepNow, RETRY_BATCH_SIZE);

        int processed = 0;
        while (processed < RETRY_BATCH_SIZE) {
            int remaining = RETRY_BATCH_SIZE - processed;
            int chunkSize = Math.min(DEFAULT_CLAIM_CHUNK_SIZE, remaining);
            LocalDateTime attemptNow = LocalDateTime.now(clock);
            List<NotificationDeliveryClaimRepository.ClaimedDelivery> claimed =
                    claimRepository.claimDueRetryDeliveriesWithPolicySnapshot(
                            attemptNow, chunkSize, RETRY_LEASE_DURATION);
            if (claimed.isEmpty()) {
                break;
            }
            dispatchClaimedDeliveries(claimed);
            processed += claimed.size();
        }
    }

    /**
     * Dispatches already-claimed deliveries outside any database transaction, atomically
     * revalidating claim ownership ({@code status = 'RETRYING'}, {@code claim_token},
     * unexpired {@code lease_expires_at}) and current policy validity immediately before
     * every external channel invocation.
     */
    void dispatchClaimedDeliveries(List<NotificationDeliveryClaimRepository.ClaimedDelivery> claimed) {
        for (NotificationDeliveryClaimRepository.ClaimedDelivery entry : claimed) {
            NotificationDelivery delivery = entry.delivery();
            Long id = delivery.getId();
            String claimToken = delivery.getClaimToken();
            LocalDateTime preDispatchNow = LocalDateTime.now(clock);

            if (ChannelType.IN_APP.name().equalsIgnoreCase(delivery.getChannel())) {
                boolean cancelled = claimRepository.cancelIfStillOwned(
                        id,
                        claimToken,
                        preDispatchNow,
                        "Skipped: IN_APP delivery cannot be retried without context");
                if (!cancelled) {
                    log.warn("Skipped stale IN_APP cancellation for delivery {} (claim lost or lease expired)", id);
                }
                continue;
            }

            NotificationDeliveryClaimRepository.PreDispatchResult authorization =
                    claimRepository.prepareForExternalDispatch(
                            id,
                            claimToken,
                            delivery.getChannel(),
                            true,
                            entry.policyProjectId(),
                            preDispatchNow,
                            RETRY_LEASE_DURATION);
            if (authorization.outcome() == NotificationDeliveryClaimRepository.PreDispatchOutcome.CLAIM_LOST) {
                log.warn("Skipping stale delivery dispatch for delivery {} (claim lost or lease expired)", id);
                continue;
            }
            if (authorization.outcome() == NotificationDeliveryClaimRepository.PreDispatchOutcome.POLICY_INVALID) {
                log.info("Cancelled delivery {} before dispatch (policy disabled, missing, project changed, or channel removed)", id);
                continue;
            }

            NotificationDelivery liveDelivery = authorization.delivery();
            NotificationPolicy livePolicy = authorization.policy();

            ChannelType channelType;
            try {
                channelType = ChannelType.valueOf(liveDelivery.getChannel().trim().toUpperCase(Locale.ROOT));
            } catch (Exception e) {
                finalizeSafely(id, claimToken, NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT,
                        "Unsupported notification channel");
                continue;
            }

            NotificationChannel channel = channels.get(channelType);
            if (channel == null) {
                finalizeSafely(id, claimToken, NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT,
                        "Channel implementation not found");
                continue;
            }

            ChannelDeliveryResult result = invokeChannel(channel, channelType, liveDelivery, livePolicy, null);
            if (result.delivered()) {
                finalizeSafely(id, claimToken, NotificationDeliveryClaimRepository.STATUS_DELIVERED, null);
            } else {
                String finalStatus = result.retryable()
                        ? NotificationDeliveryClaimRepository.STATUS_FAILED
                        : NotificationDeliveryClaimRepository.STATUS_FAILED_PERMANENT;
                finalizeSafely(id, claimToken, finalStatus, result.errorMessage());
                log.warn("Retry failed for channel {} on delivery {} (attempt {}): {}",
                        channelType, id, liveDelivery.getRetryCount(), result.errorMessage());
            }
        }
    }

    private void finalizeSafely(Long id, String claimToken, String status, String errorMessage) {
        boolean finalized = claimRepository.finalizeClaimedDelivery(id, claimToken, status, errorMessage);
        if (!finalized) {
            log.warn("Skipped stale delivery finalization for delivery {} (lease lost)", id);
        }
    }

    static boolean isDueForRetry(NotificationDelivery delivery, LocalDateTime now) {
        int retries = delivery.getRetryCount() == null ? 0 : delivery.getRetryCount();
        if (retries >= MAX_RETRY_ATTEMPTS) return false;
        if (delivery.getLastAttemptAt() == null) return true;
        long backoffMinutes = retries <= 1 ? 2L : 10L;
        return !delivery.getLastAttemptAt().isAfter(now.minusMinutes(backoffMinutes));
    }
}

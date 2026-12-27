package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

class QueuedAlertNotificationTest {
    private final NotificationPolicyRepository policies = mock(NotificationPolicyRepository.class);
    private final NotificationDeliveryRepository deliveries = mock(NotificationDeliveryRepository.class);
    private final NotificationChannel inbox = mock(NotificationChannel.class);
    private final NotificationChannel email = mock(NotificationChannel.class);
    private final NotificationPolicy policy = new NotificationPolicy();
    private final Alert alert = new Alert();
    private NotificationDispatcher dispatcher;

    @BeforeEach
    void setup() {
        policy.setId(3L);
        policy.setProjectId(7L);
        policy.setSelectedChannels("EMAIL,IN_APP");
        when(policies.findByEnabledTrue()).thenReturn(List.of(policy));
        when(inbox.getChannelType()).thenReturn(ChannelType.IN_APP);
        when(email.getChannelType()).thenReturn(ChannelType.EMAIL);
        dispatcher = new NotificationDispatcher(policies, deliveries, List.of(inbox, email));
        alert.setId(4L);
        alert.setProjectId(7L);
        alert.setIncidentId(5L);
        alert.setMessage("Memory alert");
    }

    @Test
    void onlyDeliversToMatchingInboxAndSkipsPreviouslyDeliveredEvent() throws Exception {
        when(inbox.deliver("Memory alert", policy, alert)).thenReturn(true);
        dispatcher.processInboxAlert(alert);
        when(deliveries.existsByEventIdAndPolicyIdAndChannel("alert-4", 3L, "IN_APP")).thenReturn(true);
        dispatcher.processInboxAlert(alert);
        policy.setProjectId(8L);
        alert.setId(6L);
        dispatcher.processInboxAlert(alert);

        verify(inbox).deliver("Memory alert", policy, alert);
        verify(email, never()).deliver(any(), any(), any());
    }

    @Test
    void failedInboxAttemptFailsTheQueueTransaction() throws Exception {
        when(inbox.deliver("Memory alert", policy, alert)).thenReturn(false);
        assertThrows(IllegalStateException.class, () -> dispatcher.processInboxAlert(alert));
    }

    @Test
    void enforcesMinimumSeverityWithNormalizationAndBackwardCompatibility() throws Exception {
        when(inbox.deliver(any(), eq(policy), any())).thenReturn(true);
        policy.setMinimumSeverity("WARNING");

        for (String low : List.of("INFO", "info", "LOW", "debug")) {
            alert.setId(alert.getId() + 1);
            alert.setSeverity(low);
            dispatcher.processInboxAlert(alert);
        }
        verify(inbox, never()).deliver(any(), any(), any());

        for (String qualifying : List.of("WARNING", "warn", "MEDIUM", "HIGH", "ERROR", "CRITICAL", "FATAL", "CUSTOM_UNKNOWN")) {
            alert.setId(alert.getId() + 1);
            alert.setSeverity(qualifying);
            dispatcher.processInboxAlert(alert);
        }
        alert.setId(alert.getId() + 1);
        alert.setSeverity(null);
        dispatcher.processInboxAlert(alert);

        verify(inbox, times(9)).deliver(any(), eq(policy), any());
    }

    @Test
    void retryFailedDeliveries_skipsInAppToPreventUnscopedDuplicatesAndAppliesBackoff() throws Exception {
        com.opspilot.entity.NotificationDelivery inAppFailed = new com.opspilot.entity.NotificationDelivery();
        inAppFailed.setPolicyId(3L);
        inAppFailed.setEventId("alert-99");
        inAppFailed.setChannel("IN_APP");
        inAppFailed.setStatus("FAILED");
        inAppFailed.setRetryCount(1);
        inAppFailed.setMessage("Scoped alert");

        com.opspilot.entity.NotificationDelivery emailTooSoon = new com.opspilot.entity.NotificationDelivery();
        emailTooSoon.setPolicyId(3L);
        emailTooSoon.setEventId("alert-100");
        emailTooSoon.setChannel("EMAIL");
        emailTooSoon.setStatus("FAILED");
        emailTooSoon.setRetryCount(1);
        emailTooSoon.setLastAttemptAt(java.time.LocalDateTime.now().minusSeconds(30));
        emailTooSoon.setMessage("Too soon");

        com.opspilot.entity.NotificationDelivery emailFailed = new com.opspilot.entity.NotificationDelivery();
        emailFailed.setPolicyId(3L);
        emailFailed.setEventId("alert-101");
        emailFailed.setChannel("EMAIL");
        emailFailed.setStatus("FAILED");
        emailFailed.setRetryCount(1);
        emailFailed.setLastAttemptAt(java.time.LocalDateTime.now().minusMinutes(3));
        emailFailed.setMessage("Scoped alert");

        when(deliveries.findTop100ByStatusAndRetryCountLessThanOrderByLastAttemptAtAsc("FAILED", 3))
                .thenReturn(List.of(inAppFailed, emailTooSoon, emailFailed));
        when(policies.findById(3L)).thenReturn(java.util.Optional.of(policy));
        when(email.deliver(any(), eq(policy), isNull())).thenReturn(true);

        dispatcher.retryFailedDeliveries();

        verify(inbox, never()).deliver(any(), any(), any());
        verify(email, never()).deliver("Too soon", policy, null);
        verify(email, times(1)).deliver("Scoped alert", policy, null);
    }
}

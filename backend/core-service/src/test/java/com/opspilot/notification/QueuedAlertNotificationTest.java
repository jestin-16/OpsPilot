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
}

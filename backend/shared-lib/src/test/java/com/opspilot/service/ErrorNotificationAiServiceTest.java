package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.NotificationRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ErrorNotificationAiServiceTest {

    @Mock
    private NotificationRepository notificationRepository;

    @InjectMocks
    private ErrorNotificationAiService service;

    @Test
    void enrichAndSaveNotification_populatesAiExplanationAndRemediationOnFallback() {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        NotificationEntity notif = new NotificationEntity();
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("k8s");
        notif.setMessage("Pod billing-api entered CrashLoopBackOff due to BeanCreationException");

        NotificationEntity saved = service.enrichAndSaveNotification(notif, "billing-api", "billing-api-pod", null);

        assertEquals("KUBERNETES", saved.getSourceType());
        assertNotNull(saved.getTitle());
        assertTrue(saved.getAiExplanation().contains("billing-api"));
        assertTrue(saved.getAiRemediation().contains("kubectl logs"));
    }

    @Test
    void normalizeSourceType_infersExpectedToolFromMessage() {
        assertEquals("DOCKER", ErrorNotificationAiService.normalizeSourceType(null, "SYSTEM_ALERT", "Container exited 137", null));
        assertEquals("BLACKBOX", ErrorNotificationAiService.normalizeSourceType(null, "SYSTEM_ALERT", "Blackbox probe TLS timeout", null));
        assertEquals("DEPLOYMENT", ErrorNotificationAiService.normalizeSourceType(null, "DEPLOYMENT_FAILED", "Rollout failed", null));
    }
}

package com.opspilot.scheduler;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.service.AiAssistantService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AiDriftMonitorSchedulerTest {

    private AiAssistantService aiAssistantService;
    private NotificationRepository notificationRepository;
    private AiDriftMonitorScheduler scheduler;
    private Instant now;
    private final Clock mutableClock = new Clock() {
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    };

    @BeforeEach
    void setUp() {
        now = Instant.parse("2026-12-24T06:00:00Z");
        aiAssistantService = mock(AiAssistantService.class);
        notificationRepository = mock(NotificationRepository.class);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        scheduler = new AiDriftMonitorScheduler(aiAssistantService, notificationRepository, mutableClock);
    }

    @Test
    void doesNothingWhenDisabledOrWhenStableOfflineOrInsufficientData() {
        scheduler.runDriftCheck();
        verifyNoInteractions(aiAssistantService, notificationRepository);

        scheduler.setEnabled(true);
        for (String status : new String[]{"STABLE", "OFFLINE", "INSUFFICIENT_DATA"}) {
            when(aiAssistantService.checkGlobalDriftForScheduler()).thenReturn(Map.of("drift_status", status));
            scheduler.runDriftCheck();
        }
        verifyNoInteractions(notificationRepository);
    }

    @Test
    void emitsOneAdminNotificationOnDriftDetectedAndRespectsCooldown() {
        scheduler.setEnabled(true);
        scheduler.setCooldownHours(6L);
        when(aiAssistantService.checkGlobalDriftForScheduler()).thenReturn(Map.of(
                "drift_status", "DRIFT_DETECTED",
                "sample_count", 80,
                "oov_rate_pct", 34.5,
                "avg_confidence_pct", 41.2
        ));

        scheduler.runDriftCheck();
        now = now.plusSeconds(3600); // 1h < 6h cooldown
        scheduler.runDriftCheck();

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(1)).save(captor.capture());
        NotificationEntity notice = captor.getValue();
        assertNull(notice.getProjectId(), "drift alert must remain platform-wide admin/devops scoped");
        assertNull(notice.getUser());
        assertEquals("SYSTEM_ALERT", notice.getType());
        assertEquals("SYSTEM_LOGS", notice.getSourceType());
        assertTrue(notice.getMessage().contains("DRIFT_DETECTED"));
        assertTrue(notice.getMessage().contains("oov_rate_pct=34.5"));
        assertTrue(notice.getMessage().contains("retrain_job.py"));

        now = now.plusSeconds(6 * 3600); // past cooldown
        scheduler.runDriftCheck();
        verify(notificationRepository, times(2)).save(any());
    }
}

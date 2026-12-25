package com.opspilot.service;

import com.opspilot.controller.BlackboxController;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class BlackboxServiceTest {

    private RestTemplate blackboxRestTemplate;
    private NotificationRepository notificationRepository;
    private ErrorNotificationAiService aiService;
    private BlackboxService service;
    private ProjectRepository projectRepository;
    private BlackboxController controller;

    private Instant currentTime;
    private final Clock mutableClock = new Clock() {
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return currentTime; }
    };

    @BeforeEach
    void setUp() {
        currentTime = Instant.parse("2026-12-24T06:00:00Z");
        blackboxRestTemplate = mock(RestTemplate.class);
        notificationRepository = mock(NotificationRepository.class);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");

        service = new BlackboxService();
        ReflectionTestUtils.setField(service, "blackboxUrl", "http://blackbox.local:9115/probe");
        service.setBlackboxRestTemplate(blackboxRestTemplate);
        service.setErrorNotificationAiService(aiService);
        service.setClock(mutableClock);
        service.setAlertCooldownMinutes(15L);
        service.setRunAuxEnrichment(false);

        projectRepository = mock(ProjectRepository.class);
        controller = new BlackboxController(service, new ProjectScope(projectRepository));
    }

    private String exporterText(int httpStatus, int probeSuccess, double durationSeconds) {
        return "probe_http_status_code " + httpStatus + "\n"
                + "probe_success " + probeSuccess + "\n"
                + "probe_duration_seconds " + durationSeconds + "\n";
    }

    private void stubProbeBody(String body) {
        when(blackboxRestTemplate.getForEntity(anyString(), eq(String.class)))
                .thenReturn(ResponseEntity.ok(body));
    }

    @Test
    void healthyAnd404ResponsesEmitNoAlert() {
        stubProbeBody(exporterText(200, 1, 0.12));
        Map<String, Object> ok = service.probeUrl("https://example.com/health", 42L, "Payments");
        assertEquals(1.0, ok.get("success"));
        assertEquals(1.0, ok.get("probeSuccess"));
        assertEquals("OK", ok.get("statusLabel"));

        stubProbeBody(exporterText(404, 0, 0.08));
        Map<String, Object> notFound = service.probeUrl("https://example.com/missing", 42L, "Payments");
        assertEquals(1.0, notFound.get("success"));
        assertEquals(0.0, notFound.get("probeSuccess"));
        assertEquals("NOT FOUND (404)", notFound.get("statusLabel"));

        verify(notificationRepository, never()).save(any());
    }

    @Test
    void serverError503AndUnreachableEmitSafeRedactedBlackboxNoticesWithCooldownAndProjectIsolation() {
        String sensitiveUrl = "https://user:secretpass@example.com/api/health?api_key=sk-live&token=abc#frag";
        stubProbeBody(exporterText(503, 0, 0.45));

        Map<String, Object> res = service.probeUrl(sensitiveUrl, 42L, "Payments");
        assertEquals(1.0, res.get("success"));
        assertEquals(0.0, res.get("probeSuccess"));
        assertEquals(503.0, res.get("httpStatus"));
        assertEquals("SERVER ERROR", res.get("statusLabel"));

        // Repeat within cooldown: suppressed.
        currentTime = currentTime.plusSeconds(300);
        service.probeUrl(sensitiveUrl, 42L, "Payments");

        // Same target in another project: NOT suppressed by project 42's cooldown.
        service.probeUrl(sensitiveUrl, 43L, "Billing");

        // After cooldown expires on project 42, unreachable target emits a fresh notice.
        currentTime = currentTime.plusSeconds(700);
        stubProbeBody(exporterText(0, 0, 0.0));
        Map<String, Object> down = service.probeUrl(sensitiveUrl, 42L, "Payments");
        assertEquals(0.0, down.get("success"));
        assertEquals("UNREACHABLE", down.get("statusLabel"));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(3)).save(captor.capture());
        List<NotificationEntity> saved = captor.getAllValues();

        assertEquals(42L, saved.get(0).getProjectId());
        assertEquals("BLACKBOX", saved.get(0).getSourceType());
        assertEquals("SYSTEM_ALERT", saved.get(0).getType());
        assertTrue(saved.get(0).getTitle().contains("HTTP 503"));
        assertTrue(saved.get(0).getMessage().contains("https://example.com/api/health"));
        assertFalse(saved.get(0).getMessage().contains("secretpass"));
        assertFalse(saved.get(0).getMessage().contains("sk-live"));
        assertFalse(saved.get(0).getMessage().contains("token=abc"));
        assertFalse(saved.get(0).getTitle().contains("secretpass"));
        assertFalse(saved.get(0).getAiExplanation().contains("secretpass"));
        assertNotNull(saved.get(0).getAiRemediation());

        assertEquals(43L, saved.get(1).getProjectId());
        assertEquals(42L, saved.get(2).getProjectId());
        assertTrue(saved.get(2).getTitle().contains("UNREACHABLE"));
    }

    @Test
    void missingMeasurementsAndRejectedTargetsAndAbsentProjectEmitNoAlerts() {
        // Missing measurements (exporter responded without probe metrics) must not be treated as an outage.
        stubProbeBody("# empty exporter response\n");
        Map<String, Object> missing = service.probeUrl("https://example.com/empty", 42L, "Payments");
        assertEquals(false, missing.get("measurementsAvailable"));
        assertEquals("UNAVAILABLE", missing.get("statusLabel"));

        // Absent project returns results but never creates a shared alert.
        stubProbeBody(exporterText(503, 0, 0.5));
        Map<String, Object> unscoped = service.probeUrl("https://example.com/down", null, null);
        assertEquals(503.0, unscoped.get("httpStatus"));

        // Non-public target is rejected before probing.
        clearInvocations(blackboxRestTemplate);
        assertThrows(IllegalArgumentException.class, () -> service.probeUrl("http://127.0.0.1:8080/internal", 42L, "Payments"));
        verifyNoInteractions(blackboxRestTemplate);
        verify(notificationRepository, never()).save(any());
    }

    @Test
    void controllerAuthorizesProjectBeforeProbing() {
        User owner = new User();
        owner.setId(1L);
        User outsider = new User();
        outsider.setId(2L);
        Project project = new Project();
        project.setId(42L);
        project.setProjectName("Payments");
        project.setOwner(owner);
        when(projectRepository.findById(42L)).thenReturn(Optional.of(project));

        assertThrows(ForbiddenException.class, () -> controller.probeUrl("https://example.com", 42L, outsider));
        verifyNoInteractions(blackboxRestTemplate, notificationRepository);

        stubProbeBody(exporterText(503, 0, 0.3));
        assertEquals(200, controller.probeUrl("https://example.com", 42L, owner).getStatusCode().value());
        verify(notificationRepository, times(1)).save(any());
    }
}

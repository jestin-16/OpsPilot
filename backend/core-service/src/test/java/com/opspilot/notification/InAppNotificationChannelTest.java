package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.service.ErrorNotificationAiService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class InAppNotificationChannelTest {

    @Mock
    private NotificationRepository notificationRepository;

    private InAppNotificationChannel channel;
    private ErrorNotificationAiService aiService;
    private NotificationPolicy policy;

    @BeforeEach
    void setUp() {
        channel = new InAppNotificationChannel(notificationRepository);
        aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");
        ReflectionTestUtils.setField(channel, "errorNotificationAiService", aiService);

        policy = new NotificationPolicy();
        policy.setCooldown(5);
    }

    @ParameterizedTest(name = "{0} -> {1} (neutral & contradictory messages, enriched)")
    @CsvSource({
            "POD_CRASHED, KUBERNETES",
            "OOMKILLED, KUBERNETES",
            "CRASHLOOPBACKOFF, KUBERNETES",
            "CONTAINER_EXITED, DOCKER",
            "BLACKBOX_DOWN, BLACKBOX",
            "HEALTH_CHECK_FAILURE, BLACKBOX",
            "PIPELINE_FAILED, GITHUB_ACTIONS",
            "DEPLOYMENT_FAILED, DEPLOYMENT",
            "HIGH_CPU, PROMETHEUS",
            "HIGH_MEMORY, PROMETHEUS",
            "METRIC_ANOMALY, PROMETHEUS",
            "REPEATED_ERROR_LOGS, SYSTEM_LOGS"
    })
    void deliver_mapsEveryW21EventToCanonicalSourceWithEnrichment(String eventType, String expectedSource) throws Exception {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        for (String message : new String[]{"Threshold reached", "GitHub pipeline restarted a pod"}) {
            reset(notificationRepository);
            when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

            Alert alert = new Alert();
            alert.setEventType(eventType);
            alert.setProjectId(42L);
            alert.setIncidentId(9L);
            alert.setResource("svc-a");
            alert.setMessage(message);

            assertTrue(channel.deliver(message, policy, alert));

            ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
            verify(notificationRepository).save(captor.capture());
            NotificationEntity saved = captor.getValue();
            assertEquals(expectedSource, saved.getSourceType(),
                    "eventType=" + eventType + " message=" + message);
            assertEquals("SYSTEM_ALERT", saved.getType());
            assertEquals(42L, saved.getProjectId());
            assertEquals(9L, saved.getIncidentId());
            assertEquals(eventType.replace('_', ' ') + " · svc-a", saved.getTitle());
            assertNotNull(saved.getAiExplanation());
            assertNotNull(saved.getAiRemediation());
        }
    }

    @ParameterizedTest(name = "{0} -> {1} (no enrichment)")
    @CsvSource({
            "POD_CRASHED, KUBERNETES",
            "OOMKILLED, KUBERNETES",
            "CRASHLOOPBACKOFF, KUBERNETES",
            "CONTAINER_EXITED, DOCKER",
            "BLACKBOX_DOWN, BLACKBOX",
            "HEALTH_CHECK_FAILURE, BLACKBOX",
            "PIPELINE_FAILED, GITHUB_ACTIONS",
            "DEPLOYMENT_FAILED, DEPLOYMENT",
            "HIGH_CPU, PROMETHEUS",
            "HIGH_MEMORY, PROMETHEUS",
            "METRIC_ANOMALY, PROMETHEUS",
            "REPEATED_ERROR_LOGS, SYSTEM_LOGS"
    })
    void deliver_mapsEveryW21EventWithoutEnrichment(String eventType, String expectedSource) throws Exception {
        ReflectionTestUtils.setField(channel, "errorNotificationAiService", null);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        Alert alert = new Alert();
        alert.setEventType(eventType);
        alert.setProjectId(12L);
        alert.setIncidentId(3L);
        alert.setResource("worker-1");
        alert.setMessage("GitHub pipeline restarted a pod");

        assertTrue(channel.deliver(alert.getMessage(), policy, alert));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(captor.capture());
        NotificationEntity saved = captor.getValue();
        assertEquals(expectedSource, saved.getSourceType());
        assertEquals(12L, saved.getProjectId());
        assertEquals(3L, saved.getIncidentId());
        assertEquals(eventType.replace('_', ' ') + " · worker-1", saved.getTitle());
    }

    @Test
    void deliver_preservesLegacyInferenceForUnknownOrMissingEventType() throws Exception {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        Alert unknown = new Alert();
        unknown.setEventType("CUSTOM_UNKNOWN_EVENT");
        unknown.setProjectId(7L);
        unknown.setMessage("Container exited 137");
        assertTrue(channel.deliver(unknown.getMessage(), policy, unknown));

        Alert missing = new Alert();
        missing.setEventType(null);
        missing.setProjectId(8L);
        missing.setMessage("GitHub pipeline failed");
        assertTrue(channel.deliver(missing.getMessage(), policy, missing));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(2)).save(captor.capture());
        assertEquals("DOCKER", captor.getAllValues().get(0).getSourceType());
        assertEquals("GITHUB_ACTIONS", captor.getAllValues().get(1).getSourceType());
    }

    @Test
    void deliver_leavesSourceTypeNullWithoutEnrichmentForUnknownEvent() throws Exception {
        ReflectionTestUtils.setField(channel, "errorNotificationAiService", null);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        Alert unknown = new Alert();
        unknown.setEventType("CUSTOM_UNKNOWN_EVENT");
        unknown.setMessage("Container exited 137");
        assertTrue(channel.deliver(unknown.getMessage(), policy, unknown));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(captor.capture());
        assertNull(captor.getValue().getSourceType());
    }

    @Test
    void deliver_skipsAlertDuringCooldownAndEnforcesMinimumOneMinute() throws Exception {
        policy.setCooldown(0);
        Alert alert = new Alert();
        alert.setEventType("CONTAINER_EXITED");
        alert.setProjectId(42L);
        alert.setIncidentId(9L);
        alert.setMessage("GitHub pipeline restarted a pod");

        LocalDateTime before = LocalDateTime.now().minusMinutes(1).minusSeconds(2);
        when(notificationRepository.existsByIncidentIdAndTypeAndCreatedAtAfter(
                eq(9L), eq("SYSTEM_ALERT"), any(LocalDateTime.class))).thenReturn(true);

        assertTrue(channel.deliver(alert.getMessage(), policy, alert));

        ArgumentCaptor<LocalDateTime> cutoff = ArgumentCaptor.forClass(LocalDateTime.class);
        verify(notificationRepository).existsByIncidentIdAndTypeAndCreatedAtAfter(
                eq(9L), eq("SYSTEM_ALERT"), cutoff.capture());
        assertFalse(cutoff.getValue().isBefore(before));
        assertTrue(cutoff.getValue().isBefore(LocalDateTime.now()));
        verify(notificationRepository, never()).save(any());
    }

    @Test
    void deliver_handlesIncidentDeduplicationAndSavesProjectOwnerMetadata() throws Exception {
        User owner = new User();
        owner.setId(5L);
        Project project = new Project();
        project.setId(42L);
        project.setProjectName("Payments");
        project.setOwner(owner);
        Incident incident = new Incident();
        incident.setId(99L);
        incident.setProject(project);
        incident.setTitle("Service degraded");
        incident.setAffectedService("payments-api");

        when(notificationRepository.existsByIncidentIdAndTypeAndUser(99L, "INCIDENT_OPENED", owner))
                .thenReturn(true);
        assertTrue(channel.deliver("Service degraded", policy, incident));
        verify(notificationRepository, never()).save(any());

        when(notificationRepository.existsByIncidentIdAndTypeAndUser(99L, "INCIDENT_OPENED", owner))
                .thenReturn(false);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        assertTrue(channel.deliver("Service degraded", policy, incident));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(captor.capture());
        NotificationEntity saved = captor.getValue();
        assertEquals("INCIDENT_OPENED", saved.getType());
        assertEquals("INCIDENT", saved.getSourceType());
        assertEquals(42L, saved.getProjectId());
        assertEquals(99L, saved.getIncidentId());
        assertSame(owner, saved.getUser());
    }

    @Test
    void deliver_redactsSecretsBeforeSavingAndAiFallback() throws Exception {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        Alert alert = new Alert();
        alert.setEventType("REPEATED_ERROR_LOGS");
        alert.setProjectId(42L);
        alert.setIncidentId(9L);
        alert.setResource("webhook:7");
        alert.setMessage("Repeated errors password=top-secret-pw api_key=sk-999");

        assertTrue(channel.deliver(alert.getMessage(), policy, alert));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(captor.capture());
        NotificationEntity saved = captor.getValue();
        assertEquals("SYSTEM_LOGS", saved.getSourceType());
        assertFalse(saved.getMessage().contains("top-secret-pw"));
        assertFalse(saved.getMessage().contains("sk-999"));
        assertFalse(saved.getAiExplanation().contains("top-secret-pw"));
        assertFalse(saved.getAiExplanation().contains("sk-999"));
        assertTrue(saved.getMessage().contains("********"));
    }

    @Test
    void deliver_truncatesOversizedLegacyMessageAndTitleAndHandlesNull() throws Exception {
        ReflectionTestUtils.setField(channel, "errorNotificationAiService", null);
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        Alert alert = new Alert();
        alert.setEventType("REPEATED_ERROR_LOGS");
        alert.setProjectId(42L);
        alert.setResource("r".repeat(600));
        alert.setMessage("m".repeat(2500));

        assertTrue(channel.deliver(alert.getMessage(), policy, alert));
        assertTrue(channel.deliver(null, policy, alert));

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(2)).save(captor.capture());

        NotificationEntity oversized = captor.getAllValues().get(0);
        assertEquals(ErrorNotificationAiService.MAX_MESSAGE_LENGTH, oversized.getMessage().length());
        assertTrue(oversized.getMessage().endsWith("..."));
        assertEquals(ErrorNotificationAiService.MAX_TITLE_LENGTH, oversized.getTitle().length());
        assertTrue(oversized.getTitle().endsWith("..."));

        NotificationEntity nullMsg = captor.getAllValues().get(1);
        assertEquals("Alert triggered", nullMsg.getMessage());
    }

    @Test
    void deliver_rejectsNullContextAndWritesNothing() {
        assertThrows(IllegalArgumentException.class, () -> channel.deliver("Orphan message", policy, null));
        verify(notificationRepository, never()).save(any());
    }
}

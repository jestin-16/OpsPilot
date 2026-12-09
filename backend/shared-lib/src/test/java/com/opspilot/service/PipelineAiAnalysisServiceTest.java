package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.PipelineRunRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PipelineAiAnalysisServiceTest {

    @Mock private PipelineRunRepository pipelineRunRepository;
    @Mock private NotificationRepository notificationRepository;
    @Mock private IncidentRepository incidentRepository;

    @InjectMocks private PipelineAiAnalysisService service;

    private Project project;

    @BeforeEach
    void setUp() {
        // Point AI URL to an unreachable local port so deterministic fallback is exercised cleanly in unit tests.
        ReflectionTestUtils.setField(service, "aiServiceUrl", "");
        User owner = new User("Jestin", "jestin@opspilot.io", "hash", java.util.Set.of());
        owner.setId(1L);
        project = new Project("OpsPilot", "Main platform", "https://github.com/o/opspilot", owner, "Active");
        project.setId(10L);
    }

    @Test
    void failedPipelineRunIsMappedToAiExplanationAndNotification() {
        PipelineRunEntity run = new PipelineRunEntity(
                project, "workflow_run", "feature/git-ai", "abcdef123456",
                "fix: auth check", "jestin", "FAILED"
        );
        run.setRunId(77L);
        run.setWorkflowName("CI Build & Test");
        run.setBuildLogs("##[error]Tests failed: expected: <200> but was: <401>\nProcess completed with exit code 1.");

        when(pipelineRunRepository.save(any())).thenAnswer(i -> i.getArgument(0));
        when(notificationRepository.existsByPipelineRunIdAndType(77L, PipelineAiAnalysisService.NOTIFICATION_TYPE_AI_DIAGNOSIS))
                .thenReturn(false);
        when(incidentRepository.findByProject_IdOrderByCreatedAtDesc(10L)).thenReturn(List.of());

        PipelineRunEntity analyzed = service.analyzeAndNotify(run);

        assertEquals("TEST_FAILURE", analyzed.getAiErrorCategory());
        assertNotNull(analyzed.getAiRootCause());
        assertTrue(analyzed.getAiRootCause().contains("feature/git-ai"));
        assertNotNull(analyzed.getAiRemediation());
        assertTrue(analyzed.getAiRemediation().contains("1."));
        assertNotNull(analyzed.getAiAnalyzedAt());

        ArgumentCaptor<NotificationEntity> notifCap = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(notifCap.capture());
        NotificationEntity notif = notifCap.getValue();
        assertEquals(PipelineAiAnalysisService.NOTIFICATION_TYPE_AI_DIAGNOSIS, notif.getType());
        assertEquals(77L, notif.getPipelineRunId());
        assertEquals(10L, notif.getProjectId());
        assertEquals("GITHUB_ACTIONS", notif.getSourceType());
        assertTrue(notif.getTitle().contains("TEST_FAILURE"));
        assertEquals(analyzed.getAiRootCause(), notif.getAiExplanation());
        assertEquals(analyzed.getAiRemediation(), notif.getAiRemediation());
    }

    @Test
    void doesNotDuplicateNotificationWhenAlreadyAnalyzedAndNotified() {
        PipelineRunEntity run = new PipelineRunEntity(
                project, "workflow_run", "main", "1234567",
                "chore: build", "jestin", "FAILED"
        );
        run.setRunId(88L);
        run.setAiErrorCategory("BUILD_COMPILE_ERROR");
        run.setAiRootCause("Compilation failed");
        run.setAiRemediation("1. Fix syntax");

        when(notificationRepository.existsByPipelineRunIdAndType(88L, PipelineAiAnalysisService.NOTIFICATION_TYPE_AI_DIAGNOSIS))
                .thenReturn(true);

        service.analyzeAndNotify(run, false);

        verify(notificationRepository, never()).save(any());
        verify(pipelineRunRepository, never()).save(any());
    }
}

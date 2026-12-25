package com.opspilot.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.CommitLogEntity;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.PullRequestLogEntity;
import com.opspilot.entity.User;
import com.opspilot.messaging.EventPublisher;
import com.opspilot.repository.CommitLogRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.repository.PullRequestLogRepository;
import com.opspilot.service.PipelineAiAnalysisService;
import com.opspilot.util.WebhookSignature;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** /api/webhooks/github and /gitlab ownership, auth, outcome classification and scoped run deduplication tests. */
class GitHubWebhookAuthTest {

    private static final String BODY = "{\"ref\":\"refs/heads/main\",\"repository\":{\"name\":\"payment-engine\"}}";

    private WebhookController controller;
    private MockMvc mvc;
    private PipelineRunRepository pipelineRunRepository;
    private ProjectRepository projectRepository;
    private LogRepository logRepository;
    private NotificationRepository notificationRepository;
    private CommitLogRepository commitLogRepository;
    private PullRequestLogRepository pullRequestLogRepository;
    private PipelineAiAnalysisService pipelineAiAnalysisService;
    private EventPublisher eventPublisher;

    @BeforeEach
    void setUp() {
        controller = new WebhookController(); // no repositories by default for strict auth-only tests
        mvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    private void wireMocks() {
        pipelineRunRepository = mock(PipelineRunRepository.class);
        projectRepository = mock(ProjectRepository.class);
        logRepository = mock(LogRepository.class);
        notificationRepository = mock(NotificationRepository.class);
        commitLogRepository = mock(CommitLogRepository.class);
        pullRequestLogRepository = mock(PullRequestLogRepository.class);
        pipelineAiAnalysisService = mock(PipelineAiAnalysisService.class);
        eventPublisher = mock(EventPublisher.class);

        AtomicLong runSeq = new AtomicLong(100);
        when(pipelineRunRepository.save(any(PipelineRunEntity.class))).thenAnswer(inv -> {
            PipelineRunEntity r = inv.getArgument(0);
            if (r.getRunId() == null) r.setRunId(runSeq.incrementAndGet());
            return r;
        });
        when(pipelineAiAnalysisService.analyzeAndNotify(any(PipelineRunEntity.class))).thenAnswer(inv -> {
            PipelineRunEntity r = inv.getArgument(0);
            r.setAiRootCause("Diagnosed failure");
            return r;
        });

        ReflectionTestUtils.setField(controller, "pipelineRunRepository", pipelineRunRepository);
        ReflectionTestUtils.setField(controller, "projectRepository", projectRepository);
        ReflectionTestUtils.setField(controller, "logRepository", logRepository);
        ReflectionTestUtils.setField(controller, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(controller, "commitLogRepository", commitLogRepository);
        ReflectionTestUtils.setField(controller, "pullRequestLogRepository", pullRequestLogRepository);
        ReflectionTestUtils.setField(controller, "pipelineAiAnalysisService", pipelineAiAnalysisService);
        ReflectionTestUtils.setField(controller, "eventPublisher", eventPublisher);
        ReflectionTestUtils.setField(controller, "objectMapper", new ObjectMapper());
        ReflectionTestUtils.setField(controller, "githubWebhookSecret", "gh-secret");
        ReflectionTestUtils.setField(controller, "gitlabWebhookSecret", "gl-secret");
    }

    private Project project(long id, String ownerId, String repoUrl, String githubRepoName) {
        User owner = new User();
        owner.setId(Long.parseLong(ownerId));
        Project p = new Project();
        p.setId(id);
        p.setProjectName("Project " + id);
        p.setOwner(owner);
        p.setRepositoryUrl(repoUrl);
        p.setGithubRepoName(githubRepoName);
        return p;
    }

    private String sign(String body) {
        return WebhookSignature.sign("gh-secret", body.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void isDisabledWhenNoSecretIsConfigured() throws Exception {
        ReflectionTestUtils.setField(controller, "githubWebhookSecret", "");

        mvc.perform(post("/api/webhooks/github").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isServiceUnavailable());
    }

    @Test
    void rejectsUnsignedAndWronglySignedDeliveries() throws Exception {
        ReflectionTestUtils.setField(controller, "githubWebhookSecret", "webhook-secret");

        mvc.perform(post("/api/webhooks/github").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/webhooks/github")
                        .header("X-Hub-Signature-256", WebhookSignature.sign("not-the-secret", BODY.getBytes(StandardCharsets.UTF_8)))
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void gitlabIsDisabledWhenNoSecretIsConfigured() throws Exception {
        ReflectionTestUtils.setField(controller, "gitlabWebhookSecret", "");

        mvc.perform(post("/api/webhooks/gitlab").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isServiceUnavailable());
    }

    @Test
    void gitlabRejectsUnsignedAndWronglySignedDeliveries() throws Exception {
        ReflectionTestUtils.setField(controller, "gitlabWebhookSecret", "webhook-secret");

        mvc.perform(post("/api/webhooks/gitlab").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/webhooks/gitlab")
                        .header("X-Gitlab-Token", "not-the-secret")
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void githubMatchesFullOwnerRepoAndNeverFallsBackToFirstSameNameProject() throws Exception {
        wireMocks();
        Project acme = project(1L, "10", "https://github.com/acme/api.git", "acme/api");
        Project beta = project(2L, "20", "https://github.com/beta/api", "beta/api");
        when(projectRepository.findByRepositoryName("api")).thenReturn(List.of(acme, beta));

        String betaPush = """
                {
                  "ref": "refs/heads/main",
                  "repository": {"name": "api", "full_name": "beta/api", "html_url": "https://github.com/beta/api"},
                  "head_commit": {"id": "abcdef123456", "message": "ship", "author": {"name": "dev"}}
                }
                """;
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "push")
                        .header("X-Hub-Signature-256", sign(betaPush))
                        .contentType(MediaType.APPLICATION_JSON).content(betaPush))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("processed"));

        ArgumentCaptor<PipelineRunEntity> runCaptor = ArgumentCaptor.forClass(PipelineRunEntity.class);
        verify(pipelineRunRepository).save(runCaptor.capture());
        assertEquals(2L, runCaptor.getValue().getProject().getId());
        assertEquals("RECEIVED", runCaptor.getValue().getStatus());
        assertEquals("https://github.com/beta/api", runCaptor.getValue().getRepoUrl());
        verify(commitLogRepository).save(any(CommitLogEntity.class));
        verify(logRepository).save(any(LogEntity.class));
        verify(notificationRepository, never()).save(any());
        verify(eventPublisher).publish(any());
        verifyNoInteractions(pipelineAiAnalysisService);

        reset(pipelineRunRepository, commitLogRepository, logRepository, notificationRepository, eventPublisher);
        String strangerPush = """
                {
                  "ref": "refs/heads/main",
                  "repository": {"name": "api", "full_name": "stranger/api", "html_url": "https://github.com/stranger/api"}
                }
                """;
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "push")
                        .header("X-Hub-Signature-256", sign(strangerPush))
                        .contentType(MediaType.APPLICATION_JSON).content(strangerPush))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ignored"))
                .andExpect(jsonPath("$.reason").value("unmatched_repository"));

        String shortOnly = "{\"ref\":\"refs/heads/main\",\"repository\":{\"name\":\"api\"}}";
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "push")
                        .header("X-Hub-Signature-256", sign(shortOnly))
                        .contentType(MediaType.APPLICATION_JSON).content(shortOnly))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ignored"))
                .andExpect(jsonPath("$.reason").value("ambiguous_repository"));

        verifyNoInteractions(pipelineRunRepository, commitLogRepository, logRepository, notificationRepository, eventPublisher);
    }

    @Test
    void githubPullRequestMatchesFullRepoAndScopesSavedPrAndNotice() throws Exception {
        wireMocks();
        Project acme = project(1L, "10", "https://github.com/acme/web", "acme/web");
        when(projectRepository.findByRepositoryName("web")).thenReturn(List.of(acme));
        when(pullRequestLogRepository.findByProject_IdAndPrNumber(1L, 12)).thenReturn(Optional.empty());

        String prBody = """
                {
                  "action": "opened",
                  "repository": {"name": "web", "full_name": "acme/web", "html_url": "https://github.com/acme/web"},
                  "pull_request": {
                    "number": 12,
                    "title": "Fix race",
                    "state": "open",
                    "merged": false,
                    "user": {"login": "alice"},
                    "head": {"ref": "fix/race", "sha": "111222"},
                    "base": {"ref": "main"},
                    "html_url": "https://github.com/acme/web/pull/12"
                  }
                }
                """;
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "pull_request")
                        .header("X-Hub-Signature-256", sign(prBody))
                        .contentType(MediaType.APPLICATION_JSON).content(prBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("processed"))
                .andExpect(jsonPath("$.state").value("OPEN"));

        ArgumentCaptor<PullRequestLogEntity> prCaptor = ArgumentCaptor.forClass(PullRequestLogEntity.class);
        verify(pullRequestLogRepository).save(prCaptor.capture());
        assertEquals(1L, prCaptor.getValue().getProject().getId());
        ArgumentCaptor<NotificationEntity> notifCaptor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(notifCaptor.capture());
        assertEquals(1L, notifCaptor.getValue().getProjectId());
        assertEquals("PULL_REQUEST", notifCaptor.getValue().getSourceType());
        verifyNoInteractions(pipelineAiAnalysisService);
    }

    @ParameterizedTest(name = "GitHub status={0}, conclusion={1} -> {2}, diagnose={3}")
    @CsvSource({
            "completed, success, SUCCESS, false",
            "completed, failure, FAILED, true",
            "completed, startup_failure, FAILED, true",
            "completed, timed_out, TIMED_OUT, true",
            "completed, cancelled, CANCELED, false",
            "completed, stale, CANCELED, false",
            "completed, skipped, SKIPPED, false",
            "completed, neutral, NEUTRAL, false",
            "completed, action_required, PENDING, false",
            "completed, mystery, UNKNOWN, false",
            "queued, '', PENDING, false",
            "in_progress, '', IN_PROGRESS, false"
    })
    void githubWorkflowRunClassifiesOutcomesAndDiagnosesOnlyObservedFailures(
            String ghStatus, String conclusion, String expectedStatus, boolean expectDiagnosis) throws Exception {
        wireMocks();
        Project acme = project(1L, "10", "https://github.com/acme/api", "acme/api");
        when(projectRepository.findByRepositoryName("api")).thenReturn(List.of(acme));

        String body = """
                {
                  "repository": {"name": "api", "full_name": "acme/api", "html_url": "https://github.com/acme/api"},
                  "workflow_run": {
                    "id": 777,
                    "name": "CI",
                    "head_branch": "main",
                    "head_sha": "abc123",
                    "status": "%s",
                    "conclusion": "%s",
                    "html_url": "https://github.com/acme/api/actions/runs/777"
                  }
                }
                """.formatted(ghStatus, conclusion);

        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "workflow_run")
                        .header("X-Hub-Signature-256", sign(body))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.runStatus").value(expectedStatus));

        if (expectDiagnosis) {
            verify(pipelineAiAnalysisService, times(1)).analyzeAndNotify(any(PipelineRunEntity.class));
        } else {
            verifyNoInteractions(pipelineAiAnalysisService);
        }
    }

    @Test
    void matchingExternalRunIdsAcrossProjectsAndRedeliveryStayIsolatedAndSkipDuplicateDiagnosis() throws Exception {
        wireMocks();
        Project projA = project(1L, "10", "https://github.com/acme/svc", "acme/svc");
        Project projB = project(2L, "20", "https://github.com/other/svc", "other/svc");
        when(projectRepository.findByRepositoryName("svc")).thenReturn(List.of(projA, projB));

        PipelineRunEntity existingA = new PipelineRunEntity(projA, "workflow_run", "main", "sha-a", "msg", "bot", "FAILED");
        existingA.setRunId(50L);
        existingA.setExternalRunId("999");
        existingA.setRepoUrl("https://github.com/acme/svc");
        existingA.setAiRootCause("Already diagnosed");
        when(pipelineRunRepository.findFirstByProject_IdAndEventTypeAndRepoUrlAndExternalRunIdOrderByRunIdDesc(
                1L, "workflow_run", "https://github.com/acme/svc", "999")).thenReturn(Optional.of(existingA));
        when(pipelineRunRepository.findFirstByProject_IdAndEventTypeAndRepoUrlAndExternalRunIdOrderByRunIdDesc(
                2L, "workflow_run", "https://github.com/other/svc", "999")).thenReturn(Optional.empty());

        String bodyA = """
                {
                  "repository": {"name": "svc", "full_name": "acme/svc", "html_url": "https://github.com/acme/svc"},
                  "workflow_run": {"id": 999, "name": "CI", "status": "completed", "conclusion": "failure"}
                }
                """;
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "workflow_run")
                        .header("X-Hub-Signature-256", sign(bodyA))
                        .contentType(MediaType.APPLICATION_JSON).content(bodyA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.runId").value(50));
        verifyNoInteractions(pipelineAiAnalysisService);

        String bodyB = """
                {
                  "repository": {"name": "svc", "full_name": "other/svc", "html_url": "https://github.com/other/svc"},
                  "workflow_run": {"id": 999, "name": "CI", "status": "completed", "conclusion": "failure"}
                }
                """;
        mvc.perform(post("/api/webhooks/github")
                        .header("X-GitHub-Event", "workflow_run")
                        .header("X-Hub-Signature-256", sign(bodyB))
                        .contentType(MediaType.APPLICATION_JSON).content(bodyB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.runId").value(101));

        verify(pipelineRunRepository, never()).findByExternalRunId(any());
        verify(pipelineAiAnalysisService, times(1)).analyzeAndNotify(argThat(r -> r.getProject().getId().equals(2L)));
    }

    @ParameterizedTest(name = "GitLab pipeline status={0} -> {1}, diagnose={2}")
    @CsvSource({
            "success, SUCCESS, false",
            "failed, FAILED, true",
            "canceled, CANCELED, false",
            "skipped, SKIPPED, false",
            "manual, NEUTRAL, false",
            "pending, PENDING, false",
            "running, IN_PROGRESS, false",
            "weird_state, UNKNOWN, false"
    })
    void gitlabPipelineClassifiesOutcomesAndUsesFullNamespaceOwnership(
            String rawStatus, String expectedStatus, boolean expectDiagnosis) throws Exception {
        wireMocks();
        Project acme = project(1L, "10", "https://gitlab.com/acme/payments", null);
        Project other = project(2L, "20", "https://gitlab.com/other/payments", null);
        when(projectRepository.findByRepositoryName("payments")).thenReturn(List.of(acme, other));

        String glBody = """
                {
                  "object_kind": "pipeline",
                  "object_attributes": {
                    "id": 444,
                    "ref": "main",
                    "sha": "deadbeef",
                    "status": "%s",
                    "duration": 18,
                    "url": "https://gitlab.com/other/payments/-/pipelines/444"
                  },
                  "project": {
                    "name": "payments",
                    "path_with_namespace": "other/payments",
                    "web_url": "https://gitlab.com/other/payments"
                  },
                  "commit": {"message": "fix billing", "author": {"name": "bob"}}
                }
                """.formatted(rawStatus);

        mvc.perform(post("/api/webhooks/gitlab")
                        .header("X-Gitlab-Event", "Pipeline Hook")
                        .header("X-Gitlab-Token", "gl-secret")
                        .contentType(MediaType.APPLICATION_JSON).content(glBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.eventType").value("gitlab_pipeline"))
                .andExpect(jsonPath("$.runStatus").value(expectedStatus));

        ArgumentCaptor<PipelineRunEntity> captor = ArgumentCaptor.forClass(PipelineRunEntity.class);
        verify(pipelineRunRepository).save(captor.capture());
        assertEquals(2L, captor.getValue().getProject().getId());
        assertEquals("https://gitlab.com/other/payments", captor.getValue().getRepoUrl());
        assertEquals(18000L, captor.getValue().getDurationMs());

        if (expectDiagnosis) {
            verify(pipelineAiAnalysisService, times(1)).analyzeAndNotify(any(PipelineRunEntity.class));
        } else {
            verifyNoInteractions(pipelineAiAnalysisService);
        }
    }

    @Test
    void gitlabPushIgnoresCrossHostMismatchAndPreservesValidMatchedPush() throws Exception {
        wireMocks();
        Project githubOnly = project(1L, "10", "https://github.com/acme/svc", null);
        when(projectRepository.findByRepositoryName("svc")).thenReturn(List.of(githubOnly));

        String glMismatch = """
                {
                  "object_kind": "push",
                  "ref": "refs/heads/main",
                  "project": {
                    "name": "svc",
                    "path_with_namespace": "acme/svc",
                    "web_url": "https://gitlab.com/acme/svc"
                  },
                  "checkout_sha": "1234567890",
                  "user_name": "bob"
                }
                """;
        mvc.perform(post("/api/webhooks/gitlab")
                        .header("X-Gitlab-Event", "Push Hook")
                        .header("X-Gitlab-Token", "gl-secret")
                        .contentType(MediaType.APPLICATION_JSON).content(glMismatch))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ignored"))
                .andExpect(jsonPath("$.reason").value("unmatched_repository"));
        verifyNoInteractions(pipelineRunRepository, commitLogRepository, logRepository, notificationRepository, eventPublisher);

        Project gitlabMatch = project(2L, "20", "https://gitlab.com/acme/svc.git", null);
        when(projectRepository.findByRepositoryName("svc")).thenReturn(List.of(githubOnly, gitlabMatch));

        mvc.perform(post("/api/webhooks/gitlab")
                        .header("X-Gitlab-Event", "Push Hook")
                        .header("X-Gitlab-Token", "gl-secret")
                        .contentType(MediaType.APPLICATION_JSON).content(glMismatch))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("processed"));

        verify(pipelineRunRepository).save(argThat(r -> r.getProject().getId().equals(2L) && "RECEIVED".equals(r.getStatus())));
        verify(commitLogRepository).save(argThat(c -> c.getProject().getId().equals(2L)));
        verify(logRepository).save(argThat(l -> l.getProject().getId().equals(2L)));
        verify(notificationRepository, never()).save(any());
    }
}
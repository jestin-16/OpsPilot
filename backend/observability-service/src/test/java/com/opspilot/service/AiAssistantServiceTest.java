package com.opspilot.service;

import com.opspilot.dto.AiDiagnosisResponse;
import com.opspilot.dto.AiQueryRequest;
import com.opspilot.entity.Deployment;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.projectlogs.ProjectAccess;
import com.opspilot.repository.DeploymentRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class AiAssistantServiceTest {

    private static final LocalDateTime DEPLOYED_AT = LocalDateTime.of(2026, 10, 1, 12, 0);

    private final DeploymentRepository deployments = mock(DeploymentRepository.class);
    private final LogRepository logs = mock(LogRepository.class);
    private final ProjectRepository projects = mock(ProjectRepository.class);
    private final AiAssistantService service = new AiAssistantService();

    private User owner;
    private User stranger;
    private Deployment deployment;

    @Test
    void offlineClassificationPreservesOrderWithoutClaimingHealth() {
        Map<String, Object> unknown = Map.of("category", "UNCLASSIFIED", "severity", "UNKNOWN", "confidence", 0.0);
        assertEquals(unknown, service.classify("FATAL crash"));
        assertEquals(List.of(unknown, unknown), service.classifyBatch(List.of("error", "ok")).get("results"));
        assertEquals(0, service.getAiHealth().get("classes"));
        assertThrows(IllegalArgumentException.class, () ->
                service.classifyBatch(java.util.Collections.nCopies(101, "error")));
    }

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(service, "deploymentRepository", deployments);
        ReflectionTestUtils.setField(service, "logRepository", logs);
        ReflectionTestUtils.setField(service, "projectAccess", new ProjectAccess(projects));
        ReflectionTestUtils.setField(service, "aiServiceUrl", "");

        owner = user(1L, "DEVELOPER");
        stranger = user(2L, "DEVELOPER");

        Project project = new Project("payments", "", null, owner, "ACTIVE");
        project.setId(10L);
        deployment = new Deployment(project, owner, "v2.8", "staging", "SUCCESS");
        deployment.setId(5L);
        deployment.setDeployedAt(DEPLOYED_AT);

        when(deployments.findById(5L)).thenReturn(Optional.of(deployment));
        when(projects.findById(10L)).thenReturn(Optional.of(project));
        when(logs.findProjectLogsBetween(anyLong(), any(), any(), anyBoolean(), any(Pageable.class))).thenReturn(List.of());
    }

    private static User user(long id, String role) {
        User user = new User("u" + id, "u" + id + "@example.com", "hash", Set.of(new Role(role, role)));
        user.setId(id);
        return user;
    }

    @Test
    void refusesToDiagnoseAnotherUsersDeployment() {
        assertThrows(ForbiddenException.class,
                () -> service.diagnose(new AiQueryRequest("why did #5 fail?", null), stranger));

        verify(logs, never()).findProjectLogsBetween(anyLong(), any(), any(), anyBoolean(), any(Pageable.class));
    }

    @Test
    void readsOnlyTheProjectsLogsInTheWindowAndNeverTheWholeTable() {
        service.diagnose(new AiQueryRequest("check", 5L), owner);

        verify(logs).findProjectLogsBetween(eq(10L), eq(DEPLOYED_AT.minusMinutes(10)), eq(DEPLOYED_AT.plusMinutes(10)),
                eq(true), any(Pageable.class));
        verify(logs, never()).findAllByOrderByTimestampDesc();
        verify(deployments, never()).findAll();
    }

    @Test
    void reportsErrorsAsARuleBasedMatchWithoutAnInventedConfidence() {
        LogEntity error = new LogEntity(deployment, "checkout", "ERROR", "TimeoutError");
        when(logs.findProjectLogsBetween(eq(10L), any(), any(), eq(true), any(Pageable.class))).thenReturn(List.of(error));

        AiDiagnosisResponse response = service.diagnose(new AiQueryRequest("check", 5L), owner);

        assertTrue(response.getConfidence().startsWith("Rule-based: 1 error/warning log(s)"));
        assertFalse(response.getConfidence().contains("%"));
        assertEquals(1, response.getCorrelatedLogs().size());
    }
    @Test
    void incidentNumbersAndExitCodesDoNotSelectDeploymentIds() {
        var database = new org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder()
                .generateUniqueName(true).setType(org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType.H2).build();
        try {
            var db = new org.springframework.jdbc.core.JdbcTemplate(database);
            ReflectionTestUtils.setField(service,"db",db);
            db.execute("create table incidents(id bigint, project_id bigint, severity varchar, status varchar)");
            db.execute("insert into incidents values(5,10,'HIGH','OPEN')");
            db.execute("create table incident_investigations(id bigint, incident_id bigint, project_id bigint, finding varchar, evidence varchar)");
            db.execute("insert into incident_investigations values(1,5,10,'Memory pressure','OOMKilled'), (2,5,11,'private','private')");
            var request = new AiQueryRequest("Review incident #5, exit code 137",null);
            assertThrows(ForbiddenException.class, () -> service.diagnose(request,stranger));
            var response = service.diagnose(request,owner);
            assertEquals(5L,response.getIncidentId());
            assertEquals(10L,response.getProjectId());
            assertTrue(response.getSummary().contains("OOMKilled"));
            assertFalse(response.getSummary().contains("private"));
            service.diagnose(new AiQueryRequest("Explain exit code 137", null),owner);
            verify(deployments,never()).findById(anyLong());
            verify(deployments,never()).findFirstByProject_OwnerOrderByDeployedAtDesc(any());
        } finally {
            database.shutdown();
        }
    }

    @Test
    void projectCpuAndMemoryQueryScopesPrometheusAndDistinguishesUnavailableFromZero() {
        EmbeddedDatabase database = createProjectSchema();
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            PrometheusService prom = mock(PrometheusService.class);
            ReflectionTestUtils.setField(service, "db", db);
            ReflectionTestUtils.setField(service, "prometheusService", prom);

            db.execute("insert into integrations(id, project_id, provider, status, configuration) values(1, 10, 'KUBERNETES', 'CONNECTED', '{\"namespace\":\"payments\"}')");
            db.execute("insert into deployments(id, project_id, status, source, deployed_at) values(5, 10, 'SUCCESS', 'MANUAL', current_timestamp)");
            db.execute("insert into containers(container_id, deployment_id) values(1, 5)");
            db.execute("insert into pods(pod_id, container_id, pod_name, namespace, pod_status, cpu_usage, memory_usage) values(1, 1, 'payments-web-1', 'payments', 'Running', '150m', '256Mi')");

            assertThrows(ForbiddenException.class,
                    () -> service.diagnose(new AiQueryRequest("How is CPU and memory for project #10?", null), stranger));
            verifyNoInteractions(prom);

            when(prom.query(anyString())).thenAnswer(inv -> {
                String q = inv.getArgument(0);
                if (q.contains("node_cpu_seconds_total")) return OptionalDouble.of(38.5);
                if (q.contains("node_memory_MemAvailable_bytes")) return OptionalDouble.of(64.2);
                return OptionalDouble.empty();
            });

            AiDiagnosisResponse live = service.diagnose(
                    new AiQueryRequest("How is CPU and memory for project #10?", null), owner);
            assertEquals(10L, live.getProjectId());
            assertTrue(live.getSummary().contains("38.5%"));
            assertTrue(live.getSummary().contains("64.2%"));
            assertTrue(live.getLinks().stream().anyMatch(l -> l.path().equals("/monitoring")));
            assertTrue(live.getLinks().stream().anyMatch(l -> l.path().equals("/operations?project=10")));

            ArgumentCaptor<String> queryCaptor = ArgumentCaptor.forClass(String.class);
            verify(prom, atLeastOnce()).query(queryCaptor.capture());
            assertTrue(queryCaptor.getAllValues().stream().allMatch(q -> q.contains("project=\"10\"")));
            assertTrue(queryCaptor.getAllValues().stream().noneMatch(q -> q.contains("namespace=")));

            // Reachable Prometheus with empty project samples must NOT report 0% or fall back to namespace queries.
            when(prom.query(anyString())).thenReturn(OptionalDouble.empty());
            when(prom.isAvailable()).thenReturn(true);

            AiDiagnosisResponse emptySamples = service.diagnose(
                    new AiQueryRequest("How is CPU and memory for project #10?", null), owner);
            assertTrue(emptySamples.getSummary().contains("no matching project-scoped samples"));
            assertTrue(emptySamples.getSummary().contains("not 0%"));
            assertFalse(emptySamples.getSummary().contains(": 0.0%"));
            assertTrue(emptySamples.getSummary().contains("Recorded pod (DB)"));
            assertTrue(emptySamples.getSummary().contains("150m"));

            // Disabled/unreachable Prometheus reports unavailable explicitly without leaking getLastError or query text.
            when(prom.isAvailable()).thenReturn(false);
            AiDiagnosisResponse unavailable = service.diagnose(
                    new AiQueryRequest("How is CPU and memory for project #10?", null), owner);
            assertTrue(unavailable.getSummary().contains("unavailable (Prometheus unreachable or disabled)"));
            assertFalse(unavailable.getSummary().contains("node_cpu_seconds_total"));
            verify(prom, never()).getLastError();
        } finally {
            database.shutdown();
        }
    }

    @Test
    void projectPodPhasesUseStrictProjectLabelValidationAndExcludeOtherProjectInSameNamespace() {
        EmbeddedDatabase database = createProjectSchema();
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            PrometheusService prom = mock(PrometheusService.class);
            ReflectionTestUtils.setField(service, "db", db);
            ReflectionTestUtils.setField(service, "prometheusService", prom);

            Project unmappedProject = new Project("unmapped", "", null, owner, "ACTIVE");
            unmappedProject.setId(12L);
            when(projects.findById(12L)).thenReturn(Optional.of(unmappedProject));

            // Both projects share the same namespace in user-configurable integrations and recorded pods.
            db.execute("insert into integrations(id, project_id, provider, status, configuration) values(1, 10, 'KUBERNETES', 'CONNECTED', '{\"namespace\":\"shared-ns\"}')");
            db.execute("insert into integrations(id, project_id, provider, status, configuration) values(2, 11, 'KUBERNETES', 'CONNECTED', '{\"namespace\":\"shared-ns\"}')");
            db.execute("insert into deployments(id, project_id, status, source, deployed_at) values(5, 10, 'SUCCESS', 'MANUAL', current_timestamp)");
            db.execute("insert into deployments(id, project_id, status, source, deployed_at) values(6, 11, 'SUCCESS', 'MANUAL', current_timestamp)");
            db.execute("insert into containers(container_id, deployment_id) values(1, 5), (2, 6)");
            db.execute("insert into pods(pod_id, container_id, pod_name, namespace, pod_status, cpu_usage, memory_usage) values(1, 1, 'payments-db-pod', 'shared-ns', 'Running', '100m', '128Mi')");
            db.execute("insert into pods(pod_id, container_id, pod_name, namespace, pod_status, cpu_usage, memory_usage) values(2, 2, 'billing-db-pod', 'shared-ns', 'Failed', '50m', '64Mi')");

            when(prom.isAvailable()).thenReturn(true);
            when(prom.queryVector("kube_pod_status_phase{project=\"10\"} == 1")).thenReturn(List.of(
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "payments-api-1", "phase", "Failed"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "payments-api-1", "phase", "Failed"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "payments-worker-1", "phase", "Running"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "payments-init-1", "phase", "Pending"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "payments-stale-1", "phase", "Unknown"), 0.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "", "pod", "blank-ns-pod", "phase", "Failed"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", " ", "phase", "Failed"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "10", "namespace", "shared-ns", "pod", "blank-phase-pod", "phase", " "), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("project", "11", "namespace", "shared-ns", "pod", "billing-secret-pod", "phase", "Failed"), 1.0),
                    new PrometheusService.PrometheusResult(Map.of("namespace", "shared-ns", "pod", "unlabeled-pod", "phase", "Failed"), 1.0)
            ));

            assertThrows(ForbiddenException.class,
                    () -> service.diagnose(new AiQueryRequest("Which pods are unhealthy in project #10?", null), stranger));
            verifyNoInteractions(prom);

            AiDiagnosisResponse scoped = service.diagnose(
                    new AiQueryRequest("Which pods are unhealthy in project #10?", null), owner);
            assertEquals(10L, scoped.getProjectId());
            assertTrue(scoped.getSummary().contains("3 pod(s) observed"));
            assertTrue(scoped.getSummary().contains("2 in Failed/Pending/Unknown phase"));
            assertTrue(scoped.getSummary().contains("Running phase does not confirm container readiness"));
            assertTrue(scoped.getSummary().contains("shared-ns/payments-api-1"));
            assertTrue(scoped.getSummary().contains("shared-ns/payments-init-1"));
            assertTrue(scoped.getSummary().contains("Recorded pod (DB) `shared-ns/payments-db-pod`"));
            assertFalse(scoped.getSummary().contains("billing-secret-pod"));
            assertFalse(scoped.getSummary().contains("billing-db-pod"));
            assertFalse(scoped.getSummary().contains("unlabeled-pod"));
            assertFalse(scoped.getSummary().contains("payments-stale-1"));
            assertFalse(scoped.getSummary().contains("blank-ns-pod"));
            assertFalse(scoped.getSummary().contains("blank-phase-pod"));
            assertFalse(scoped.getSummary().contains("kube_pod_status_phase"));
            assertTrue(scoped.getLinks().stream().anyMatch(l -> l.path().equals("/kubernetes")));
            assertTrue(scoped.getLinks().stream().anyMatch(l -> l.path().equals("/kubernetes/logs")));
            verify(prom, never()).getLastError();

            // Unhealthy pod phase list is capped when many pods are failing.
            List<PrometheusService.PrometheusResult> manyUnhealthy = new ArrayList<>();
            for (int i = 1; i <= 10; i++) {
                manyUnhealthy.add(new PrometheusService.PrometheusResult(
                        Map.of("project", "10", "namespace", "shared-ns", "pod", "fail-pod-" + i, "phase", "Unknown"), 1.0));
            }
            when(prom.queryVector("kube_pod_status_phase{project=\"10\"} == 1")).thenReturn(manyUnhealthy);
            AiDiagnosisResponse capped = service.diagnose(
                    new AiQueryRequest("Which pods are unhealthy in project #10?", null), owner);
            assertTrue(capped.getSummary().contains("10 pod(s) observed (10 in Failed/Pending/Unknown phase"));
            assertTrue(capped.getSummary().contains("... and 2 more pod(s) in Failed/Pending/Unknown phase."));

            // Project with missing pod phase metrics reports unavailable explicitly.
            when(prom.queryVector("kube_pod_status_phase{project=\"12\"} == 1")).thenReturn(List.of());
            AiDiagnosisResponse missing = service.diagnose(
                    new AiQueryRequest("Which pods are unhealthy in project #12?", null), owner);
            assertTrue(missing.getSummary().contains("unavailable (no matching project-scoped pod phase metrics)"));
            assertFalse(missing.getSummary().contains("billing-secret-pod"));
        } finally {
            database.shutdown();
        }
    }

    @Test
    void pipelineQueryAuthorizesExactProjectIncludingCrossProjectAndRedactsSecrets() {
        PipelineRunRepository pipelineRepo = mock(PipelineRunRepository.class);
        ReflectionTestUtils.setField(service, "pipelineRunRepository", pipelineRepo);

        Project project10 = projects.findById(10L).orElseThrow();
        PipelineRunEntity run7 = new PipelineRunEntity(
                project10, "workflow_run", "main", "abcdef1234567", "Fix auth", "dev", "FAILED");
        run7.setRunId(7L);
        run7.setExitCode(1);
        run7.setWorkflowName("CI Build");
        run7.setRepoUrl("https://x-access-token:ghp_urlSecretToken999@github.com/acme/payments.git");
        run7.setBuildLogs("""
                2026-12-16T10:00:00Z Authorization: Bearer super_secret_bearer_token_123
                2026-12-16T10:00:01Z Exporting GITHUB_TOKEN=ghp_buildLogSecretValue123456
                2026-12-16T10:00:02Z password=myDbPassword99
                2026-12-16T10:00:03Z ERROR: AssertionError: expected 200 but got 500
                """);
        when(pipelineRepo.findById(7L)).thenReturn(Optional.of(run7));

        PipelineRunEntity crossProjectRun8 = new PipelineRunEntity(
                null, "workflow_run", "release", "1234567890abc", "Release job", "ci", "FAILED");
        crossProjectRun8.setRunId(8L);
        crossProjectRun8.setExitCode(137);
        crossProjectRun8.setBuildLogs("ERROR: container OOMKilled exit code 137");
        when(pipelineRepo.findById(8L)).thenReturn(Optional.of(crossProjectRun8));

        // Cross-project unauthorized developer cannot inspect project #10 pipeline or project-less pipeline #8.
        assertThrows(ForbiddenException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #7 fail?", null), stranger));
        assertThrows(ForbiddenException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #8 fail?", null), stranger));

        // DEVOPS/ADMIN user can inspect cross-project standalone pipeline #8.
        User devops = user(3L, "DEVOPS");
        AiDiagnosisResponse crossResp = service.diagnose(new AiQueryRequest("Why did pipeline #8 fail?", null), devops);
        assertEquals(8L, crossResp.getPipelineRunId());
        assertNull(crossResp.getProjectId());
        assertTrue(crossResp.getRootCause().contains("KUBERNETES_OOM_KILLED"));
        assertTrue(crossResp.getLinks().stream().anyMatch(l -> l.path().equals("/pipelines/8")));

        // Owner gets redacted deterministic evidence when AI service is unavailable.
        AiDiagnosisResponse ownerResp = service.diagnose(new AiQueryRequest("Why did pipeline #7 fail?", null), owner);
        assertEquals(7L, ownerResp.getPipelineRunId());
        assertEquals(10L, ownerResp.getProjectId());
        assertTrue(ownerResp.getSummary().contains("AssertionError"));
        assertFalse(ownerResp.getSummary().contains("super_secret_bearer_token_123"));
        assertFalse(ownerResp.getSummary().contains("ghp_buildLogSecretValue123456"));
        assertFalse(ownerResp.getSummary().contains("ghp_urlSecretToken999"));
        assertFalse(ownerResp.getSummary().contains("myDbPassword99"));
        assertTrue(ownerResp.getSummary().contains("[REDACTED]"));
        assertTrue(ownerResp.getLinks().stream().anyMatch(l -> l.path().equals("/pipelines/7")));
        assertTrue(ownerResp.getLinks().stream().anyMatch(l -> l.path().equals("/projects/10/logs")));
    }

    @Test
    void failsClosedOnAmbiguousMultiTargetMismatchedAndUnscopedLivePrompts() {
        PrometheusService prom = mock(PrometheusService.class);
        PipelineRunRepository pipelineRepo = mock(PipelineRunRepository.class);
        ReflectionTestUtils.setField(service, "prometheusService", prom);
        ReflectionTestUtils.setField(service, "pipelineRunRepository", pipelineRepo);

        Project project10 = projects.findById(10L).orElseThrow();
        Project project11OwnedByOwner = new Project("orders", "", null, owner, "ACTIVE");
        project11OwnedByOwner.setId(11L);
        when(projects.findById(11L)).thenReturn(Optional.of(project11OwnedByOwner));

        Project project13OwnedByStranger = new Project("stranger-proj", "", null, stranger, "ACTIVE");
        project13OwnedByStranger.setId(13L);
        when(projects.findById(13L)).thenReturn(Optional.of(project13OwnedByStranger));

        PipelineRunEntity run7 = new PipelineRunEntity(project10, "workflow_run", "main", "abc1234", "msg", "dev", "FAILED");
        run7.setRunId(7L);
        when(pipelineRepo.findById(7L)).thenReturn(Optional.of(run7));

        // Ambiguous multi-target prompts fail closed before telemetry/evidence/model.
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Compare project #10 and project #11", null), owner));
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #7 and pipeline #8 fail?", null), owner));
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #7 and #8 fail?", null), owner));
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Check incident #5 and pipeline #7", null), owner));
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Diagnose deployment #6", 5L), owner));

        // Mismatched project + pipeline fails closed for authorized owner of both.
        assertThrows(IllegalArgumentException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #7 fail in project #11?", null), owner));

        // Mismatched project + pipeline where user lacks access to pipeline's actual project throws ForbiddenException.
        assertThrows(ForbiddenException.class,
                () -> service.diagnose(new AiQueryRequest("Why did pipeline #7 fail in project #13?", null), stranger));

        // Unscoped live questions never query global Prometheus or Kubernetes.
        AiDiagnosisResponse unscopedCpu = service.diagnose(new AiQueryRequest("How is CPU and memory?", null), owner);
        assertTrue(unscopedCpu.getSummary().contains("Specify a project #"));
        AiDiagnosisResponse unscopedPods = service.diagnose(new AiQueryRequest("Which pods are unhealthy?", null), owner);
        assertTrue(unscopedPods.getSummary().contains("Specify a project #"));

        verifyNoInteractions(prom);
    }

    @Test
    void chatRoutesThroughAuthorizedDiagnoseAndRejectsUnauthorizedUsers() {
        assertThrows(ForbiddenException.class, () -> service.chat("Why did #5 fail?", null, stranger));
        assertThrows(ForbiddenException.class, () -> service.chat("check", 5L, stranger));
        assertThrows(ForbiddenException.class, () -> service.chat("explain pod crash", null, null));

        Map<String, Object> allowed = service.chat("check", 5L, owner);
        assertTrue(allowed.get("reply") instanceof String && !((String) allowed.get("reply")).isBlank());
        assertFalse(((String) allowed.get("reply")).contains("kubectl get pods -A"));
        assertTrue(allowed.containsKey("model"));
        assertTrue(allowed.containsKey("inferenceTimeMs"));
    }

    @Test
    void missingLogsDoNotProduceUnsupportedHealthyConclusions() {
        AiDiagnosisResponse response = service.diagnose(new AiQueryRequest("check", 5L), owner);
        assertFalse(response.getRootCause().toLowerCase().contains("operating normally"));
        assertFalse(response.getSuggestedRemediation().toLowerCase().contains("healthy"));
        assertTrue(response.getSummary().contains("health cannot be confirmed from logs alone"));
    }

    @Test
    void groundsSloBreachesAwsCostAndRemediationHistoryScopedToAuthorizedProject() {
        EmbeddedDatabase database = createProjectSchema();
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            db.execute("create table slo_objectives(id bigint, project_id bigint, name varchar, service varchar, environment varchar, availability_target double, latency_target_ms int)");
            db.execute("create table slo_breach_attributions(id bigint, slo_id bigint, project_id bigint, breach_type varchar, observed_value double, target_value double, burn_rate double, attribution_summary varchar)");
            db.execute("create table aws_cost_snapshots(id bigint, project_id bigint, service_name varchar, amount_usd double, currency varchar)");
            db.execute("create table alert_recurrence_stats(id bigint, project_id bigint, environment varchar, service_or_resource varchar, event_type varchar, occurrence_count bigint, incident_count bigint)");
            db.execute("create table remediation_executions(id bigint, incident_id bigint, project_id bigint, action_type varchar, target_resource varchar, status varchar, approved_by_name varchar, outcome_message varchar)");
            db.execute("alter table incidents add column environment varchar");
            db.execute("alter table incidents add column blast_radius varchar");
            db.execute("alter table incidents add column blast_radius_score int");
            db.execute("create table incident_investigations(id bigint, incident_id bigint, project_id bigint, finding varchar, evidence varchar)");

            db.execute("insert into slo_objectives values(1, 10, 'Payments Availability', 'payments', 'Production', 99.9, 400)");
            db.execute("insert into slo_objectives values(2, 11, 'Secret Other SLO', 'billing', 'Production', 99.9, 400)");
            db.execute("insert into slo_breach_attributions values(1, 1, 10, 'AVAILABILITY', 98.2, 99.9, 17.0, 'Attributed to Deployment #4')");
            db.execute("insert into aws_cost_snapshots values(1, 10, 'AmazonEC2', 180.50, 'USD'), (2, 11, 'AmazonRDS', 999.00, 'USD')");
            db.execute("insert into incidents(id, project_id, severity, status, environment, blast_radius, blast_radius_score) values(5, 10, 'HIGH', 'OPEN', 'Production', 'PROJECT_WIDE', 65)");
            db.execute("insert into incident_investigations values(1, 5, 10, 'Memory spike', 'OOMKilled')");
            db.execute("insert into remediation_executions values(1, 5, 10, 'K8S_RESTART_POD', 'payments-1', 'SUCCEEDED', 'Alice', 'Deleted pod payments-1')");

            ReflectionTestUtils.setField(service, "db", db);

            AiDiagnosisResponse slo = service.diagnose(new AiQueryRequest("What is the SLO and error budget status for project #10?", null), owner);
            assertTrue(slo.getSummary().contains("Payments Availability"));
            assertTrue(slo.getSummary().contains("Attributed to Deployment #4"));
            assertFalse(slo.getSummary().contains("Secret Other SLO"));

            AiDiagnosisResponse cost = service.diagnose(new AiQueryRequest("What is our AWS billing cost for project #10?", null), owner);
            assertTrue(cost.getSummary().contains("AmazonEC2: $180.50 USD"));
            assertFalse(cost.getSummary().contains("999.00"));

            AiDiagnosisResponse inc = service.diagnose(new AiQueryRequest("Review incident #5", null), owner);
            assertTrue(inc.getSummary().contains("PROJECT_WIDE (score 65)"));
            assertTrue(inc.getSummary().contains("Remediation [K8S_RESTART_POD] on `payments-1` -> SUCCEEDED"));

            assertThrows(ForbiddenException.class,
                    () -> service.diagnose(new AiQueryRequest("What is our AWS billing cost for project #10?", null), stranger));
        } finally {
            database.shutdown();
        }
    }

    @Test
    void checkDriftEnforcesProjectAndCrossProjectAccessBeforeInspectingLogs() {
        EmbeddedDatabase database = createProjectSchema();
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            ReflectionTestUtils.setField(service, "db", db);
            db.execute("insert into logs(log_id, project_id, deployment_id, timestamp, log_level, source_service, message) " +
                    "values(1, 10, 5, current_timestamp, 'ERROR', 'payments', 'HikariPool timeout')");

            assertThrows(ForbiddenException.class, () -> service.checkDrift(10L, List.of(), stranger));
            assertThrows(ForbiddenException.class, () -> service.checkDrift(null, List.of(), stranger));

            Map<String, Object> result = service.checkDrift(10L, List.of(), owner);
            assertEquals(1, result.get("sample_count"));
            assertEquals("OFFLINE", result.get("drift_status"));
        } finally {
            database.shutdown();
        }
    }

    @Test
    void greetingAndMultiStepAgentLoopEnforceProjectRbacAndReturnActionProposals() throws Exception {
        EmbeddedDatabase database = createProjectSchema();
        com.sun.net.httpserver.HttpServer mockAi = com.sun.net.httpserver.HttpServer.create(
                new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            db.execute("create table incident_investigations(id bigint, incident_id bigint, project_id bigint, finding varchar, evidence varchar)");
            db.execute("create table remediation_executions(id bigint, incident_id bigint, project_id bigint, action_type varchar, target_resource varchar, status varchar, approved_by_name varchar, outcome_message varchar)");
            db.execute("insert into incidents(id, project_id, severity, status, created_at) values(5, 10, 'CRITICAL', 'OPEN', current_timestamp)");
            db.execute("insert into incidents(id, project_id, severity, status, created_at) values(99, 13, 'HIGH', 'OPEN', current_timestamp)");

            Project ownedProject = projects.findById(10L).orElseThrow();
            Project strangerProject = new Project("secret-proj", "", null, stranger, "ACTIVE");
            strangerProject.setId(13L);
            when(projects.findById(13L)).thenReturn(Optional.of(strangerProject));
            when(projects.findByOwner(owner)).thenReturn(List.of(ownedProject));

            ReflectionTestUtils.setField(service, "db", db);

            // 1. Offline greeting summarizes only owner's accessible projects
            AiDiagnosisResponse greeting = service.diagnose(new AiQueryRequest("hi", null), owner);
            assertTrue(greeting.getSummary().contains("Project #10 (payments)"));
            assertFalse(greeting.getSummary().contains("secret-proj"));

            // 2. Multi-step agent loop via /api/v1/ai/agent enforces RBAC on tool calls
            mockAi.createContext("/api/v1/ai/agent", exchange -> {
                String body = new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                byte[] resp;
                if (!body.contains("\"tool\":\"get_incident_details\"")) {
                    resp = """
                            {"type":"tool_call","tool":"get_incident_details","arguments":{"incidentId":99},"thought":"Checking incident 99","engineModel":"OpsPilot-HybridAgent","inferenceTimeMs":1}
                            """.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                } else {
                    resp = """
                            {"type":"final","reply":"Checked access policy for incident.","rootCause":"Access check","confidence":"Hybrid Agent","suggestedRemediation":"","engineModel":"qwen2.5:1.5b + ONNX-INT8","inferenceTimeMs":12,"proposals":[{"proposalId":"p-1","actionKind":"RUN_INVESTIGATION","title":"Run Automated Investigation","description":"Gather incident evidence","projectId":10,"incidentId":5,"payload":{"incidentId":5},"requiresApproval":true}]}
                            """.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                }
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, resp.length);
                exchange.getResponseBody().write(resp);
                exchange.close();
            });
            mockAi.start();
            ReflectionTestUtils.setField(service, "aiServiceUrl", "http://127.0.0.1:" + mockAi.getAddress().getPort());

            AiQueryRequest req = new AiQueryRequest("Check what is happening in my workspace", null);
            req.setHistory(List.of(new AiQueryRequest.HistoryItem("user", "hi")));
            AiDiagnosisResponse agentResp = service.diagnose(req, owner);

            assertEquals("qwen2.5:1.5b + ONNX-INT8", agentResp.getEngineModel());
            assertEquals(1, agentResp.getAgentSteps().size());
            assertEquals("get_incident_details", agentResp.getAgentSteps().get(0).tool());
            assertFalse(agentResp.getAgentSteps().get(0).ok());
            assertEquals(1, agentResp.getActionProposals().size());
            assertTrue(agentResp.getActionProposals().get(0).requiresApproval());
        } finally {
            mockAi.stop(0);
            database.shutdown();
        }
    }

    @Test
    void assessRiskEnforcesAccessRedactsServerEvidenceAndReportsGapsWhenOffline() throws Exception {
        EmbeddedDatabase database = createProjectSchema();
        com.sun.net.httpserver.HttpServer mockAi = com.sun.net.httpserver.HttpServer.create(
                new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        try {
            JdbcTemplate db = new JdbcTemplate(database);
            ReflectionTestUtils.setField(service, "db", db);
            db.execute("insert into incidents(id, project_id, severity, status, created_at) values(1, 10, 'HIGH', 'OPEN', current_timestamp)");
            db.execute("insert into alerts(id, project_id, event_type, severity, resource, message, status, created_at) values(1, 10, 'HIGH_CPU', 'HIGH', 'api', 'cpu high', 'ACTIVE', current_timestamp)");
            db.execute("insert into logs(log_id, project_id, timestamp, log_level, source_service, message) values(1, 10, current_timestamp, 'ERROR', 'api', 'DB auth failed password=secret-risk-pw')");
            db.execute("insert into pipeline_runs(run_id, project_id, status, created_at) values(1, 10, 'FAILED', current_timestamp)");

            assertThrows(ForbiddenException.class, () -> service.assessRisk(Map.of("projectId", 10), stranger));
            assertThrows(IllegalArgumentException.class, () -> service.assessRisk(Map.of("projectId", "not-a-number"), owner));

            java.util.concurrent.atomic.AtomicReference<String> seenBody = new java.util.concurrent.atomic.AtomicReference<>("");
            mockAi.createContext("/api/v1/ai/assess-risk", exchange -> {
                seenBody.set(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
                byte[] resp = "{\"riskScore\":70,\"riskLevel\":\"HIGH\",\"dominantCategory\":\"AUTHENTICATION_FAILURE\",\"topSignals\":[\"1 open incident\"],\"recommendations\":[\"Check credentials\"],\"engineModel\":\"ONNX-INT8\"}"
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, resp.length);
                exchange.getResponseBody().write(resp);
                exchange.close();
            });
            mockAi.start();
            ReflectionTestUtils.setField(service, "aiServiceUrl", "http://127.0.0.1:" + mockAi.getAddress().getPort());

            Map<String, Object> online = service.assessRisk(Map.of("projectId", 10, "environment", "Production"), owner);
            assertEquals("HIGH", online.get("riskLevel"));
            assertFalse(seenBody.get().contains("secret-risk-pw"));
            assertTrue(seenBody.get().contains("\"openIncidents\":1"));
            assertTrue(seenBody.get().contains("\"activeAlerts\":1"));
            assertTrue(seenBody.get().contains("\"recentFailedPipelines\":1"));
            @SuppressWarnings("unchecked")
            Map<String, Object> meta = (Map<String, Object>) online.get("evidenceMeta");
            assertEquals("server_observed", meta.get("source"));
            assertEquals(1, meta.get("observedLogsCount"));

            // Offline AI returns UNKNOWN explicitly instead of pretending risk is low
            ReflectionTestUtils.setField(service, "aiServiceUrl", "");
            Map<String, Object> offline = service.assessRisk(Map.of("projectId", 10), owner);
            assertEquals("UNKNOWN", offline.get("riskLevel"));
            assertEquals("Offline", offline.get("engineModel"));
        } finally {
            mockAi.stop(0);
            database.shutdown();
        }
    }

    private static EmbeddedDatabase createProjectSchema() {
        EmbeddedDatabase database = new EmbeddedDatabaseBuilder()
                .generateUniqueName(true)
                .setType(EmbeddedDatabaseType.H2)
                .build();
        JdbcTemplate db = new JdbcTemplate(database);
        db.execute("create table deployments(id bigint, project_id bigint, status varchar, source varchar, deployed_at timestamp)");
        db.execute("create table incidents(id bigint, project_id bigint, severity varchar, status varchar, pipeline_run_id bigint, created_at timestamp)");
        db.execute("create table logs(log_id bigint, project_id bigint, deployment_id bigint, timestamp timestamp, log_level varchar, source_service varchar, message varchar)");
        db.execute("create table resources(id bigint, project_id bigint, provider varchar, resource_type varchar, name varchar, status varchar, metadata varchar, updated_at timestamp)");
        db.execute("create table integrations(id bigint, project_id bigint, provider varchar, status varchar, configuration varchar)");
        db.execute("create table containers(container_id bigint, deployment_id bigint)");
        db.execute("create table pods(pod_id bigint, container_id bigint, pod_name varchar, namespace varchar, pod_status varchar, cpu_usage varchar, memory_usage varchar)");
        db.execute("create table alerts(id bigint, project_id bigint, event_type varchar, severity varchar, resource varchar, message varchar, status varchar, created_at timestamp)");
        db.execute("create table pipeline_runs(run_id bigint, project_id bigint, event_type varchar, branch varchar, commit_sha varchar, commit_message varchar, author varchar, status varchar, exit_code int, build_logs varchar, duration_ms bigint, repo_url varchar, workflow_name varchar, html_url varchar, jobs_summary_json varchar, ai_error_category varchar, ai_root_cause varchar, ai_remediation varchar, created_at timestamp)");
        return database;
    }
}

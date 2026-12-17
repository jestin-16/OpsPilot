package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.impl.CicdConnector;
import com.opspilot.connector.impl.DockerConnector;
import com.opspilot.connector.impl.KubernetesConnector;
import com.opspilot.entity.*;
import com.opspilot.enums.ProviderType;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.DeploymentRepository;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class RemediationServiceTest {
    private final EmbeddedDatabase database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate db = new JdbcTemplate(database);
    private final IncidentRepository incidents = mock(IncidentRepository.class);
    private final IntegrationRepository integrations = mock(IntegrationRepository.class);
    private final DeploymentRepository deployments = mock(DeploymentRepository.class);
    private final PipelineRunRepository pipelineRuns = mock(PipelineRunRepository.class);
    private final ProjectRepository projects = mock(ProjectRepository.class);
    private RemediationService service;
    private Project project;
    private User owner;
    private Incident incident;

    @BeforeEach
    void setup() {
        db.execute("create table projects(id bigint primary key)");
        db.execute("create table users(id bigint primary key)");
        db.execute("create table incidents(id bigint primary key, project_id bigint)");
        db.execute("create table audit_logs(user_id bigint, action varchar, resource_type varchar, resource_id varchar, details varchar, timestamp timestamp)");
        db.execute("insert into projects values(1)");
        db.execute("insert into users values(10),(20)");
        db.execute("insert into incidents values(55,1)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V32__guided_remediation.sql")).execute(database);

        owner = new User();
        owner.setId(10L);
        owner.setName("Ops Owner");
        owner.setEmail("owner@example.com");

        project = new Project();
        project.setId(1L);
        project.setProjectName("checkout");
        project.setOwner(owner);
        when(projects.findById(1L)).thenReturn(Optional.of(project));

        incident = new Incident();
        incident.setId(55L);
        incident.setProject(project);
        incident.setTitle("Pod CrashLoopBackOff in checkout");
        incident.setSeverity("CRITICAL");
        incident.setStatus("OPEN");
        incident.setAffectedService("checkout");
        incident.setAffectedResources("checkout-pod-1");
        incident.setEnvironment("Production");
        when(incidents.findById(55L)).thenReturn(Optional.of(incident));
        when(incidents.save(any())).thenAnswer(inv -> inv.getArgument(0));

        service = new RemediationService(
                incidents, integrations, deployments, pipelineRuns,
                new ProjectScope(projects), db, new ObjectMapper(),
                new DockerConnector(), new KubernetesConnector(), new CicdConnector()
        );
    }

    @AfterEach
    void teardown() {
        database.shutdown();
    }

    @Test
    void requiresExplicitApprovalAndProjectPermission() {
        assertThrows(IllegalArgumentException.class, () -> service.execute(55L,
                new RemediationService.ExecuteRequest(false, "RB-K8S-RESTART", "K8S_RESTART_POD", "KUBERNETES", "checkout-pod-1", Map.of()),
                owner));

        User outsider = new User();
        outsider.setId(20L);
        assertThrows(ForbiddenException.class, () -> service.execute(55L,
                new RemediationService.ExecuteRequest(true, "RB-K8S-RESTART", "K8S_RESTART_POD", "KUBERNETES", "checkout-pod-1", Map.of()),
                outsider));

        assertThrows(IllegalArgumentException.class, () -> service.execute(55L,
                new RemediationService.ExecuteRequest(true, "RB-K8S-RESTART", "K8S_RESTART_POD", "KUBERNETES", "bad\ntarget", Map.of()),
                owner));
    }

    @Test
    void executesDockerKubernetesAndPipelineActionsWithAuditLogs() throws IOException {
        AtomicInteger dockerRestarts = new AtomicInteger();
        AtomicInteger k8sScales = new AtomicInteger();
        AtomicInteger cicdReruns = new AtomicInteger();

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/containers/json", ex -> reply(ex, 200, "[{\"Id\":\"abc123456789\",\"Names\":[\"/checkout\"],\"Image\":\"checkout:v2\",\"State\":\"running\"}]"));
        server.createContext("/containers/abc123456789/restart", ex -> {
            dockerRestarts.incrementAndGet();
            reply(ex, 204, "");
        });
        server.createContext("/apis/apps/v1/namespaces/prod/deployments/checkout/scale", ex -> {
            if ("GET".equals(ex.getRequestMethod())) {
                reply(ex, 200, "{\"spec\":{\"replicas\":1}}");
            } else {
                k8sScales.incrementAndGet();
                reply(ex, 200, "{\"spec\":{\"replicas\":3}}");
            }
        });
        server.createContext("/repos/acme/checkout/actions/runs/9001/rerun", ex -> {
            cicdReruns.incrementAndGet();
            reply(ex, 201, "{}");
        });
        server.start();
        try {
            String base = "http://127.0.0.1:" + server.getAddress().getPort();

            Integration docker = new Integration();
            docker.setId(1L);
            docker.setProject(project);
            docker.setProvider(ProviderType.DOCKER);
            docker.setName("docker-prod");
            docker.setConfiguration("{\"host\":\"" + base + "\"}");

            Integration k8s = new Integration();
            k8s.setId(2L);
            k8s.setProject(project);
            k8s.setProvider(ProviderType.KUBERNETES);
            k8s.setName("k8s-prod");
            k8s.setConfiguration("{\"apiServer\":\"" + base + "\",\"namespace\":\"prod\"}");
            k8s.setCredentialReference("{\"token\":\"test-token\"}");

            Integration cicd = new Integration();
            cicd.setId(3L);
            cicd.setProject(project);
            cicd.setProvider(ProviderType.CICD);
            cicd.setName("gh-actions");
            cicd.setConfiguration("{\"provider\":\"GITHUB_ACTIONS\",\"repo\":\"acme/checkout\",\"apiBaseUrl\":\"" + base + "\"}");
            cicd.setCredentialReference("{\"token\":\"gh-token\"}");

            when(integrations.findByProjectId(1L)).thenReturn(List.of(docker, k8s, cicd));
            when(integrations.findByProjectIdAndProvider(1L, ProviderType.DOCKER)).thenReturn(List.of(docker));
            when(integrations.findByProjectIdAndProvider(1L, ProviderType.KUBERNETES)).thenReturn(List.of(k8s));
            when(integrations.findByProjectIdAndProvider(1L, ProviderType.CICD)).thenReturn(List.of(cicd));

            var dockerExec = service.execute(55L, new RemediationService.ExecuteRequest(
                    true, "RB-DOCKER-RESTART", "DOCKER_RESTART_CONTAINER", "DOCKER", "checkout", Map.of()), owner);
            assertEquals("SUCCEEDED", dockerExec.status());
            assertEquals(1, dockerRestarts.get());

            var scaleExec = service.execute(55L, new RemediationService.ExecuteRequest(
                    true, "RB-K8S-SCALE", "K8S_SCALE_DEPLOYMENT", "KUBERNETES", "checkout", Map.of("namespace", "prod", "replicas", "3")), owner);
            assertEquals("SUCCEEDED", scaleExec.status());
            assertEquals("replicas=1", scaleExec.beforeState());
            assertEquals("replicas=3", scaleExec.afterState());
            assertEquals(1, k8sScales.get());

            var rerunExec = service.execute(55L, new RemediationService.ExecuteRequest(
                    true, "RB-PIPELINE-RERUN", "PIPELINE_RERUN", "CICD", "checkout", Map.of("externalRunId", "9001")), owner);
            assertEquals("SUCCEEDED", rerunExec.status());
            assertEquals(1, cicdReruns.get());

            assertEquals(3, db.queryForObject("select count(*) from audit_logs where action='REMEDIATION_EXECUTED'", Integer.class));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void rollsBackToLastStableDeployment() {
        Deployment bad = new Deployment(project, owner, "v2.1.0", "Production", Deployment.FAILED);
        bad.setId(200L);
        bad.setService("checkout");
        Deployment stable = new Deployment(project, owner, "v2.0.9", "Production", Deployment.SUCCEEDED);
        stable.setId(199L);
        stable.setService("checkout");

        incident.setRelatedDeployment(bad);
        when(deployments.findByProjectOrderByDeployedAtDesc(project)).thenReturn(List.of(bad, stable));
        when(deployments.save(any())).thenAnswer(inv -> {
            Deployment d = inv.getArgument(0);
            if (d.getId() == null) d.setId(201L);
            return d;
        });

        var exec = service.execute(55L, new RemediationService.ExecuteRequest(
                true, "RB-DEPLOY-ROLLBACK", "DEPLOYMENT_ROLLBACK", "DEPLOYMENT", "checkout", Map.of("environment", "Production")), owner);
        assertEquals("SUCCEEDED", exec.status());
        assertTrue(exec.afterState().contains("v2.0.9"));
        assertEquals(Deployment.INACTIVE, bad.getStatus());
    }

    private static void reply(com.sun.net.httpserver.HttpExchange exchange, int code, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(code, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}

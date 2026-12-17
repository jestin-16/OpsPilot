package com.opspilot.service;

import com.opspilot.dto.DeploymentRequest;
import com.opspilot.dto.DeploymentResponse;
import com.opspilot.entity.*;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.*;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Deployments are recorded, never simulated: no timers, containers or pods are involved. */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class DeploymentServiceTest {

    @Mock
    private DeploymentRepository deploymentRepository;
    @Mock
    private ProjectRepository projectRepository;
    @Mock
    private LogRepository logRepository;
    @Mock
    private NotificationRepository notificationRepository;
    @Mock
    private DeploymentRiskService deploymentRiskService;

    @InjectMocks
    private DeploymentService deploymentService;

    private User owner;
    private User stranger;
    private Project project;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(deploymentService, "projectScope", new ProjectScope(projectRepository));
        owner = user(1L, "Owner", "DEVELOPER");
        stranger = user(2L, "Stranger", "DEVELOPER");
        project = new Project("Payments", "", null, owner, "Active");
        project.setId(10L);
        when(projectRepository.findById(10L)).thenReturn(Optional.of(project));
        when(deploymentRepository.save(any(Deployment.class))).thenAnswer(call -> {
            Deployment d = call.getArgument(0);
            if (d.getId() == null) d.setId(100L);
            return d;
        });
    }

    private static User user(long id, String name, String role) {
        User user = new User(name, name.toLowerCase() + "@example.com", "hash", Set.of(new Role(role, role)));
        user.setId(id);
        return user;
    }

    private static DeploymentRequest request(String status) {
        DeploymentRequest request = new DeploymentRequest("v2.8.4", "production");
        request.setStatus(status);
        return request;
    }

    @Test
    void recordsADeploymentAttributedToTheCaller() {
        DeploymentResponse response = deploymentService.recordDeployment(10L, request(null), owner);

        assertEquals(Deployment.SUCCEEDED, response.getStatus(), "no status means it succeeded");
        assertEquals("Owner", response.getDeployedByName());
        assertEquals(Deployment.SOURCE_MANUAL, response.getSource());
        verify(deploymentRepository, times(1)).save(any(Deployment.class));
    }

    @Test
    void someoneWhoCannotSeeTheProjectCannotRecordADeployment() {
        assertThrows(ForbiddenException.class, () -> deploymentService.recordDeployment(10L, request(null), stranger));

        verify(deploymentRepository, never()).save(any());
    }

    @ParameterizedTest
    @CsvSource({
            "success, Succeeded", "SUCCEEDED, Succeeded", "failure, Failed", "error, Failed",
            "in_progress, In progress", "pending, In progress", "inactive, Inactive",
    })
    void normalisesStatusSpellings(String given, String expected) {
        assertEquals(expected, DeploymentService.normalizeStatus(given));
    }

    @Test
    void rejectsUnknownStatuses() {
        assertThrows(IllegalArgumentException.class, () -> DeploymentService.normalizeStatus("Deploying soon"));
    }

    @Test
    void notifiesTheOwnerWhenAFailureIsRecorded() {
        deploymentService.recordDeployment(10L, request("failed"), owner);

        ArgumentCaptor<NotificationEntity> sent = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository).save(sent.capture());
        assertTrue(sent.getValue().getMessage().contains("failed"));
    }

    @Test
    void deploymentLogsAreTheProjectsLogsAroundIt() {
        Deployment deployment = new Deployment(project, owner, "v1", "staging", Deployment.SUCCEEDED);
        deployment.setId(7L);
        LocalDateTime at = LocalDateTime.of(2026, 10, 1, 12, 0);
        deployment.setDeployedAt(at);
        when(deploymentRepository.findById(7L)).thenReturn(Optional.of(deployment));
        LogEntity newer = new LogEntity(deployment, "api", "INFO", "second");
        LogEntity older = new LogEntity(deployment, "api", "INFO", "first");
        when(logRepository.findProjectLogsBetween(eq(10L), any(), any(), eq(false), any(Pageable.class)))
                .thenReturn(new ArrayList<>(List.of(newer, older)));

        List<LogEntity> logs = deploymentService.getDeploymentLogs(7L, owner);

        verify(logRepository).findProjectLogsBetween(eq(10L), eq(at.minusMinutes(5)), eq(at.plusMinutes(15)), eq(false), any(Pageable.class));
        assertEquals(List.of(older, newer), logs, "oldest first");
    }

    @Test
    void recordsAndMapsOptionalTrimmedServiceWithoutInferringLegacyService() {
        DeploymentRequest withService = request("Succeeded");
        withService.setService("  payments-api  ");
        DeploymentResponse saved = deploymentService.recordDeployment(10L, withService, owner);
        assertEquals("payments-api", saved.getService());

        DeploymentRequest blankService = request("Succeeded");
        blankService.setService("   ");
        DeploymentResponse withoutService = deploymentService.recordDeployment(10L, blankService, owner);
        assertNull(withoutService.getService());

        Deployment legacy = new Deployment(project, owner, "v1.0.0", "Production", Deployment.SUCCEEDED);
        legacy.setId(55L);
        when(deploymentRepository.findById(55L)).thenReturn(Optional.of(legacy));
        assertNull(deploymentService.getDeploymentById(55L, owner).getService());
    }

    @Test
    void linksPreDeployRiskCheckOnlyForCompletedManualDeployments() {
        DeploymentRequest pending = request("In progress");
        deploymentService.recordDeployment(10L, pending, owner);
        verify(deploymentRiskService, never()).linkLatestCheck(any());

        DeploymentRequest completed = request("Succeeded");
        completed.setVersion("  v3.1.0  ");
        completed.setEnvironment("  Production  ");
        completed.setService("  checkout-api  ");
        deploymentService.recordDeployment(10L, completed, owner);

        ArgumentCaptor<Deployment> linked = ArgumentCaptor.forClass(Deployment.class);
        verify(deploymentRiskService).linkLatestCheck(linked.capture());
        assertEquals("v3.1.0", linked.getValue().getVersion());
        assertEquals("Production", linked.getValue().getEnvironment());
        assertEquals("checkout-api", linked.getValue().getService());
        assertEquals(Deployment.SOURCE_MANUAL, linked.getValue().getSource());
    }

    @Test
    void returnsDeploymentInsightsScopedToVisibleProject() {
        var database = new org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder()
                .generateUniqueName(true)
                .setType(org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType.H2)
                .build();
        try {
            var db = new org.springframework.jdbc.core.JdbcTemplate(database);
            db.execute("create table deployment_risk_checks(id bigint, deployment_id bigint, project_id bigint, score int, level varchar, strategy varchar, checked_at timestamp)");
            db.execute("create table slo_objectives(id bigint, name varchar)");
            db.execute("create table slo_breach_attributions(id bigint, slo_id bigint, project_id bigint, breach_type varchar, observed_value double, target_value double, burn_rate double, attributed_deployment_id bigint, attribution_summary varchar, detected_at timestamp)");
            db.execute("create table incidents(id bigint, project_id bigint, deployment_id bigint, title varchar, severity varchar, status varchar, environment varchar, blast_radius varchar)");

            db.execute("insert into deployment_risk_checks values(3, 88, 10, 65, 'High', 'Delay rollout', current_timestamp)");
            db.execute("insert into slo_objectives values(9, 'Payments SLO')");
            db.execute("insert into slo_breach_attributions values(1, 9, 10, 'AVAILABILITY', 98.1, 99.9, 18.0, 88, 'Attributed to Deployment #88', current_timestamp)");
            db.execute("insert into incidents values(50, 10, 88, 'Error spike after v3.2', 'CRITICAL', 'OPEN', 'Production', 'PROJECT_WIDE')");

            Deployment d = new Deployment(project, owner, "v3.2", "Production", Deployment.FAILED);
            d.setId(88L);
            when(deploymentRepository.findById(88L)).thenReturn(Optional.of(d));
            ReflectionTestUtils.setField(deploymentService, "db", db);

            var insights = deploymentService.getDeploymentInsights(88L, owner);
            assertNotNull(insights.riskCheck());
            assertEquals("High", insights.riskCheck().level());
            assertEquals(1, insights.sloBreaches().size());
            assertEquals("Payments SLO", insights.sloBreaches().get(0).sloName());
            assertEquals(1, insights.incidents().size());
            assertEquals(50L, insights.incidents().get(0).id());

            assertThrows(ForbiddenException.class, () -> deploymentService.getDeploymentInsights(88L, stranger));
        } finally {
            database.shutdown();
        }
    }
}

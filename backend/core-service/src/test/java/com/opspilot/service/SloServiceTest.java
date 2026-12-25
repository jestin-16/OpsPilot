package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class SloServiceTest {
    private final EmbeddedDatabase database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate db = new JdbcTemplate(database);
    private final ProjectScope scope = mock(ProjectScope.class);
    private final ProjectMetrics metrics = mock(ProjectMetrics.class);
    private final NotificationRepository notificationRepository = mock(NotificationRepository.class);
    private ErrorNotificationAiService aiService;
    private SloService service;
    private User user;
    private Instant nowInstant;
    private final Clock mutableClock = new Clock() {
        @Override public ZoneId getZone() { return ZoneId.systemDefault(); }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return nowInstant; }
    };

    @BeforeEach
    void setup() {
        db.execute("create table projects(id bigint primary key)");
        db.execute("create table docker_log_sources(id uuid primary key, project_id bigint, name varchar, environment varchar)");
        db.execute("create table deployments(id bigint primary key, project_id bigint, version varchar, environment varchar, service varchar, status varchar, source varchar, deployed_at timestamp)");
        db.execute("create table incidents(id bigint primary key, project_id bigint, title varchar, severity varchar, status varchar, affected_service varchar, created_at timestamp)");
        db.execute("create table commit_logs(id bigint primary key, project_id bigint, commit_sha varchar, author varchar, timestamp timestamp)");
        db.execute("insert into projects values(1), (2)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V34__slo_objectives_and_breaches.sql")).execute(database);

        nowInstant = Instant.parse("2026-12-24T06:00:00Z");
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");

        user = new User();
        user.setId(1L);
        service = new SloService(db, scope, metrics, aiService);
        service.setClock(mutableClock);
    }

    @AfterEach
    void teardown() {
        database.shutdown();
    }

    @Test
    void persistsSloObjectivesAndAttributesBreachesToRecentChanges() {
        LocalDateTime now = LocalDateTime.now(mutableClock);
        db.update("insert into deployments values(88, 1, 'v3.2.0', 'Production', 'checkout', 'Succeeded', 'MANUAL', ?)",
                Timestamp.valueOf(now.minusMinutes(20)));
        db.update("insert into incidents values(14, 1, 'Elevated 5xx on checkout', 'HIGH', 'OPEN', 'checkout', ?)",
                Timestamp.valueOf(now.minusMinutes(10)));
        db.update("insert into commit_logs values(5, 1, 'deadbeef', 'dev@example.com', ?)",
                Timestamp.valueOf(now.minusMinutes(25)));

        when(metrics.sloSnapshot(1L, "checkout", "Production", 168))
                .thenReturn(new ProjectMetrics.SloSnapshot(true, 98.5, 1.5, 720.0, 1000));

        var created = service.create(1L, new SloService.SloRequest(
                "Checkout Availability", "checkout", "Production", null, "https://checkout.example.com/health",
                new BigDecimal("99.900"), 400, new BigDecimal("0.100"), 168
        ), user);

        assertTrue(created.breaching());
        assertFalse(created.recentBreaches().isEmpty());
        var breach = created.recentBreaches().get(0);
        assertEquals(88L, breach.attributedDeploymentId());
        assertEquals(14L, breach.attributedIncidentId());
        assertTrue(breach.attributionSummary().contains("Deployment #88"));
        assertTrue(breach.attributionSummary().contains("Incident #14"));
        assertTrue(breach.attributionSummary().contains("Commit deadbeef"));

        // Repeat probe evaluation within 15m suppresses duplicate AVAILABILITY breach & notification.
        var probeStatus = service.evaluateProbeSamples(1L, created.id(), List.of(
                new SloService.ProbeSample(1, 300),
                new SloService.ProbeSample(0, 900)
        ), user);
        assertTrue(probeStatus.breaching());
        assertEquals(50.0, probeStatus.currentAvailabilityPct(), 0.01);
        verify(scope, atLeastOnce()).require(1L, user);

        // Two distinct breach types inserted during create (AVAILABILITY + LATENCY + ERROR_BUDGET = 3),
        // repeat AVAILABILITY probe breach within 15m added 0 new notices.
        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(3)).save(captor.capture());
        NotificationEntity availNotice = captor.getAllValues().get(0);
        assertEquals("SLO_BREACH", availNotice.getType());
        assertEquals("BLACKBOX", availNotice.getSourceType());
        assertEquals(1L, availNotice.getProjectId());
        assertEquals(14L, availNotice.getIncidentId());
        assertTrue(availNotice.getMessage().contains("98.500 %"));
        assertTrue(availNotice.getMessage().contains("99.900 %"));
        assertNotNull(availNotice.getAiExplanation());
        assertNotNull(availNotice.getAiRemediation());
        System.out.println("SLO_TRACE type=" + availNotice.getType()
                + " sourceType=" + availNotice.getSourceType()
                + " projectId=" + availNotice.getProjectId()
                + " incidentId=" + availNotice.getIncidentId()
                + " title=" + availNotice.getTitle()
                + " message=" + availNotice.getMessage());

        // Advance clock past 15-minute suppression window -> new breach emits a fresh notification.
        nowInstant = nowInstant.plusSeconds(16 * 60);
        service.evaluateProbeSamples(1L, created.id(), List.of(new SloService.ProbeSample(0, 500)), user);
        verify(notificationRepository, times(4)).save(any());
    }

    @Test
    void prometheusSourceUsesPrometheusWithoutIncidentIdAndKeepsBreachWhenAiFails() {
        when(metrics.sloSnapshot(1L, "payments", "Production", 168))
                .thenReturn(new ProjectMetrics.SloSnapshot(true, 97.0, 3.0, 200.0, 500));
        when(metrics.sloSnapshot(2L, "payments", "Production", 168))
                .thenReturn(new ProjectMetrics.SloSnapshot(true, 96.0, 4.0, 150.0, 500));
        when(notificationRepository.save(any(NotificationEntity.class)))
                .thenThrow(new RuntimeException("notification db unavailable"))
                .thenAnswer(inv -> inv.getArgument(0));

        var p1 = service.create(1L, new SloService.SloRequest(
                "Payments HTTP", "payments", "Production", null, null,
                new BigDecimal("99.900"), 500, new BigDecimal("5.000"), 168
        ), user);
        assertTrue(p1.breaching());
        assertEquals(1, p1.recentBreaches().size());
        assertNull(p1.recentBreaches().get(0).attributedIncidentId(), "must never fabricate incident ID");

        // Second project is isolated and emits PROMETHEUS notice even when project 1's notification failed.
        var p2 = service.create(2L, new SloService.SloRequest(
                "Payments HTTP B", "payments", "Production", null, null,
                new BigDecimal("99.900"), 500, new BigDecimal("5.000"), 168
        ), user);
        assertTrue(p2.breaching());

        ArgumentCaptor<NotificationEntity> captor = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notificationRepository, times(2)).save(captor.capture());
        assertEquals("PROMETHEUS", captor.getAllValues().get(0).getSourceType());
        assertNull(captor.getAllValues().get(0).getIncidentId());
        assertEquals(1L, captor.getAllValues().get(0).getProjectId());
        assertEquals("PROMETHEUS", captor.getAllValues().get(1).getSourceType());
        assertEquals(2L, captor.getAllValues().get(1).getProjectId());
    }

    @Test
    void healthySamplesAndMissingTelemetryEmitNoBreachOrNotification() {
        when(metrics.sloSnapshot(1L, "healthy", "Production", 168))
                .thenReturn(new ProjectMetrics.SloSnapshot(false, null, null, null, 0));

        var slo = service.create(1L, new SloService.SloRequest(
                "Healthy Probe", "healthy", "Production", null, "https://healthy.example.com",
                new BigDecimal("99.000"), 500, new BigDecimal("1.000"), 168
        ), user);
        assertFalse(slo.breaching());
        assertTrue(slo.recentBreaches().isEmpty());

        var probeOk = service.evaluateProbeSamples(1L, slo.id(), List.of(
                new SloService.ProbeSample(1, 120),
                new SloService.ProbeSample(1, 180)
        ), user);
        assertFalse(probeOk.breaching());
        assertTrue(probeOk.recentBreaches().isEmpty());
        verify(notificationRepository, never()).save(any());
    }

    @Test
    void summarizesPrometheusLatencyAndAvailability() throws Exception {
        var rows = new ObjectMapper().readTree("""
                [
                  {"metric":{"signal":"total"},"value":[1000,"200"]},
                  {"metric":{"signal":"ok"},"value":[1000,"196"]},
                  {"metric":{"signal":"failed"},"value":[1000,"4"]},
                  {"metric":{"signal":"latency_ms_sum"},"value":[1000,"30000"]}
                ]
                """);
        var snap = ProjectMetrics.summarizeSlo(rows);
        assertTrue(snap.telemetryAvailable());
        assertEquals(98.0, snap.availabilityPct(), 0.001);
        assertEquals(2.0, snap.errorRatePct(), 0.001);
        assertEquals(150.0, snap.avgLatencyMs(), 0.001);
    }
}

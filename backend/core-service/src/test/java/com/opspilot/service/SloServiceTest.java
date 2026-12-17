package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SloServiceTest {
    private final EmbeddedDatabase database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate db = new JdbcTemplate(database);
    private final ProjectScope scope = mock(ProjectScope.class);
    private final ProjectMetrics metrics = mock(ProjectMetrics.class);
    private SloService service;
    private User user;

    @BeforeEach
    void setup() {
        db.execute("create table projects(id bigint primary key)");
        db.execute("create table docker_log_sources(id uuid primary key, project_id bigint, name varchar, environment varchar)");
        db.execute("create table deployments(id bigint primary key, project_id bigint, version varchar, environment varchar, service varchar, status varchar, source varchar, deployed_at timestamp)");
        db.execute("create table incidents(id bigint primary key, project_id bigint, title varchar, severity varchar, status varchar, affected_service varchar, created_at timestamp)");
        db.execute("create table commit_logs(id bigint primary key, project_id bigint, commit_sha varchar, author varchar, timestamp timestamp)");
        db.execute("insert into projects values(1)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V34__slo_objectives_and_breaches.sql")).execute(database);

        user = new User();
        user.setId(1L);
        service = new SloService(db, scope, metrics);
    }

    @AfterEach
    void teardown() {
        database.shutdown();
    }

    @Test
    void persistsSloObjectivesAndAttributesBreachesToRecentChanges() {
        LocalDateTime now = LocalDateTime.now();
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

        var probeStatus = service.evaluateProbeSamples(1L, created.id(), List.of(
                new SloService.ProbeSample(1, 300),
                new SloService.ProbeSample(0, 900)
        ), user);
        assertTrue(probeStatus.breaching());
        assertEquals(50.0, probeStatus.currentAvailabilityPct(), 0.01);
        verify(scope, atLeastOnce()).require(1L, user);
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

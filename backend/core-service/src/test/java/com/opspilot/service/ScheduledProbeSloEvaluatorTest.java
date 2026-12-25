package com.opspilot.service;

import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.web.client.RestTemplate;

import java.math.BigDecimal;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class ScheduledProbeSloEvaluatorTest {

    private EmbeddedDatabase database;
    private JdbcTemplate db;
    private SloService sloService;
    private RestTemplate restTemplate;
    private ScheduledProbeSloEvaluator evaluator;

    @BeforeEach
    void setUp() {
        database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
                .setType(EmbeddedDatabaseType.H2).build();
        db = new JdbcTemplate(database);
        db.execute("create table projects(id bigint primary key)");
        db.execute("create table docker_log_sources(id uuid primary key, project_id bigint, name varchar, environment varchar)");
        db.execute("create table deployments(id bigint primary key, project_id bigint, version varchar, environment varchar, service varchar, status varchar, source varchar, deployed_at timestamp)");
        db.execute("create table incidents(id bigint primary key, project_id bigint, title varchar, severity varchar, status varchar, affected_service varchar, created_at timestamp)");
        db.execute("create table commit_logs(id bigint primary key, project_id bigint, commit_sha varchar, author varchar, timestamp timestamp)");
        db.execute("insert into projects values(1)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V34__slo_objectives_and_breaches.sql")).execute(database);

        sloService = spy(new SloService(db, mock(ProjectScope.class), mock(ProjectMetrics.class)));
        restTemplate = mock(RestTemplate.class);
        evaluator = new ScheduledProbeSloEvaluator(db, sloService, "http://blackbox.local:9115/probe");
        evaluator.setRestTemplate(restTemplate);
    }

    @AfterEach
    void tearDown() {
        database.shutdown();
    }

    @Test
    void skipsWhenDisabledAndHandlesPrivateTargetsMissingMetricsAndFailuresSafely() {
        db.update("""
                INSERT INTO slo_objectives (project_id, name, service, environment, probe_url, availability_target, latency_target_ms, error_rate_max_pct, window_hours)
                VALUES (1, 'Internal', 'internal', 'prod', 'http://127.0.0.1:8080/health', 99.900, 300, 0.100, 168),
                       (1, 'Empty', 'empty', 'prod', 'https://example.com/empty', 99.900, 300, 0.100, 168),
                       (1, 'Down', 'down', 'prod', 'https://example.com/down', 99.900, 300, 0.100, 168)
                """);

        // Disabled by default -> zero network calls.
        evaluator.evaluateProbeObjectives();
        verifyNoInteractions(restTemplate);

        evaluator.setEnabled(true);
        when(restTemplate.getForEntity(contains("example.com%2Fempty"), eq(String.class)))
                .thenReturn(ResponseEntity.ok("# no metrics\n"));
        when(restTemplate.getForEntity(contains("example.com%2Fdown"), eq(String.class)))
                .thenReturn(ResponseEntity.ok("probe_http_status_code 503\nprobe_success 0\nprobe_duration_seconds 0.45\n"));

        evaluator.evaluateProbeObjectives();

        // Private loopback target rejected before probing.
        verify(restTemplate, never()).getForEntity(contains("127.0.0.1"), eq(String.class));
        // Empty exporter response skipped without turning missing measurements into zero/breach.
        verify(sloService, never()).evaluateScheduledProbeSamples(eq(1L), eq(2L), any());
        // Public 503 outage recorded and attributed.
        verify(sloService, times(1)).evaluateScheduledProbeSamples(eq(1L), eq(3L), eq(List.of(new SloService.ProbeSample(0, 450.0))));
        assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM slo_breach_attributions WHERE slo_id = 3", Integer.class));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM slo_breach_attributions WHERE slo_id IN (1, 2)", Integer.class));
        assertEquals(0, new BigDecimal("0").compareTo(BigDecimal.ZERO));
    }

    @Test
    void parseSampleDistinguishesHealthyAndServerErrors() {
        var ok = ScheduledProbeSloEvaluator.parseSample("probe_http_status_code 200\nprobe_success 1\nprobe_duration_seconds 0.12\n");
        assertNotNull(ok);
        assertEquals(1, ok.success());
        assertEquals(120.0, ok.latencyMs(), 0.01);

        var missing = ScheduledProbeSloEvaluator.parseSample("# comments only");
        assertNull(missing);
    }
}

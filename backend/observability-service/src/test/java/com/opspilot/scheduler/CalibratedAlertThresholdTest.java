package com.opspilot.scheduler;

import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.DockerLogSource;
import com.opspilot.logstore.LogStore;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.DockerLogSourceRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.service.PrometheusService;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CalibratedAlertThresholdTest {

    @Test
    void v35CalibratesUntouchedDefaultsAndPreservesOverridesAndScopedRules() {
        EmbeddedDatabase db = new EmbeddedDatabaseBuilder()
                .generateUniqueName(true)
                .setType(EmbeddedDatabaseType.H2)
                .build();
        try {
            JdbcTemplate jdbc = new JdbcTemplate(db);
            // Fresh V10 seed + V35 calibration.
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V10__add_alert_engine.sql")).execute(db);
            // Add a user-customized global rule and a project-scoped rule before V35 runs.
            jdbc.update("""
                    INSERT INTO alert_rules (project_id, event_type, severity, threshold, time_window, enabled, notification_policy)
                    VALUES (99, 'HIGH_MEMORY', 'WARNING', 1, 5, true, 'SYSTEM_ALERT')
                    """);
            jdbc.update("""
                    INSERT INTO alert_rules (project_id, event_type, severity, threshold, time_window, enabled, notification_policy)
                    VALUES (NULL, 'HIGH_CPU', 'WARNING', 65, 5, true, 'SYSTEM_ALERT')
                    """);

            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V35__calibrate_default_alert_rules.sql")).execute(db);

            Integer cpuGlobal = jdbc.queryForObject(
                    "SELECT threshold FROM alert_rules WHERE project_id IS NULL AND event_type = 'HIGH_CPU' AND threshold <> 65", Integer.class);
            Integer cpuOverride = jdbc.queryForObject(
                    "SELECT threshold FROM alert_rules WHERE project_id IS NULL AND event_type = 'HIGH_CPU' AND threshold = 65", Integer.class);
            Integer memGlobal = jdbc.queryForObject(
                    "SELECT threshold FROM alert_rules WHERE project_id IS NULL AND event_type = 'HIGH_MEMORY'", Integer.class);
            Integer memScoped = jdbc.queryForObject(
                    "SELECT threshold FROM alert_rules WHERE project_id = 99 AND event_type = 'HIGH_MEMORY'", Integer.class);

            assertEquals(85, cpuGlobal);
            assertEquals(65, cpuOverride);
            assertEquals(536870912, memGlobal);
            assertEquals(1, memScoped);
        } finally {
            db.shutdown();
        }
    }

    @Test
    void cpuAndMemoryStayQuietBelowCalibratedThresholdsAndTriggerAtThreshold() {
        AlertRuleRepository rules = mock(AlertRuleRepository.class);
        DockerLogSourceRepository dockerSources = mock(DockerLogSourceRepository.class);
        LogSourceRepository logSources = mock(LogSourceRepository.class);
        LogRepository logs = mock(LogRepository.class);
        PrometheusService prom = mock(PrometheusService.class);
        LogStore loki = mock(LogStore.class);
        AlertEvaluator evaluator = mock(AlertEvaluator.class);

        AlertRule cpu = new AlertRule();
        cpu.setEventType("HIGH_CPU");
        cpu.setThreshold(85);
        cpu.setTimeWindow(5);
        cpu.setEnabled(true);

        AlertRule mem = new AlertRule();
        mem.setEventType("HIGH_MEMORY");
        mem.setThreshold(536870912);
        mem.setTimeWindow(5);
        mem.setEnabled(true);

        DockerLogSource source = new DockerLogSource();
        source.setId(UUID.randomUUID());
        source.setProjectId(1L);
        source.setName("api");
        source.setEnvironment("prod");

        when(rules.findByEnabledTrue()).thenReturn(List.of(cpu, mem));
        when(dockerSources.findAll()).thenReturn(List.of(source));
        when(prom.isAvailable()).thenReturn(true);

        LogMetricAlertEvaluator scanner = new LogMetricAlertEvaluator(rules, dockerSources, logSources, logs, prom, loki, evaluator);

        // Below both thresholds -> quiet.
        when(prom.queryVector(contains("cpu"))).thenReturn(List.of(new PrometheusService.PrometheusResult(java.util.Map.of(), 84.9)));
        when(prom.queryVector(contains("memory"))).thenReturn(List.of(new PrometheusService.PrometheusResult(java.util.Map.of(), 536870911.0)));
        scanner.evaluateRules();
        verifyNoInteractions(evaluator);

        // At both thresholds -> trigger both.
        when(prom.queryVector(contains("cpu"))).thenReturn(List.of(new PrometheusService.PrometheusResult(java.util.Map.of(), 85.0)));
        when(prom.queryVector(contains("memory"))).thenReturn(List.of(new PrometheusService.PrometheusResult(java.util.Map.of(), 536870912.0)));
        scanner.evaluateRules();
        verify(evaluator).queueAlert(cpu, 1L, source.getId().toString(), "prod", "api");
        verify(evaluator).queueAlert(mem, 1L, source.getId().toString(), "prod", "api");
    }
}

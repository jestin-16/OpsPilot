package com.opspilot.scheduler;

import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.DockerLogSource;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.enums.ProviderType;
import com.opspilot.logstore.LogStore;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.DockerLogSourceRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.service.PrometheusService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigInteger;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class LogMetricAlertEvaluatorTest {

    private AlertRuleRepository ruleRepository;
    private DockerLogSourceRepository dockerSourceRepository;
    private LogSourceRepository logSourceRepository;
    private LogRepository logRepository;
    private PrometheusService prometheusService;
    private LogStore logStore;
    private AlertEvaluator alertEvaluator;
    private Clock fixedClock;
    private LogMetricAlertEvaluator evaluator;

    @BeforeEach
    void setUp() {
        ruleRepository = mock(AlertRuleRepository.class);
        dockerSourceRepository = mock(DockerLogSourceRepository.class);
        logSourceRepository = mock(LogSourceRepository.class);
        logRepository = mock(LogRepository.class);
        prometheusService = mock(PrometheusService.class);
        logStore = mock(LogStore.class);
        alertEvaluator = mock(AlertEvaluator.class);
        fixedClock = Clock.fixed(Instant.parse("2026-12-24T05:00:00Z"), ZoneId.systemDefault());
        evaluator = new LogMetricAlertEvaluator(
                ruleRepository, dockerSourceRepository, logSourceRepository, logRepository,
                prometheusService, logStore, alertEvaluator, fixedClock);
    }

    private AlertRule repeatedErrorRule(Long id, Long projectId, String resource, Integer threshold, Integer window) {
        AlertRule rule = new AlertRule();
        rule.setId(id);
        rule.setProjectId(projectId);
        rule.setResource(resource);
        rule.setEventType("REPEATED_ERROR_LOGS");
        rule.setSeverity("WARNING");
        rule.setThreshold(threshold);
        rule.setTimeWindow(window);
        rule.setEnabled(true);
        return rule;
    }

    private LogSourceEntity webhookSource(Long sourceId, Long projectId, String env, String name) {
        LogSourceEntity s = new LogSourceEntity();
        s.setSourceId(sourceId);
        s.setSourceName(name);
        s.setIngestionMode("WEBHOOK");
        s.setIsActive(true);
        if (projectId != null) {
            Project p = new Project();
            p.setId(projectId);
            p.setEnvironment(env);
            s.setProject(p);
        }
        return s;
    }

    @Test
    void doesNotQueryWebhookSourcesWhenOnlyMetricRulesAreEnabled() {
        AlertRule cpuRule = new AlertRule();
        cpuRule.setEventType("HIGH_CPU");
        cpuRule.setThreshold(80);
        cpuRule.setTimeWindow(5);
        cpuRule.setEnabled(true);
        when(ruleRepository.findByEnabledTrue()).thenReturn(List.of(cpuRule));
        when(dockerSourceRepository.findAll()).thenReturn(List.of());

        evaluator.evaluateRules();

        verifyNoInteractions(logSourceRepository, logRepository, alertEvaluator);
    }

    @Test
    void failureOnOneWebhookSourceDoesNotBlockOtherWebhookSources() {
        AlertRule rule = repeatedErrorRule(1L, null, null, 5, 5);
        LogSourceEntity failing = webhookSource(7L, 10L, "dev", "failing-src");
        LogSourceEntity healthy = webhookSource(70L, 10L, "prod", "healthy-src");
        LogSourceEntity orphan = webhookSource(71L, null, "dev", "orphan-src");
        when(ruleRepository.findByEnabledTrue()).thenReturn(List.of(rule));
        when(dockerSourceRepository.findAll()).thenReturn(List.of());
        when(logSourceRepository.findActiveWebhookSourcesWithProject()).thenReturn(List.of(failing, orphan, healthy));

        LocalDateTime now = LocalDateTime.now(fixedClock);
        List<Object[]> rowsFor70 = new ArrayList<>();
        for (long i = 1; i <= 5; i++) {
            rowsFor70.add(new Object[]{i, "{\"logSourceId\":\"70\"}"});
        }
        when(logRepository.findSevereMetadataBatchAfter(
                eq(10L), eq(ProviderType.WEBHOOK.name()),
                eq(now.minusMinutes(5)), eq(now), eq(0L), any()))
                .thenThrow(new RuntimeException("transient db error"))
                .thenReturn(rowsFor70);

        evaluator.evaluateRules();

        verify(alertEvaluator, times(1)).queueAlert(eq(rule), eq(10L), eq("webhook:70"), eq("prod"), eq("healthy-src"),
                argThat(msg -> msg.contains("healthy-src") && msg.contains("webhook:70") && msg.contains("5 severe logs") && msg.contains("5 min")));
        verify(alertEvaluator, never()).queueAlert(any(), any(), eq("webhook:7"), any(), any(), any());
        verify(alertEvaluator, never()).queueAlert(any(), any(), eq("webhook:71"), any(), any(), any());
    }

    @Test
    void webhookResourceKeyDoesNotMatchDockerSourceId() {
        AlertRule rule = repeatedErrorRule(2L, 10L, "webhook:7", 1, 5);
        DockerLogSource docker = new DockerLogSource();
        docker.setId(UUID.randomUUID());
        docker.setProjectId(10L);
        docker.setName("docker-svc");
        docker.setEnvironment("dev");
        LogSourceEntity webhook = webhookSource(7L, 10L, "dev", "wh-svc");

        when(ruleRepository.findByEnabledTrue()).thenReturn(List.of(rule));
        when(dockerSourceRepository.findAll()).thenReturn(List.of(docker));
        when(logSourceRepository.findActiveWebhookSourcesWithProject()).thenReturn(List.of(webhook));
        when(logStore.isEnabled()).thenReturn(true);
        when(logRepository.findSevereMetadataBatchAfter(
                anyLong(), anyString(), any(), any(), eq(0L), any()))
                .thenReturn(List.of(
                        new Object[]{1L, "{\"logSourceId\":\"7\"}"},
                        new Object[]{2L, "{\n  \"logSourceId\"\t: 7\n}"}
                ));

        evaluator.evaluateRules();

        verifyNoInteractions(logStore);
        verify(alertEvaluator).queueAlert(eq(rule), eq(10L), eq("webhook:7"), eq("dev"), eq("wh-svc"),
                argThat(msg -> msg.contains("wh-svc") && msg.contains("webhook:7") && msg.contains("2 severe logs") && msg.contains("5 min")));
    }

    @Test
    void metadataMatchesSourceId_validatesExactJsonAndPaginates() {
        BigInteger seven = BigInteger.valueOf(7L);
        assertTrue(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":\"7\"}", "7", seven));
        assertTrue(LogMetricAlertEvaluator.metadataMatchesSourceId("{\n\t\"a\":1,\n\t\"logSourceId\" : 7 }", "7", seven));
        assertTrue(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"\\u006cogSourceId\":\"7\"}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":\"70\"}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":\"07\"}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":7.0}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":true}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"nested\":{\"logSourceId\":\"7\"}}", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("{\"logSourceId\":\"7\"} extra", "7", seven));
        assertFalse(LogMetricAlertEvaluator.metadataMatchesSourceId("not-json", "7", seven));

        AlertRule rule = repeatedErrorRule(3L, 10L, "webhook:7", 2, 5);
        LogSourceEntity webhook = webhookSource(7L, 10L, "dev", "wh-svc");
        when(ruleRepository.findByEnabledTrue()).thenReturn(List.of(rule));
        when(dockerSourceRepository.findAll()).thenReturn(List.of());
        when(logSourceRepository.findActiveWebhookSourcesWithProject()).thenReturn(List.of(webhook));

        List<Object[]> fullPage = new ArrayList<>();
        for (long i = 1; i <= 500; i++) {
            fullPage.add(new Object[]{i, i <= 2 ? "{\"logSourceId\":\"7\"}" : "{\"logSourceId\":\"8\"}"});
        }
        when(logRepository.findSevereMetadataBatchAfter(eq(10L), eq(ProviderType.WEBHOOK.name()), any(), any(), eq(0L), any()))
                .thenReturn(fullPage);

        evaluator.evaluateRules();

        verify(logRepository, never()).findSevereMetadataBatchAfter(eq(10L), anyString(), any(), any(), eq(500L), any());
        verify(alertEvaluator).queueAlert(eq(rule), eq(10L), eq("webhook:7"), eq("dev"), eq("wh-svc"),
                argThat(msg -> msg.contains("2+ severe logs")));
    }
}

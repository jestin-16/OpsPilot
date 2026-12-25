package com.opspilot.scheduler;

import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.controller.GenericWebhookIngestController;
import com.opspilot.entity.Alert;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.enums.ProviderType;
import com.opspilot.logstore.LogStore;
import com.opspilot.messaging.EventPublisher;
import com.opspilot.projectlogs.LogHub;
import com.opspilot.projectlogs.LogIngestService;
import com.opspilot.repository.AlertRepository;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.DockerLogSourceRepository;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.service.AiAssistantService;
import com.opspilot.service.FieldMappingService;
import com.opspilot.service.PrometheusService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.Executor;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

@DataJpaTest(properties = {
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.flyway.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.datasource.url=jdbc:h2:mem:webhookburstalerts;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;INIT=CREATE DOMAIN IF NOT EXISTS JSONB AS VARCHAR(100000)"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class LogMetricAlertEvaluatorJpaTest {

    private static final String DEFAULT_MAPPING = """
            {
              "message": "$.msg",
              "logLevel": "$.level",
              "sourceService": "$.service",
              "timestamp": "$.ts"
            }
            """;

    @Autowired private TestEntityManager em;
    @Autowired private AlertRuleRepository alertRuleRepository;
    @Autowired private AlertRepository alertRepository;
    @Autowired private DockerLogSourceRepository dockerLogSourceRepository;
    @Autowired private LogSourceRepository logSourceRepository;
    @Autowired private LogRepository logRepository;
    @Autowired private ProjectRepository projectRepository;

    private PrometheusService prometheusService;
    private LogStore logStore;
    private EventPublisher eventPublisher;
    private AiAssistantService aiAssistantService;
    private GenericWebhookIngestController webhookController;
    private AlertEvaluator alertEvaluator;
    private LogMetricAlertEvaluator evaluator;

    private User owner;
    private Project projectA;
    private Project projectB;

    @BeforeEach
    void setUp() {
        prometheusService = mock(PrometheusService.class);
        logStore = mock(LogStore.class);
        eventPublisher = mock(EventPublisher.class);
        aiAssistantService = mock(AiAssistantService.class);
        when(prometheusService.isAvailable()).thenReturn(false);
        when(logStore.isEnabled()).thenReturn(false);

        LogIngestService logIngestService = new LogIngestService(logRepository, projectRepository, new LogHub(), aiAssistantService);
        webhookController = new GenericWebhookIngestController();
        ReflectionTestUtils.setField(webhookController, "logSourceRepository", logSourceRepository);
        ReflectionTestUtils.setField(webhookController, "logRepository", logRepository);
        ReflectionTestUtils.setField(webhookController, "fieldMappingService", new FieldMappingService());
        ReflectionTestUtils.setField(webhookController, "logIngestService", logIngestService);
        ReflectionTestUtils.invokeMethod(webhookController, "setIngestExecutor", (Executor) Runnable::run);

        alertEvaluator = new AlertEvaluator(alertRuleRepository, alertRepository, eventPublisher);
        evaluator = evaluatorWithClock(Clock.systemDefaultZone());

        owner = new User();
        owner.setName("owner");
        owner.setEmail("owner-burst@example.com");
        owner.setPasswordHash("x");
        em.persist(owner);

        projectA = new Project("Alpha", null, null, owner, "Active");
        projectA.setEnvironment("staging");
        projectA = em.persist(projectA);

        projectB = new Project("Beta", null, null, owner, "Active");
        projectB.setEnvironment("prod");
        projectB = em.persist(projectB);

        em.flush();
    }

    private LogMetricAlertEvaluator evaluatorWithClock(Clock clock) {
        return new LogMetricAlertEvaluator(
                alertRuleRepository,
                dockerLogSourceRepository,
                logSourceRepository,
                logRepository,
                prometheusService,
                logStore,
                alertEvaluator,
                clock
        );
    }

    private LogSourceEntity createSource(Project project, String publicId, String name, String mode, Boolean active) {
        LogSourceEntity s = new LogSourceEntity();
        s.setProject(project);
        s.setPublicId(publicId);
        s.setSourceName(name);
        s.setIngestionMode(mode);
        s.setFieldMapping(DEFAULT_MAPPING);
        s.setAuthMethod("NONE");
        s.setIsActive(active);
        return em.persist(s);
    }

    private void insertSourceWithExplicitId(long sourceId, Long projectId, String publicId, String name, String mode, boolean active) {
        em.getEntityManager().createNativeQuery("""
                INSERT INTO log_sources (source_id, project_id, public_id, source_name, ingestion_mode, field_mapping, auth_method, is_active, created_at)
                VALUES (:id, :projectId, :publicId, :name, :mode, :mapping, 'NONE', :active, CURRENT_TIMESTAMP)
                """)
                .setParameter("id", sourceId)
                .setParameter("projectId", projectId)
                .setParameter("publicId", publicId)
                .setParameter("name", name)
                .setParameter("mode", mode)
                .setParameter("mapping", DEFAULT_MAPPING)
                .setParameter("active", active)
                .executeUpdate();
    }

    private AlertRule createRule(Long projectId, Long integrationId, String resource, String eventType,
                                 String severity, int threshold, int timeWindow, boolean enabled) {
        AlertRule rule = new AlertRule();
        rule.setProjectId(projectId);
        rule.setIntegrationId(integrationId);
        rule.setResource(resource);
        rule.setEventType(eventType);
        rule.setSeverity(severity);
        rule.setThreshold(threshold);
        rule.setTimeWindow(timeWindow);
        rule.setEnabled(enabled);
        rule.setNotificationPolicy("SYSTEM_ALERT");
        return em.persist(rule);
    }

    private LogEntity persistLog(Project project, Long integrationId, String sourceType, String service,
                                 String level, String message, LocalDateTime timestamp, String metadata) {
        LogEntity row = new LogEntity();
        row.setProject(project);
        row.setIntegrationId(integrationId);
        row.setSourceType(sourceType);
        row.setSourceService(service);
        row.setLogLevel(level);
        row.setMessage(message);
        row.setTimestamp(timestamp);
        row.setMetadata(metadata);
        return em.persist(row);
    }

    private boolean isCorrelationPending(Long alertId) {
        Boolean pending = (Boolean) em.getEntityManager()
                .createNativeQuery("SELECT correlation_pending FROM alerts WHERE id = :id")
                .setParameter("id", alertId)
                .getSingleResult();
        return Boolean.TRUE.equals(pending);
    }

    @Test
    void webhookBurstAcrossRequestsWithNoDockerAndLokiDisabledQueuesExactlyOneAlert() {
        LogSourceEntity webhookSourceA = createSource(projectA, "pub-alpha", "alpha-webhook", "WEBHOOK", true);
        createRule(null, null, null, "REPEATED_ERROR_LOGS", "WARNING", 5, 5, true);
        em.flush();
        em.clear();

        assertTrue(dockerLogSourceRepository.findAll().isEmpty());
        assertFalse(logStore.isEnabled());

        Instant now = Instant.now();
        String firstBatch = """
                [
                  {"msg":"err 1","level":"ERROR","service":"checkout","ts":"%s"},
                  {"msg":"err 2","level":"ERROR","service":"checkout","ts":"%s"},
                  {"msg":"err 3","level":"ERROR","service":"checkout","ts":"%s"},
                  {"msg":"err 4","level":"ERROR","service":"checkout","ts":"%s"}
                ]
                """.formatted(now.minusSeconds(120), now.minusSeconds(90), now.minusSeconds(60), now.minusSeconds(30));

        assertEquals(HttpStatus.OK, webhookController.handleWebhook(
                webhookSourceA.getPublicId(), firstBatch, new MockHttpServletRequest()).getStatusCode());
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        assertTrue(alertRepository.findAll().isEmpty(), "four ERROR logs must not trigger threshold 5");

        String secondBatch = """
                {"msg":"fatal crash","level":"FATAL","service":"checkout","ts":"%s"}
                """.formatted(now.minusSeconds(5));
        assertEquals(HttpStatus.OK, webhookController.handleWebhook(
                webhookSourceA.getPublicId(), secondBatch, new MockHttpServletRequest()).getStatusCode());
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        em.clear();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size(), "five severe logs across two requests must queue one alert");
        Alert alert = alerts.get(0);
        assertEquals("ACTIVE", alert.getStatus());
        assertEquals("REPEATED_ERROR_LOGS", alert.getEventType());
        assertEquals("WARNING", alert.getSeverity());
        assertEquals(projectA.getId(), alert.getProjectId());
        assertEquals("webhook:" + webhookSourceA.getSourceId(), alert.getResource());
        assertEquals("staging", alert.getEnvironment());
        assertEquals("alpha-webhook", alert.getService());
        assertNotNull(alert.getMessage());
        assertTrue(alert.getMessage().contains("alpha-webhook"));
        assertTrue(alert.getMessage().contains("webhook:" + webhookSourceA.getSourceId()));
        assertTrue(alert.getMessage().contains("5 severe logs"));
        assertTrue(alert.getMessage().contains("5 min"));
        assertTrue(alert.getMessage().contains("threshold: 5"));
        assertTrue(isCorrelationPending(alert.getId()), "queued alert must have correlation_pending=true");
        verifyNoInteractions(eventPublisher);

        evaluator.evaluateRules();
        em.flush();
        assertEquals(1, alertRepository.findAll().size(), "repeat scan must leave one alert");
    }

    @Test
    void isolatesSourceIds7And70ProjectsDockerId7LevelsAndEscapedMetadata() {
        insertSourceWithExplicitId(7L, projectA.getId(), "pub-7", "shared-api", "WEBHOOK", true);
        insertSourceWithExplicitId(70L, projectA.getId(), "pub-70", "shared-api", "WEBHOOK", true);
        createRule(null, null, null, "REPEATED_ERROR_LOGS", "WARNING", 5, 5, true);
        // Existing active alert for numeric Docker ID "7" must not collide with "webhook:7".
        Alert dockerAlert = new Alert();
        dockerAlert.setProjectId(projectA.getId());
        dockerAlert.setResource("7");
        dockerAlert.setEventType("REPEATED_ERROR_LOGS");
        dockerAlert.setSeverity("WARNING");
        dockerAlert.setStatus("ACTIVE");
        dockerAlert.setCreatedAt(LocalDateTime.now().minusMinutes(1));
        dockerAlert.setMessage("docker alert");
        em.persist(dockerAlert);

        LocalDateTime now = LocalDateTime.of(2026, 12, 24, 10, 0, 0);
        Clock fixedClock = Clock.fixed(now.atZone(ZoneId.systemDefault()).toInstant(), ZoneId.systemDefault());
        evaluator = evaluatorWithClock(fixedClock);

        // Source 7 (project A): 5 severe logs (ERROR, FATAL, CRITICAL, lowercase critical, spaced jsonb format)
        persistLog(projectA, null, "WEBHOOK", "shared-api", "ERROR", "e1", now.minusMinutes(4),
                "{\"logSourceId\":\"7\",\"service\":\"shared-api\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "FATAL", "e2", now.minusMinutes(3),
                "{\"service\":\"shared-api\",\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "CRITICAL", "e3", now.minusMinutes(2),
                "{\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "critical", "e4", now.minusMinutes(1),
                "{\"logSourceId\":\"7\",\"providerSource\":\"generic-ingest\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "ERROR", "e5-spaced", now.minusSeconds(10),
                "{\"logSourceId\": \"7\", \"service\": \"shared-api\"}");

        // Non-severe logs on source 7 must not count.
        persistLog(projectA, null, "WEBHOOK", "shared-api", "WARN", "w1", now.minusSeconds(5), "{\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "WARNING", "w2", now.minusSeconds(5), "{\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "INFO", "i1", now.minusSeconds(5), "{\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "DEBUG", "d1", now.minusSeconds(5), "{\"logSourceId\":\"7\"}");
        persistLog(projectA, null, "WEBHOOK", "shared-api", "ERROR", "null-meta", now.minusSeconds(5), null);

        // Source 70 (project A, identical service name): 4 severe logs (including escaped quote mentioning source 7)
        for (int i = 0; i < 3; i++) {
            persistLog(projectA, null, "WEBHOOK", "shared-api", "ERROR", "s70-" + i, now.minusMinutes(1),
                    "{\"logSourceId\":\"70\",\"service\":\"shared-api\"}");
        }
        persistLog(projectA, null, "WEBHOOK", "shared-api", "ERROR", "s70-escaped", now.minusSeconds(10),
                "{\"logSourceId\":\"70\",\"note\":\"\\\"logSourceId\\\":\\\"7\\\"\"}");

        // Another project with the same service name and even a rogue logSourceId=7 metadata row.
        for (int i = 0; i < 5; i++) {
            persistLog(projectB, null, "WEBHOOK", "shared-api", "ERROR", "projB-" + i, now.minusMinutes(1),
                    "{\"logSourceId\":\"7\",\"service\":\"shared-api\"}");
        }

        // Docker rows with integrationId=7 and even metadata.logSourceId=7 must not count as WEBHOOK.
        for (int i = 0; i < 5; i++) {
            persistLog(projectA, 7L, "DOCKER", "shared-api", "ERROR", "docker-" + i, now.minusMinutes(1),
                    "{\"logSourceId\":\"7\",\"container\":\"shared-api\"}");
        }

        em.flush();
        em.clear();

        // Sanity-check exact count query directly for source 7 vs source 70 vs project B.
        assertEquals(5L, logRepository.countSevereLogsForMetadataSource(
                projectA.getId(), ProviderType.WEBHOOK.name(),
                "%\"logSourceId\":\"7\"%", "%\"logSourceId\": \"7\"%",
                now.minusMinutes(5), now));
        assertEquals(4L, logRepository.countSevereLogsForMetadataSource(
                projectA.getId(), ProviderType.WEBHOOK.name(),
                "%\"logSourceId\":\"70\"%", "%\"logSourceId\": \"70\"%",
                now.minusMinutes(5), now));

        evaluator.evaluateRules();
        em.flush();
        em.clear();

        List<Alert> webhookAlerts = alertRepository.findAll().stream()
                .filter(a -> a.getResource() != null && a.getResource().startsWith("webhook:"))
                .toList();
        assertEquals(1, webhookAlerts.size(), "only webhook:7 must trigger; webhook:70, projectB and Docker 7 stay isolated");
        Alert alert = webhookAlerts.get(0);
        assertEquals(projectA.getId(), alert.getProjectId());
        assertEquals("webhook:7", alert.getResource());
        assertTrue(isCorrelationPending(alert.getId()));
        verifyNoInteractions(eventPublisher);
    }

    @Test
    void excludesExpiredAndFutureEventsAndHonorsInclusiveWindowBounds() {
        LogSourceEntity src = createSource(projectA, "pub-window", "win-svc", "WEBHOOK", true);
        createRule(projectA.getId(), null, null, "REPEATED_ERROR_LOGS", "WARNING", 5, 5, true);

        LocalDateTime now = LocalDateTime.of(2026, 12, 24, 10, 0, 0);
        evaluator = evaluatorWithClock(Clock.fixed(now.atZone(ZoneId.systemDefault()).toInstant(), ZoneId.systemDefault()));
        String meta = "{\"logSourceId\":\"" + src.getSourceId() + "\"}";

        // 3 expired events (1 second before window start) and 3 future events (1 second after now)
        for (int i = 0; i < 3; i++) {
            persistLog(projectA, null, "WEBHOOK", "win-svc", "ERROR", "expired-" + i, now.minusMinutes(5).minusSeconds(1), meta);
            persistLog(projectA, null, "WEBHOOK", "win-svc", "FATAL", "future-" + i, now.plusSeconds(1), meta);
        }
        // 4 events strictly inside [now-5m, now] including upper bound `now`
        persistLog(projectA, null, "WEBHOOK", "win-svc", "ERROR", "in-1", now.minusMinutes(4), meta);
        persistLog(projectA, null, "WEBHOOK", "win-svc", "FATAL", "in-2", now.minusMinutes(2), meta);
        persistLog(projectA, null, "WEBHOOK", "win-svc", "CRITICAL", "in-3", now.minusSeconds(30), meta);
        persistLog(projectA, null, "WEBHOOK", "win-svc", "ERROR", "in-now", now, meta);

        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        assertTrue(alertRepository.findAll().isEmpty(), "expired and future logs must not push count to 5");

        // Adding a 5th log right at the inclusive lower bound `now - 5m` triggers the alert.
        persistLog(projectA, null, "WEBHOOK", "win-svc", "ERROR", "in-lower-bound", now.minusMinutes(5), meta);
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size());
        assertEquals("webhook:" + src.getSourceId(), alerts.get(0).getResource());
        assertTrue(isCorrelationPending(alerts.get(0).getId()));
    }

    @Test
    void countsAllSevereLogsEvenWhenAiIsUnavailableAndBatchExceedsFiveEntryCap() {
        LogSourceEntity src = createSource(projectA, "pub-ai-down", "ai-down-svc", "WEBHOOK", true);
        createRule(projectA.getId(), null, "webhook:" + src.getSourceId(), "REPEATED_ERROR_LOGS", "CRITICAL", 6, 5, true);
        when(aiAssistantService.classifyBatch(anyList())).thenThrow(new RuntimeException("ai-service offline"));
        when(aiAssistantService.classify(anyString())).thenThrow(new RuntimeException("ai-service offline"));
        em.flush();
        em.clear();

        Instant now = Instant.now();
        StringBuilder batch = new StringBuilder("[");
        for (int i = 1; i <= 7; i++) {
            if (i > 1) batch.append(',');
            batch.append("{\"msg\":\"boom ").append(i).append("\",\"level\":\"")
                    .append(i == 7 ? "CRITICAL" : "ERROR")
                    .append("\",\"service\":\"ai-down-svc\",\"ts\":\"").append(now.minusSeconds(10)).append("\"}");
        }
        batch.append(']');

        assertEquals(HttpStatus.OK, webhookController.handleWebhook(
                src.getPublicId(), batch.toString(), new MockHttpServletRequest()).getStatusCode());
        em.flush();
        em.clear();

        assertEquals(7L, logRepository.count());
        assertTrue(logRepository.findAll().stream().allMatch(l -> l.getMetadata() == null || !l.getMetadata().contains("ai_category")));

        evaluator.evaluateRules();
        em.flush();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size(), "threshold 6 must trigger on 7 stored severe logs despite AI failure and 5-entry cap");
        assertEquals("CRITICAL", alerts.get(0).getSeverity());
        assertTrue(isCorrelationPending(alerts.get(0).getId()));
        verifyNoInteractions(eventPublisher);
    }

    @Test
    void honorsDisabledSourcesRulesScopesCustomThresholdsAndLowercaseMode() {
        LogSourceEntity disabledSrc = createSource(projectA, "pub-disabled", "d-svc", "WEBHOOK", false);
        LogSourceEntity nullActiveSrc = createSource(projectA, "pub-null", "n-svc", "WEBHOOK", null);
        LogSourceEntity pollSrc = createSource(projectA, "pub-poll", "p-svc", "POLL", true);
        LogSourceEntity orphanSrc = createSource(null, "pub-orphan", "o-svc", "WEBHOOK", true);
        LogSourceEntity customSrc = createSource(projectA, "pub-custom", "c-svc", "webhook", true);
        LogSourceEntity otherSrc = createSource(projectA, "pub-other", "other-svc", "WEBHOOK", true);

        LocalDateTime now = LocalDateTime.of(2026, 12, 24, 10, 0, 0);
        evaluator = evaluatorWithClock(Clock.fixed(now.atZone(ZoneId.systemDefault()).toInstant(), ZoneId.systemDefault()));

        for (LogSourceEntity s : List.of(disabledSrc, nullActiveSrc, pollSrc, customSrc, otherSrc)) {
            persistLog(projectA, null, "WEBHOOK", s.getSourceName(), "ERROR", "err-1", now.minusMinutes(12),
                    "{\"logSourceId\":\"" + s.getSourceId() + "\"}");
            persistLog(projectA, null, "WEBHOOK", s.getSourceName(), "FATAL", "err-2", now.minusMinutes(2),
                    "{\"logSourceId\":\"" + s.getSourceId() + "\"}");
        }
        persistLog(null, null, "WEBHOOK", orphanSrc.getSourceName(), "ERROR", "orphan-err", now.minusMinutes(1),
                "{\"logSourceId\":\"" + orphanSrc.getSourceId() + "\"}");

        // Disabled rule, integrationId-scoped rule, project-B rule, Docker numeric resource rule, invalid threshold rule
        createRule(null, null, null, "REPEATED_ERROR_LOGS", "WARNING", 1, 5, false);
        createRule(projectA.getId(), 99L, null, "REPEATED_ERROR_LOGS", "WARNING", 1, 15, true);
        createRule(projectB.getId(), null, null, "REPEATED_ERROR_LOGS", "WARNING", 1, 15, true);
        createRule(projectA.getId(), null, String.valueOf(otherSrc.getSourceId()), "REPEATED_ERROR_LOGS", "WARNING", 1, 15, true);
        createRule(projectA.getId(), null, null, "REPEATED_ERROR_LOGS", "WARNING", 0, 15, true);
        createRule(projectA.getId(), null, null, "REPEATED_ERROR_LOGS", "WARNING", 1, 0, true);
        // Custom rule scoped strictly to webhook:<customSrc.sourceId> with threshold=2, window=15m
        createRule(projectA.getId(), null, "webhook:" + customSrc.getSourceId(), "REPEATED_ERROR_LOGS", "HIGH", 2, 15, true);

        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size());
        Alert alert = alerts.get(0);
        assertEquals(projectA.getId(), alert.getProjectId());
        assertEquals("webhook:" + customSrc.getSourceId(), alert.getResource());
        assertEquals("HIGH", alert.getSeverity());
        assertTrue(isCorrelationPending(alert.getId()));
    }

    @Test
    void respectsCooldownAfterResolvedAlertAndTruncatesLongServiceName() {
        String longName = "webhook-service-".repeat(12); // > 120 chars
        LogSourceEntity src = createSource(projectA, "pub-cooldown", longName, "WEBHOOK", true);
        createRule(projectA.getId(), null, "webhook:" + src.getSourceId(), "REPEATED_ERROR_LOGS", "WARNING", 1, 5, true);

        LocalDateTime now = LocalDateTime.now();
        persistLog(projectA, null, "WEBHOOK", "svc", "ERROR", "e1", now.minusSeconds(10),
                "{\"logSourceId\":\"" + src.getSourceId() + "\"}");

        Alert recentResolved = new Alert();
        recentResolved.setProjectId(projectA.getId());
        recentResolved.setResource("webhook:" + src.getSourceId());
        recentResolved.setEventType("REPEATED_ERROR_LOGS");
        recentResolved.setSeverity("WARNING");
        recentResolved.setStatus("RESOLVED");
        recentResolved.setCreatedAt(now.minusMinutes(10));
        recentResolved.setResolvedAt(now.minusMinutes(2));
        em.persist(recentResolved);
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        assertEquals(1, alertRepository.findAll().size(), "resolved alert within 5m cooldown must suppress new alert");

        // Move resolved_at past the 5-minute cooldown window.
        Alert persisted = alertRepository.findById(recentResolved.getId()).orElseThrow();
        persisted.setResolvedAt(now.minusMinutes(6));
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();
        em.clear();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(2, alerts.size(), "new alert must be queued after cooldown expires");
        Alert active = alerts.stream().filter(a -> "ACTIVE".equals(a.getStatus())).findFirst().orElseThrow();
        assertEquals("webhook:" + src.getSourceId(), active.getResource());
        assertEquals(120, active.getService().length());
        assertTrue(isCorrelationPending(active.getId()));
        verifyNoInteractions(eventPublisher);
    }

    @Test
    void redactsSecretsInWebhookSourceNameBeforeQueueingAlert() {
        LogSourceEntity src = createSource(projectA, "pub-secret", "checkout password=super-secret-value", "WEBHOOK", true);
        createRule(projectA.getId(), null, "webhook:" + src.getSourceId(), "REPEATED_ERROR_LOGS", "WARNING", 1, 5, true);
        LocalDateTime now = LocalDateTime.now();
        persistLog(projectA, null, "WEBHOOK", "checkout", "ERROR", "e1", now.minusSeconds(10),
                "{\"logSourceId\":\"" + src.getSourceId() + "\"}");
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size());
        Alert alert = alerts.get(0);
        assertFalse(alert.getService().contains("super-secret-value"));
        assertFalse(alert.getMessage().contains("super-secret-value"));
        assertTrue(alert.getMessage().contains("********"));
        assertTrue(alert.getMessage().contains("1 severe logs"));
        assertTrue(alert.getMessage().contains("5 min"));
    }

    @Test
    void matchesExactWebhookSourceAcrossValidJsonFormattingVariations() {
        LogSourceEntity src = createSource(projectA, "pub-json", "json-src", "WEBHOOK", true);
        createRule(projectA.getId(), null, "webhook:" + src.getSourceId(), "REPEATED_ERROR_LOGS", "WARNING", 4, 5, true);
        long id = src.getSourceId();
        LocalDateTime now = LocalDateTime.now();

        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "compact", now.minusSeconds(10),
                "{\"logSourceId\":\"" + id + "\"}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "pretty", now.minusSeconds(10),
                "{\n  \"other\": true,\n  \"logSourceId\"\t:\n  \"" + id + "\"\n}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "FATAL", "numeric", now.minusSeconds(10),
                "{\"logSourceId\": " + id + ", \"service\": \"json-src\"}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "CRITICAL", "unicode-key", now.minusSeconds(10),
                "{\"\\u006cogSourceId\":\"" + id + "\"}");
        // Non-matching entries must not count.
        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "prefix", now.minusSeconds(10),
                "{\"logSourceId\":\"" + id + "0\"}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "float", now.minusSeconds(10),
                "{\"logSourceId\":" + id + ".0}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "nested", now.minusSeconds(10),
                "{\"nested\":{\"logSourceId\":\"" + id + "\"}}");
        persistLog(projectA, null, "WEBHOOK", "json-src", "ERROR", "malformed", now.minusSeconds(10),
                "{\"logSourceId\":\"" + id + "\" trailing");
        em.flush();
        em.clear();

        evaluator.evaluateRules();
        em.flush();

        List<Alert> alerts = alertRepository.findAll();
        assertEquals(1, alerts.size());
        assertTrue(alerts.get(0).getMessage().contains("4 severe logs"), alerts.get(0).getMessage());
    }

    @Test
    void ordersResolvedAlertsByResolvedAtDescForCooldown() {
        LocalDateTime now = LocalDateTime.now();

        Alert newerCreatedOlderResolved = new Alert();
        newerCreatedOlderResolved.setProjectId(projectA.getId());
        newerCreatedOlderResolved.setResource("webhook:99");
        newerCreatedOlderResolved.setEventType("REPEATED_ERROR_LOGS");
        newerCreatedOlderResolved.setSeverity("WARNING");
        newerCreatedOlderResolved.setStatus("RESOLVED");
        newerCreatedOlderResolved.setCreatedAt(now.minusMinutes(2));
        newerCreatedOlderResolved.setResolvedAt(now.minusMinutes(30));

        Alert olderCreatedNewerResolved = new Alert();
        olderCreatedNewerResolved.setProjectId(projectA.getId());
        olderCreatedNewerResolved.setResource("webhook:99");
        olderCreatedNewerResolved.setEventType("REPEATED_ERROR_LOGS");
        olderCreatedNewerResolved.setSeverity("WARNING");
        olderCreatedNewerResolved.setStatus("RESOLVED");
        olderCreatedNewerResolved.setCreatedAt(now.minusHours(2));
        olderCreatedNewerResolved.setResolvedAt(now.minusMinutes(1));

        em.persist(newerCreatedOlderResolved);
        em.persist(olderCreatedNewerResolved);
        em.flush();
        em.clear();

        List<Alert> ordered = alertRepository.findMatchingAlerts(
                projectA.getId(), "webhook:99", "REPEATED_ERROR_LOGS", "RESOLVED");
        assertEquals(2, ordered.size());
        assertEquals(olderCreatedNewerResolved.getId(), ordered.get(0).getId());
    }
}

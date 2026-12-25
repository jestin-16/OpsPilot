package com.opspilot.controller;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.opspilot.connector.LogEntry;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.enums.ProviderType;
import com.opspilot.projectlogs.LogHub;
import com.opspilot.projectlogs.LogIngestService;
import com.opspilot.projectlogs.LogMapper;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.service.AiAssistantService;
import com.opspilot.service.FieldMappingService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.Disposable;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class GenericWebhookIngestControllerTest {

    private static final String DEFAULT_MAPPING = """
            {
              "message": "$.msg",
              "logLevel": "$.level",
              "sourceService": "$.service",
              "timestamp": "$.ts"
            }
            """;

    private LogSourceRepository logSourceRepository;
    private LogRepository logRepository;
    private ProjectRepository projectRepository;
    private AiAssistantService aiAssistantService;
    private LogHub logHub;
    private FieldMappingService fieldMappingService;
    private GenericWebhookIngestController controller;

    private ExecutorService executor;
    private List<CountDownLatch> pendingTasks;
    private List<LogEntry> liveEvents;
    private Disposable subscription;
    private AtomicLong idSequence;

    @BeforeEach
    void setUp() {
        logSourceRepository = mock(LogSourceRepository.class);
        logRepository = mock(LogRepository.class);
        projectRepository = mock(ProjectRepository.class);
        aiAssistantService = mock(AiAssistantService.class);
        logHub = new LogHub();
        fieldMappingService = new FieldMappingService();
        LogIngestService logIngestService = new LogIngestService(logRepository, projectRepository, logHub, aiAssistantService);

        controller = new GenericWebhookIngestController();
        ReflectionTestUtils.setField(controller, "logSourceRepository", logSourceRepository);
        ReflectionTestUtils.setField(controller, "logRepository", logRepository);
        ReflectionTestUtils.setField(controller, "fieldMappingService", fieldMappingService);
        ReflectionTestUtils.setField(controller, "logIngestService", logIngestService);

        executor = Executors.newSingleThreadExecutor();
        pendingTasks = new CopyOnWriteArrayList<>();
        controller.setIngestExecutor(task -> {
            CountDownLatch latch = new CountDownLatch(1);
            pendingTasks.add(latch);
            executor.execute(() -> {
                try {
                    task.run();
                } finally {
                    latch.countDown();
                }
            });
        });

        Project ref = new Project();
        ref.setId(42L);
        when(projectRepository.getReferenceById(42L)).thenReturn(ref);

        idSequence = new AtomicLong(500);
        when(logRepository.saveAll(anyList())).thenAnswer(inv -> {
            List<LogEntity> rows = inv.getArgument(0);
            rows.forEach(r -> r.setLogId(idSequence.incrementAndGet()));
            return rows;
        });

        liveEvents = new CopyOnWriteArrayList<>();
        subscription = logHub.stream(42L).subscribe(liveEvents::add);
    }

    @AfterEach
    void tearDown() {
        if (subscription != null) {
            subscription.dispose();
        }
        executor.shutdownNow();
    }

    private void awaitAsyncWork() throws InterruptedException {
        assertFalse(pendingTasks.isEmpty(), "expected an async webhook task to be scheduled");
        for (CountDownLatch latch : pendingTasks) {
            assertTrue(latch.await(5, TimeUnit.SECONDS), "async webhook task did not finish in time");
        }
    }

    private LogSourceEntity source(Long sourceId, String publicId, Long projectId, String authMethod, String authConfig) {
        LogSourceEntity s = new LogSourceEntity();
        s.setSourceId(sourceId);
        s.setPublicId(publicId);
        s.setSourceName("webhook-src");
        s.setIngestionMode("WEBHOOK");
        s.setFieldMapping(DEFAULT_MAPPING);
        s.setAuthMethod(authMethod);
        s.setAuthConfig(authConfig);
        s.setIsActive(true);
        if (projectId != null) {
            Project project = new Project();
            project.setId(projectId);
            s.setProject(project);
        }
        return s;
    }

    private MockHttpServletRequest secretRequest(String header, String value) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        if (header != null && value != null) {
            req.addHeader(header, value);
        }
        return req;
    }

    @Test
    void singleJsonObject_ingestsMaskedStoredRowAndMatchingLiveEventWithAiMetadata() throws Exception {
        LogSourceEntity src = source(99L, "pub-1", 42L, "HEADER_SECRET",
                "{\"headerName\":\"x-webhook-secret\",\"secretValue\":\"s3cr3t\"}");
        when(logSourceRepository.findByPublicId("pub-1")).thenReturn(Optional.of(src));
        when(aiAssistantService.classify(anyString())).thenReturn(Map.of(
                "category", "DATABASE_CONTENTION",
                "severity", "HIGH",
                "confidence", 0.96
        ));

        String payload = """
                {"msg":"DB failure password=hunter2","level":"CRITICAL","service":"billing-api","ts":"2026-12-20T10:15:30Z","projectId":999,"integrationId":888}
                """;
        ResponseEntity<String> response = controller.handleWebhook("pub-1", payload, secretRequest("x-webhook-secret", "s3cr3t"));
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("Accepted", response.getBody());

        awaitAsyncWork();

        ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository, times(1)).saveAll(savedCaptor.capture());
        verify(logRepository, never()).save(any(LogEntity.class));

        List<LogEntity> stored = savedCaptor.getValue();
        assertEquals(1, stored.size());
        LogEntity row = stored.get(0);
        assertEquals(501L, row.getLogId());
        assertEquals(42L, row.getProject().getId());
        assertNull(row.getDeployment());
        assertNull(row.getIntegrationId(), "log source ID must never be stored as integrationId");
        assertEquals("WEBHOOK", row.getSourceType());
        assertEquals("billing-api", row.getSourceService());
        assertEquals("ERROR", row.getLogLevel());
        assertEquals(LocalDateTime.ofInstant(Instant.parse("2026-12-20T10:15:30Z"), ZoneId.systemDefault()), row.getTimestamp());
        assertFalse(row.getMessage().contains("hunter2"));
        assertTrue(row.getMessage().contains("********"));

        LogEntry storedAsEntry = LogMapper.toEntry(row);
        assertEquals("DATABASE_CONTENTION", storedAsEntry.getMetadata().get("ai_category"));
        assertEquals("HIGH", storedAsEntry.getMetadata().get("ai_severity"));
        assertEquals("0.96", storedAsEntry.getMetadata().get("ai_confidence"));
        assertEquals("99", storedAsEntry.getMetadata().get("logSourceId"));
        assertEquals("pub-1", storedAsEntry.getMetadata().get("logSourcePublicId"));
        assertEquals("generic-ingest", storedAsEntry.getMetadata().get("providerSource"));

        assertEquals(1, liveEvents.size());
        LogEntry live = liveEvents.get(0);
        assertEquals("501", live.getId());
        assertEquals(42L, live.getProjectId());
        assertNull(live.getIntegrationId());
        assertEquals(ProviderType.WEBHOOK, live.getSourceType());
        assertEquals("ERROR", live.getLevel());
        assertEquals(Instant.parse("2026-12-20T10:15:30Z"), live.getTimestamp());
        assertEquals(row.getMessage(), live.getMessage());
        assertEquals("DATABASE_CONTENTION", live.getMetadata().get("ai_category"));
        assertEquals("HIGH", live.getMetadata().get("ai_severity"));
        assertEquals("0.96", live.getMetadata().get("ai_confidence"));
        verify(aiAssistantService).classify(row.getMessage());
    }

    @Test
    void jsonArray_batchesValidObjectsAndSkipsNonObjects() throws Exception {
        LogSourceEntity src = source(15L, "pub-arr", 42L, "NONE", null);
        when(logSourceRepository.findByPublicId("pub-arr")).thenReturn(Optional.of(src));
        when(aiAssistantService.classifyBatch(anyList())).thenReturn(Map.of(
                "results", List.of(
                        Map.of("category", "KUBERNETES_OOM_KILLED", "severity", "CRITICAL", "confidence", 0.98),
                        Map.of("category", "NETWORK_TIMEOUT", "severity", "HIGH", "confidence", 0.91)
                )
        ));

        String payload = """
                [
                  {"msg":"oom token=abc123","level":"ERROR","service":"worker","ts":"1714557600"},
                  "not-an-object",
                  {"msg":"upstream timeout","level":"FATAL"}
                ]
                """;
        ResponseEntity<String> response = controller.handleWebhook("pub-arr", payload, new MockHttpServletRequest());
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("Accepted", response.getBody());

        awaitAsyncWork();

        ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository, times(1)).saveAll(savedCaptor.capture());
        verify(logRepository, never()).save(any(LogEntity.class));

        List<LogEntity> stored = savedCaptor.getValue();
        assertEquals(2, stored.size());
        assertFalse(stored.get(0).getMessage().contains("abc123"));
        assertEquals(LocalDateTime.ofInstant(Instant.ofEpochSecond(1714557600L), ZoneId.systemDefault()), stored.get(0).getTimestamp());
        assertEquals("worker", stored.get(0).getSourceService());
        assertEquals("webhook-src", stored.get(1).getSourceService());

        assertEquals(2, liveEvents.size());
        assertEquals(List.of("501", "502"), liveEvents.stream().map(LogEntry::getId).toList());
        assertEquals("KUBERNETES_OOM_KILLED", LogMapper.toEntry(stored.get(0)).getMetadata().get("ai_category"));
        assertEquals("KUBERNETES_OOM_KILLED", liveEvents.get(0).getMetadata().get("ai_category"));
        assertEquals("NETWORK_TIMEOUT", LogMapper.toEntry(stored.get(1)).getMetadata().get("ai_category"));
        assertEquals("NETWORK_TIMEOUT", liveEvents.get(1).getMetadata().get("ai_category"));
    }

    @Test
    void prettyPrintedJsonObject_producesSingleStoredRowAndSingleLiveEvent() throws Exception {
        LogSourceEntity src = source(16L, "pub-pretty", 42L, "NONE", null);
        when(logSourceRepository.findByPublicId("pub-pretty")).thenReturn(Optional.of(src));

        String payload = """
                {
                  "msg": "pretty printed info log",
                  "level": "WARNING",
                  "service": "orders",
                  "ts": "2026-12-20T12:00:00+05:30"
                }
                """;
        ResponseEntity<String> response = controller.handleWebhook("pub-pretty", payload, new MockHttpServletRequest());
        assertEquals(HttpStatus.OK, response.getStatusCode());
        awaitAsyncWork();

        ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository, times(1)).saveAll(savedCaptor.capture());
        assertEquals(1, savedCaptor.getValue().size());
        assertEquals("WARN", savedCaptor.getValue().get(0).getLogLevel());
        assertEquals(1, liveEvents.size());
        assertEquals("501", liveEvents.get(0).getId());
        assertEquals(Instant.parse("2026-12-20T06:30:00Z"), liveEvents.get(0).getTimestamp());
        verifyNoInteractions(aiAssistantService);
    }

    @Test
    void ndjsonStartingWithOpenBrace_ingestsEveryValidLineAndDropsMalformedWithoutLoggingRawPayload() throws Exception {
        LogSourceEntity src = source(17L, "pub-ndjson", 42L, "NONE", null);
        when(logSourceRepository.findByPublicId("pub-ndjson")).thenReturn(Optional.of(src));

        Logger controllerLogger = (Logger) LoggerFactory.getLogger(GenericWebhookIngestController.class);
        Logger mapperLogger = (Logger) LoggerFactory.getLogger(FieldMappingService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        controllerLogger.addAppender(appender);
        mapperLogger.addAppender(appender);
        try {
            String payload = "{\"msg\":\"first api_key=sk-live-1\",\"level\":\"INFO\"}\n"
                    + "\n"
                    + "{malformed secret=raw-payload-secret\n"
                    + "plain garbage line secret=another-raw-secret\n"
                    + "{\"msg\":\"second line\",\"level\":\"DEBUG\"}\n";

            ResponseEntity<String> response = controller.handleWebhook("pub-ndjson", payload, new MockHttpServletRequest());
            assertEquals(HttpStatus.OK, response.getStatusCode());
            awaitAsyncWork();

            ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
            verify(logRepository, times(1)).saveAll(savedCaptor.capture());
            List<LogEntity> stored = savedCaptor.getValue();
            assertEquals(2, stored.size());
            assertFalse(stored.get(0).getMessage().contains("sk-live-1"));
            assertEquals("INFO", stored.get(0).getLogLevel());
            assertEquals("DEBUG", stored.get(1).getLogLevel());

            assertEquals(2, liveEvents.size());
            assertEquals(List.of("501", "502"), liveEvents.stream().map(LogEntry::getId).toList());
            assertEquals(stored.get(0).getMessage(), liveEvents.get(0).getMessage());
            assertEquals(stored.get(1).getMessage(), liveEvents.get(1).getMessage());

            for (ILoggingEvent event : appender.list) {
                String rendered = event.getFormattedMessage();
                assertFalse(rendered.contains("raw-payload-secret"), "raw payload leaked in log: " + rendered);
                assertFalse(rendered.contains("another-raw-secret"), "raw payload leaked in log: " + rendered);
                assertFalse(rendered.contains("sk-live-1"), "secret leaked in log: " + rendered);
            }
        } finally {
            controllerLogger.detachAppender(appender);
            mapperLogger.detachAppender(appender);
        }
    }

    @Test
    void inactiveMissingAndNonWebhookSourcesAreRejectedWithoutSaving() {
        LogSourceEntity inactive = source(1L, "inactive", 42L, "NONE", null);
        inactive.setIsActive(false);
        when(logSourceRepository.findByPublicId("inactive")).thenReturn(Optional.of(inactive));

        LogSourceEntity nullActive = source(2L, "null-active", 42L, "NONE", null);
        nullActive.setIsActive(null);
        when(logSourceRepository.findByPublicId("null-active")).thenReturn(Optional.of(nullActive));

        LogSourceEntity poll = source(3L, "poll", 42L, "NONE", null);
        poll.setIngestionMode("POLL");
        when(logSourceRepository.findByPublicId("poll")).thenReturn(Optional.of(poll));

        when(logSourceRepository.findByPublicId("missing")).thenReturn(Optional.empty());

        assertEquals(HttpStatus.NOT_FOUND, controller.handleWebhook("inactive", "{\"msg\":\"x\"}", new MockHttpServletRequest()).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, controller.handleWebhook("null-active", "{\"msg\":\"x\"}", new MockHttpServletRequest()).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, controller.handleWebhook("missing", "{\"msg\":\"x\"}", new MockHttpServletRequest()).getStatusCode());
        assertEquals(HttpStatus.BAD_REQUEST, controller.handleWebhook("poll", "{\"msg\":\"x\"}", new MockHttpServletRequest()).getStatusCode());

        assertTrue(pendingTasks.isEmpty());
        verifyNoInteractions(logRepository, projectRepository, aiAssistantService);
        assertTrue(liveEvents.isEmpty());
    }

    @Test
    void authenticationMethodsEnforceSecretsAndSupportValidRequests() throws Exception {
        LogSourceEntity headerSrc = source(10L, "hdr", 42L, "HEADER_SECRET",
                "{\"headerName\":\"x-api-token\",\"secretValue\":\"top-secret\"}");
        when(logSourceRepository.findByPublicId("hdr")).thenReturn(Optional.of(headerSrc));
        assertEquals(HttpStatus.UNAUTHORIZED, controller.handleWebhook("hdr", "{\"msg\":\"x\"}",
                secretRequest("x-api-token", "wrong")).getStatusCode());
        assertEquals(HttpStatus.UNAUTHORIZED, controller.handleWebhook("hdr", "{\"msg\":\"x\"}",
                new MockHttpServletRequest()).getStatusCode());

        LogSourceEntity bearerSrc = source(11L, "bearer", 42L, "BEARER_TOKEN", "{\"token\":\"tok-123\"}");
        when(logSourceRepository.findByPublicId("bearer")).thenReturn(Optional.of(bearerSrc));
        assertEquals(HttpStatus.UNAUTHORIZED, controller.handleWebhook("bearer", "{\"msg\":\"x\"}",
                secretRequest("Authorization", "Bearer nope")).getStatusCode());
        assertEquals(HttpStatus.OK, controller.handleWebhook("bearer", "{\"msg\":\"bearer ok\"}",
                secretRequest("Authorization", "Bearer tok-123")).getStatusCode());

        String validBasic = Base64.getEncoder().encodeToString("ops:pw!".getBytes(StandardCharsets.UTF_8));
        LogSourceEntity basicSrc = source(12L, "basic", 42L, "BASIC_AUTH", "{\"username\":\"ops\",\"password\":\"pw!\"}");
        when(logSourceRepository.findByPublicId("basic")).thenReturn(Optional.of(basicSrc));
        assertEquals(HttpStatus.UNAUTHORIZED, controller.handleWebhook("basic", "{\"msg\":\"x\"}",
                secretRequest("Authorization", "Basic bad")).getStatusCode());
        assertEquals(HttpStatus.OK, controller.handleWebhook("basic", "{\"msg\":\"basic ok\"}",
                secretRequest("Authorization", "Basic " + validBasic)).getStatusCode());

        LogSourceEntity missingConfig = source(13L, "nocfg", 42L, "HEADER_SECRET", null);
        when(logSourceRepository.findByPublicId("nocfg")).thenReturn(Optional.of(missingConfig));
        assertEquals(HttpStatus.UNAUTHORIZED, controller.handleWebhook("nocfg", "{\"msg\":\"x\"}",
                new MockHttpServletRequest()).getStatusCode());

        awaitAsyncWork();
        assertEquals(2, liveEvents.size());
    }

    @Test
    void legacyNumericSourceIdResolvesSourceWithoutTreatingItAsIntegrationId() throws Exception {
        LogSourceEntity src = source(77L, "uuid-77", 42L, "NONE", null);
        when(logSourceRepository.findByPublicId("77")).thenReturn(Optional.empty());
        when(logSourceRepository.findById(77L)).thenReturn(Optional.of(src));

        ResponseEntity<String> response = controller.handleWebhook("77", "{\"msg\":\"legacy ok\",\"level\":\"INFO\"}",
                new MockHttpServletRequest());
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("Accepted", response.getBody());
        awaitAsyncWork();

        ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository).saveAll(savedCaptor.capture());
        LogEntity stored = savedCaptor.getValue().get(0);
        assertNull(stored.getIntegrationId());
        assertEquals("77", LogMapper.toEntry(stored).getMetadata().get("logSourceId"));
        assertEquals("uuid-77", LogMapper.toEntry(stored).getMetadata().get("logSourcePublicId"));
        assertEquals(1, liveEvents.size());
        assertNull(liveEvents.get(0).getIntegrationId());
    }

    @Test
    void sourceWithoutProjectSavesMaskedDirectlyAndSkipsBatchIngestAndLiveHub() throws Exception {
        LogSourceEntity orphan = source(21L, "orphan", null, "NONE", null);
        when(logSourceRepository.findByPublicId("orphan")).thenReturn(Optional.of(orphan));

        ResponseEntity<String> response = controller.handleWebhook("orphan",
                "{\"msg\":\"orphan password=secretval\",\"level\":\"ERROR\"}", new MockHttpServletRequest());
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("Accepted", response.getBody());
        awaitAsyncWork();

        verify(projectRepository, never()).getReferenceById(anyLong());
        verify(logRepository, never()).saveAll(anyList());
        verifyNoInteractions(aiAssistantService);

        ArgumentCaptor<LogEntity> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository, times(1)).save(savedCaptor.capture());
        LogEntity saved = savedCaptor.getValue();
        assertNull(saved.getProject());
        assertNull(saved.getDeployment());
        assertEquals("WEBHOOK", saved.getSourceType());
        assertFalse(saved.getMessage().contains("secretval"));
        assertTrue(liveEvents.isEmpty());
    }

    @Test
    void unavailableClassifierAndSevereCapPreserveAllRowsAndOnlyClassifyFirstFiveSevereEntries() throws Exception {
        LogSourceEntity src = source(30L, "pub-cap", 42L, "NONE", null);
        when(logSourceRepository.findByPublicId("pub-cap")).thenReturn(Optional.of(src));
        when(aiAssistantService.classifyBatch(anyList())).thenThrow(new RuntimeException("ai-service offline"));
        when(aiAssistantService.classify(anyString())).thenThrow(new RuntimeException("ai-service offline"));

        StringBuilder ndjson = new StringBuilder();
        for (int i = 1; i <= 7; i++) {
            ndjson.append("{\"msg\":\"severe error ").append(i).append("\",\"level\":\"ERROR\"}\n");
        }
        ResponseEntity<String> response = controller.handleWebhook("pub-cap", ndjson.toString(), new MockHttpServletRequest());
        assertEquals(HttpStatus.OK, response.getStatusCode());
        awaitAsyncWork();

        ArgumentCaptor<List<String>> batchCaptor = ArgumentCaptor.captor();
        verify(aiAssistantService, times(1)).classifyBatch(batchCaptor.capture());
        assertEquals(List.of(
                "severe error 1",
                "severe error 2",
                "severe error 3",
                "severe error 4",
                "severe error 5"
        ), batchCaptor.getValue(), "severe AI enrichment cap must remain 5 per batch");
        verify(aiAssistantService, times(5)).classify(anyString());

        ArgumentCaptor<List<LogEntity>> savedCaptor = ArgumentCaptor.captor();
        verify(logRepository, times(1)).saveAll(savedCaptor.capture());
        List<LogEntity> stored = savedCaptor.getValue();
        assertEquals(7, stored.size());
        assertEquals(7, liveEvents.size());
        for (int i = 0; i < 7; i++) {
            assertEquals(String.valueOf(stored.get(i).getLogId()), liveEvents.get(i).getId());
            assertNull(LogMapper.toEntry(stored.get(i)).getMetadata().get("ai_category"));
            assertNull(liveEvents.get(i).getMetadata().get("ai_category"));
        }
    }
}

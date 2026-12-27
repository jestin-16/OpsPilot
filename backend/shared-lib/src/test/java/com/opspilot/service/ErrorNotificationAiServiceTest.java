package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.NotificationRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ErrorNotificationAiServiceTest {

    @Mock
    private NotificationRepository notificationRepository;

    @InjectMocks
    private ErrorNotificationAiService service;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(service, "aiServiceUrl", "");
    }

    @Test
    void enrichAndSaveNotification_populatesAiExplanationAndRemediationOnFallback() {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        NotificationEntity notif = new NotificationEntity();
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("k8s");
        notif.setMessage("Pod billing-api entered CrashLoopBackOff due to BeanCreationException");

        NotificationEntity saved = service.enrichAndSaveNotification(notif, "billing-api", "billing-api-pod", null);

        assertEquals("KUBERNETES", saved.getSourceType());
        assertNotNull(saved.getTitle());
        assertTrue(saved.getAiExplanation().contains("billing-api"));
        assertTrue(saved.getAiRemediation().contains("kubectl logs"));
    }

    @Test
    void normalizeSourceType_infersExpectedToolFromMessage() {
        assertEquals("DOCKER", ErrorNotificationAiService.normalizeSourceType(null, "SYSTEM_ALERT", "Container exited 137", null));
        assertEquals("BLACKBOX", ErrorNotificationAiService.normalizeSourceType(null, "SYSTEM_ALERT", "Blackbox probe TLS timeout", null));
        assertEquals("DEPLOYMENT", ErrorNotificationAiService.normalizeSourceType(null, "DEPLOYMENT_FAILED", "Rollout failed", null));
        assertEquals("INCIDENT", ErrorNotificationAiService.normalizeSourceType(null, "INCIDENT_OPENED", "Service degraded", null));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "KUBERNETES", "DOCKER", "BLACKBOX", "GITHUB_ACTIONS", "GITLAB", "GITLAB_CI", "JENKINS", "SLO",
            "CAPACITY_COST", "ANOMALY", "DEPLOYMENT", "INCIDENT",
            "PROMETHEUS", "SYSTEM_LOGS", "PULL_REQUEST"
    })
    void canonicalSourceTypes_surviveEnrichmentAndReanalysisUnchanged(String canonical) {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        NotificationEntity notif = new NotificationEntity();
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType(canonical);
        notif.setMessage("GitHub pipeline restarted a pod");

        NotificationEntity enriched = service.enrichAndSaveNotification(notif, "demo", "svc", "GitHub pipeline restarted a pod");
        assertEquals(canonical, enriched.getSourceType(), "enrich changed " + canonical);

        NotificationEntity reanalyzed = service.analyzeExisting(enriched);
        assertEquals(canonical, reanalyzed.getSourceType(), "re-analysis changed " + canonical);
    }

    @Test
    void analyzeExisting_masksLegacySecretsInFallbackExplanation() {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        NotificationEntity notif = new NotificationEntity();
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("SYSTEM_LOGS");
        notif.setMessage("DB auth failed password=super-secret-legacy-pw");

        NotificationEntity reanalyzed = service.analyzeExisting(notif);

        assertNotNull(reanalyzed.getAiExplanation());
        assertFalse(reanalyzed.getAiExplanation().contains("super-secret-legacy-pw"));
    }

    @Test
    void deterministicFallback_ignoresKeywordsInsideSourceProjectOrResourceNames() {
        ErrorNotificationAiService.AiErrorInsight webhookInsight = ErrorNotificationAiService.deterministicFallback(
                "SYSTEM_LOGS",
                "Repeated error logs detected for source 'oomkilled-watcher' (webhook:7): 5 severe logs observed in the last 5 min (threshold: 5).",
                "oomkilled-project",
                "webhook:7"
        );
        assertEquals("SYSTEM_LOGS_ERROR", webhookInsight.category());

        ErrorNotificationAiService.AiErrorInsight hikariInsight = ErrorNotificationAiService.deterministicFallback(
                "SYSTEM_LOGS",
                "Repeated error logs detected for source 'hikari-proxy' (webhook:9): 5 severe logs observed in the last 5 min (threshold: 5).",
                "billing",
                "webhook:9"
        );
        assertEquals("SYSTEM_LOGS_ERROR", hikariInsight.category());

        ErrorNotificationAiService.AiErrorInsight k8sSourceInsight = ErrorNotificationAiService.deterministicFallback(
                "KUBERNETES",
                "Readiness probe failed on crashloop-demo",
                "crashloop-app",
                "crashloop-demo"
        );
        assertEquals("KUBERNETES_ERROR", k8sSourceInsight.category());

        ErrorNotificationAiService.AiErrorInsight realCrash = ErrorNotificationAiService.deterministicFallback(
                "KUBERNETES",
                "Pod api-0 entered CrashLoopBackOff",
                "billing",
                "api-0"
        );
        assertEquals("KUBERNETES_CRASHLOOP_BACKOFF", realCrash.category());
    }

    @Test
    void enrichAndSaveNotification_truncatesOversizedLegacyMessageAndTitleSafely() {
        when(notificationRepository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        NotificationEntity notif = new NotificationEntity();
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("SYSTEM_LOGS");
        notif.setTitle("T".repeat(700));
        notif.setMessage("x".repeat(1020) + "🚨" + "y".repeat(2000));

        NotificationEntity saved = service.enrichAndSaveNotification(notif, "demo", "svc", null);
        assertTrue(saved.getMessage().length() <= ErrorNotificationAiService.MAX_MESSAGE_LENGTH);
        assertTrue(saved.getMessage().endsWith("..."));
        assertFalse(Character.isHighSurrogate(saved.getMessage().charAt(saved.getMessage().length() - 4)));
        assertTrue(saved.getTitle().length() <= ErrorNotificationAiService.MAX_TITLE_LENGTH);
        assertTrue(saved.getTitle().endsWith("..."));
    }

    @ParameterizedTest
    @CsvSource({
            "ci, GITHUB_ACTIONS",
            "CI/CD, GITHUB_ACTIONS",
            "CI_CD, GITHUB_ACTIONS",
            "CI-CD, GITHUB_ACTIONS",
            "CICD, GITHUB_ACTIONS",
            "circleci, GITHUB_ACTIONS",
            "github, GITHUB_ACTIONS",
            "gitlab, GITLAB",
            "GITLAB_CI, GITLAB_CI",
            "GITLAB, GITLAB",
            "jenkins, JENKINS",
            "CI_PIPELINE, GITHUB_ACTIONS",
            "k8s, KUBERNETES",
            "incident, INCIDENT",
            "INCIDENT_OPENED, INCIDENT",
            "INCIDENT_ALERT, INCIDENT",
            "PROMETHEUS_ALERT, PROMETHEUS",
            "CIRCUIT_BREAKER, CIRCUIT_BREAKER",
            "SERVICE_POLICY, SERVICE_POLICY"
    })
    void normalizeSourceType_resolvesAliasesWithoutConfusingCiSubstring(String rawSource, String expected) {
        assertEquals(expected, ErrorNotificationAiService.normalizeSourceType(rawSource, "SYSTEM_ALERT", "Neutral text", null));
    }

    @Test
    void callAiOrFallback_backsOffAfterFailureToAvoidBlockingTransactions() throws Exception {
        java.util.concurrent.atomic.AtomicInteger hits = new java.util.concurrent.atomic.AtomicInteger(0);
        com.sun.net.httpserver.HttpServer server = com.sun.net.httpserver.HttpServer.create(
                new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/ai/analyze-error", exchange -> {
            hits.incrementAndGet();
            byte[] body = "unavailable".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(503, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            ReflectionTestUtils.setField(service, "aiServiceUrl", "http://127.0.0.1:" + server.getAddress().getPort());
            var first = service.callAiOrFallback("SYSTEM_LOGS", "Alert", "HikariCP connection pool exhausted", "demo", "db", null);
            var second = service.callAiOrFallback("SYSTEM_LOGS", "Alert", "HikariCP connection pool exhausted", "demo", "db", null);
            assertEquals("DATABASE_CONTENTION", first.category());
            assertEquals("DATABASE_CONTENTION", second.category());
            assertEquals(1, hits.get(), "Second call during failure cooldown must short-circuit to fallback");
        } finally {
            server.stop(0);
        }
    }
}

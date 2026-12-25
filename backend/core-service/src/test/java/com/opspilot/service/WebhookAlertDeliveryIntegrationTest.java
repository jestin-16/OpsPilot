package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.notification.ChannelType;
import com.opspilot.notification.InAppNotificationChannel;
import com.opspilot.notification.NotificationChannel;
import com.opspilot.notification.NotificationDispatcher;
import com.opspilot.repository.AlertRepository;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@DataJpaTest(showSql = false, properties = {
        "spring.datasource.url=jdbc:h2:mem:webhookdelivery;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;INIT=CREATE DOMAIN IF NOT EXISTS JSONB AS VARCHAR(100000)",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.flyway.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "opspilot.ai.service-url="
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({
        WebhookAlertDeliveryIntegrationTest.TestBeans.class,
        AlertCorrelationQueue.class,
        IncidentCorrelationService.class,
        NotificationDispatcher.class,
        InAppNotificationChannel.class,
        ErrorNotificationAiService.class
})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class WebhookAlertDeliveryIntegrationTest {

    private static final AtomicBoolean FAIL_NEXT_INBOX_SAVE = new AtomicBoolean(false);

    @TestConfiguration
    static class TestBeans {
        @Bean
        ObjectMapper objectMapper() {
            return new ObjectMapper();
        }

        @Bean
        NotificationChannel emailChannel() {
            NotificationChannel mock = mock(NotificationChannel.class);
            when(mock.getChannelType()).thenReturn(ChannelType.EMAIL);
            return mock;
        }

        @Bean
        NotificationChannel slackChannel() {
            NotificationChannel mock = mock(NotificationChannel.class);
            when(mock.getChannelType()).thenReturn(ChannelType.SLACK);
            return mock;
        }

        @Bean
        static BeanPostProcessor failingNotificationRepoWrapper() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (bean instanceof NotificationRepository target) {
                        return Proxy.newProxyInstance(
                                NotificationRepository.class.getClassLoader(),
                                new Class<?>[]{NotificationRepository.class},
                                (proxy, method, args) -> {
                                    if ("save".equals(method.getName()) && FAIL_NEXT_INBOX_SAVE.compareAndSet(true, false)) {
                                        throw new RuntimeException("simulated inbox DB failure");
                                    }
                                    try {
                                        return method.invoke(target, args);
                                    } catch (InvocationTargetException e) {
                                        throw e.getCause();
                                    }
                                }
                        );
                    }
                    return bean;
                }
            };
        }
    }

    @Autowired private JdbcTemplate db;
    @Autowired private AlertCorrelationQueue queue;
    @Autowired private NotificationDispatcher dispatcher;
    @Autowired private AlertRepository alertRepository;
    @Autowired private IncidentRepository incidentRepository;
    @Autowired private NotificationPolicyRepository policyRepository;
    @Autowired private NotificationDeliveryRepository deliveryRepository;
    @Autowired private NotificationRepository notificationRepository;
    @Autowired private ProjectRepository projectRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private NotificationChannel emailChannel;
    @Autowired private NotificationChannel slackChannel;

    private InvestigationWorker worker;
    private Project projectA;
    private Project projectB;

    @BeforeEach
    void setUp() {
        db.execute("ALTER TABLE alerts ADD COLUMN IF NOT EXISTS correlation_failed_at TIMESTAMP");
        db.execute("ALTER TABLE incidents ADD COLUMN IF NOT EXISTS investigation_pending BOOLEAN NOT NULL DEFAULT TRUE");
        db.execute("""
                CREATE TABLE IF NOT EXISTS alert_correlation_configs (
                    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                    project_id BIGINT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
                    correlation_window_minutes INTEGER NOT NULL DEFAULT 15,
                    blast_radius_weight INTEGER NOT NULL DEFAULT 2,
                    critical_services TEXT,
                    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """);
        db.execute("""
                CREATE TABLE IF NOT EXISTS alert_recurrence_stats (
                    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    environment VARCHAR(50) NOT NULL DEFAULT '',
                    service_or_resource VARCHAR(255) NOT NULL,
                    event_type VARCHAR(100) NOT NULL,
                    occurrence_count BIGINT NOT NULL DEFAULT 0,
                    incident_count BIGINT NOT NULL DEFAULT 0,
                    last_seen_at TIMESTAMP NOT NULL,
                    UNIQUE (project_id, environment, service_or_resource, event_type)
                )
                """);

        // Clean committed rows between tests since @Transactional(NOT_SUPPORTED) commits directly.
        db.execute("DELETE FROM notification_deliveries");
        db.execute("DELETE FROM notifications");
        db.execute("DELETE FROM notification_policies");
        db.execute("DELETE FROM alert_recurrence_stats");
        db.execute("DELETE FROM alert_correlation_configs");
        db.execute("DELETE FROM alerts");
        db.execute("DELETE FROM incidents");
        db.execute("DELETE FROM projects");
        db.execute("DELETE FROM users");

        FAIL_NEXT_INBOX_SAVE.set(false);
        clearInvocations(emailChannel, slackChannel);

        worker = new InvestigationWorker(
                db,
                mock(InvestigationService.class),
                mock(ProjectMetrics.class),
                mock(AnomalyRecorder.class),
                queue
        );

        User ownerA = new User();
        ownerA.setName("Owner A");
        ownerA.setEmail("owner-a@example.com");
        ownerA.setPasswordHash("x");
        ownerA = userRepository.save(ownerA);

        User ownerB = new User();
        ownerB.setName("Owner B");
        ownerB.setEmail("owner-b@example.com");
        ownerB.setPasswordHash("x");
        ownerB = userRepository.save(ownerB);

        projectA = new Project("Alpha Payments " + System.nanoTime(), null, null, ownerA, "Active");
        projectA.setEnvironment("staging");
        projectA = projectRepository.save(projectA);

        projectB = new Project("Beta Orders " + System.nanoTime(), null, null, ownerB, "Active");
        projectB.setEnvironment("prod");
        projectB = projectRepository.save(projectB);
    }

    private NotificationPolicy savePolicy(Long projectId, String eventType, String channels, boolean enabled, int cooldown) {
        NotificationPolicy p = new NotificationPolicy();
        p.setProjectId(projectId);
        p.setEventType(eventType);
        p.setMinimumSeverity("WARNING");
        p.setSelectedChannels(channels);
        p.setEnabled(enabled);
        p.setCooldown(cooldown);
        return policyRepository.save(p);
    }

    private Alert savePendingWebhookAlert(Long projectId, String resource, String env, String service, String message) {
        Alert alert = new Alert();
        alert.setProjectId(projectId);
        alert.setResource(resource);
        alert.setEnvironment(env);
        alert.setService(service);
        alert.setEventType("REPEATED_ERROR_LOGS");
        alert.setSeverity("WARNING");
        alert.setStatus("ACTIVE");
        alert.setCreatedAt(LocalDateTime.now());
        alert.setMessage(message);
        alert.setCorrelationPending(true);
        return alertRepository.save(alert);
    }

    private boolean isPending(Long alertId) {
        return Boolean.TRUE.equals(db.queryForObject(
                "SELECT correlation_pending FROM alerts WHERE id = ?", Boolean.class, alertId));
    }

    @Test
    void pendingWebhookBurstCreatesIncidentAndOneRedactedSystemLogsNoticeWithNoAiFallbackAndNoExternalSends() throws Exception {
        savePolicy(null, null, "IN_APP,EMAIL,SLACK", true, 5);
        Alert alert = savePendingWebhookAlert(
                projectA.getId(),
                "webhook:7",
                "staging",
                "alpha-webhook",
                "Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs (ERROR/FATAL/CRITICAL) observed in the last 5 min (threshold: 5). token=sk-live-leak"
        );

        worker.poll();

        Alert consumed = alertRepository.findById(alert.getId()).orElseThrow();
        assertFalse(isPending(alert.getId()));
        assertNotNull(consumed.getIncidentId());

        List<Incident> incidents = incidentRepository.findAll();
        assertEquals(1, incidents.size());
        Incident incident = incidents.get(0);
        assertEquals(consumed.getIncidentId(), incident.getId());
        assertEquals(projectA.getId(), incident.getProject().getId());
        assertEquals("OPEN", incident.getStatus());
        assertEquals("staging", incident.getEnvironment());
        assertEquals("alpha-webhook", incident.getAffectedService());
        assertEquals("webhook:7", incident.getAffectedResources());

        List<NotificationEntity> notices = notificationRepository.findAll();
        assertEquals(1, notices.size());
        NotificationEntity notice = notices.get(0);
        assertEquals("SYSTEM_ALERT", notice.getType());
        assertEquals("SYSTEM_LOGS", notice.getSourceType());
        assertEquals(projectA.getId(), notice.getProjectId());
        assertEquals(incident.getId(), notice.getIncidentId());
        assertNull(notice.getUser());
        assertFalse(notice.isRead());
        assertEquals("REPEATED ERROR LOGS · webhook:7", notice.getTitle());
        assertTrue(notice.getMessage().contains("alpha-webhook"));
        assertTrue(notice.getMessage().contains("webhook:7"));
        assertTrue(notice.getMessage().contains("5 severe logs"));
        assertTrue(notice.getMessage().contains("5 min"));
        assertFalse(notice.getMessage().contains("sk-live-leak"), "secret must be redacted from notification message");
        assertNotNull(notice.getAiExplanation());
        assertTrue(notice.getAiExplanation().contains("SYSTEM_LOGS"));
        assertFalse(notice.getAiExplanation().contains("sk-live-leak"), "secret must be redacted from AI fallback explanation");
        assertNotNull(notice.getAiRemediation());
        System.out.println("TRACE source=webhook:7 project=" + projectA.getId()
                + " alert=" + alert.getId()
                + " incident=" + incident.getId()
                + " notice=" + notice.getNotificationId()
                + " sourceType=" + notice.getSourceType());

        List<NotificationDelivery> deliveries = deliveryRepository.findAll();
        assertEquals(1, deliveries.size());
        assertEquals("IN_APP", deliveries.get(0).getChannel());
        assertEquals("DELIVERED", deliveries.get(0).getStatus());
        assertEquals("alert-" + alert.getId(), deliveries.get(0).getEventId());

        verify(emailChannel, never()).deliver(any(), any(), any());
        verify(slackChannel, never()).deliver(any(), any(), any());

        // Replay must be completely idempotent across worker poll, queue consume, and dispatcher replay.
        worker.poll();
        queue.consume(alert.getId());
        dispatcher.processInboxAlert(consumed);
        assertEquals(1, incidentRepository.count());
        assertEquals(1, notificationRepository.count());
        assertEquals(1, deliveryRepository.count());
    }

    @Test
    void pendingWebhookBurstJoinsExistingOpenIncidentInSameProjectAndEnvironment() {
        savePolicy(projectA.getId(), "REPEATED_ERROR_LOGS", "IN_APP", true, 5);

        Incident existing = new Incident();
        existing.setProject(projectA);
        existing.setTitle("Alert: POD_CRASHED on checkout-pod-1");
        existing.setSeverity("HIGH");
        existing.setStatus("OPEN");
        existing.setEnvironment("staging");
        existing.setAffectedService("checkout");
        existing.setAffectedResources("checkout-pod-1");
        existing.setAlertCount(1);
        existing.setStartedAt(LocalDateTime.now().minusMinutes(3));
        existing.setCorrelationKey(projectA.getId() + "|staging|checkout|POD_CRASHED");
        existing = incidentRepository.save(existing);

        Alert alert = savePendingWebhookAlert(
                projectA.getId(),
                "webhook:42",
                "staging",
                "checkout-webhook",
                "Repeated error logs detected for source 'checkout-webhook' (webhook:42): 6 severe logs (ERROR/FATAL/CRITICAL) observed in the last 5 min (threshold: 5)."
        );

        worker.poll();

        Alert consumed = alertRepository.findById(alert.getId()).orElseThrow();
        assertFalse(isPending(alert.getId()));
        assertEquals(existing.getId(), consumed.getIncidentId());
        assertEquals(1, incidentRepository.count());

        Incident updated = incidentRepository.findById(existing.getId()).orElseThrow();
        assertEquals(2, updated.getAlertCount());
        assertTrue(updated.getAffectedResources().contains("checkout-pod-1"));
        assertTrue(updated.getAffectedResources().contains("webhook:42"));

        List<NotificationEntity> notices = notificationRepository.findAll();
        assertEquals(1, notices.size());
        assertEquals("SYSTEM_LOGS", notices.get(0).getSourceType());
        assertEquals(existing.getId(), notices.get(0).getIncidentId());
        assertEquals(projectA.getId(), notices.get(0).getProjectId());
    }

    @Test
    void disabledPolicyCreatesIncidentButSendsNoInboxNotification() {
        savePolicy(null, null, "IN_APP", false, 5);
        Alert alert = savePendingWebhookAlert(
                projectA.getId(), "webhook:7", "staging", "alpha-webhook",
                "Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs observed in the last 5 min (threshold: 5)."
        );

        worker.poll();

        Alert consumed = alertRepository.findById(alert.getId()).orElseThrow();
        assertFalse(isPending(alert.getId()));
        assertNotNull(consumed.getIncidentId());
        assertEquals(1, incidentRepository.count());
        assertEquals(0, notificationRepository.count());
        assertEquals(0, deliveryRepository.count());
    }

    @Test
    void twoSeparateProjectsUnderOneGlobalPolicyReceiveSeparateIncidentsAndNotices() {
        savePolicy(null, null, "IN_APP", true, 5);
        Alert alertA = savePendingWebhookAlert(
                projectA.getId(), "webhook:7", "staging", "alpha-webhook",
                "Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs observed in the last 5 min (threshold: 5)."
        );
        Alert alertB = savePendingWebhookAlert(
                projectB.getId(), "webhook:8", "prod", "beta-webhook",
                "Repeated error logs detected for source 'beta-webhook' (webhook:8): 7 severe logs observed in the last 5 min (threshold: 5)."
        );

        worker.poll();

        Alert doneA = alertRepository.findById(alertA.getId()).orElseThrow();
        Alert doneB = alertRepository.findById(alertB.getId()).orElseThrow();
        assertFalse(isPending(alertA.getId()));
        assertFalse(isPending(alertB.getId()));
        assertNotNull(doneA.getIncidentId());
        assertNotNull(doneB.getIncidentId());
        assertNotEquals(doneA.getIncidentId(), doneB.getIncidentId());

        List<NotificationEntity> notices = notificationRepository.findAll();
        assertEquals(2, notices.size());
        NotificationEntity noticeA = notices.stream().filter(n -> projectA.getId().equals(n.getProjectId())).findFirst().orElseThrow();
        NotificationEntity noticeB = notices.stream().filter(n -> projectB.getId().equals(n.getProjectId())).findFirst().orElseThrow();
        assertEquals(doneA.getIncidentId(), noticeA.getIncidentId());
        assertEquals(doneB.getIncidentId(), noticeB.getIncidentId());
        assertEquals("SYSTEM_LOGS", noticeA.getSourceType());
        assertEquals("SYSTEM_LOGS", noticeB.getSourceType());
    }

    @Test
    void failedDeliveryRollsBackAndRetriesBehindFreshAlert() {
        savePolicy(null, null, "IN_APP", true, 5);
        Alert failingAlert = savePendingWebhookAlert(
                projectA.getId(), "webhook:7", "staging", "alpha-webhook",
                "Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs observed in the last 5 min (threshold: 5)."
        );

        FAIL_NEXT_INBOX_SAVE.set(true);
        worker.poll();

        Alert afterFailure = alertRepository.findById(failingAlert.getId()).orElseThrow();
        assertTrue(isPending(failingAlert.getId()), "failed inbox delivery must roll back correlation_pending");
        assertNull(afterFailure.getIncidentId(), "failed inbox delivery must roll back incident link");
        assertEquals(0, incidentRepository.count(), "incident insert must roll back");
        assertEquals(0, deliveryRepository.count(), "delivery record must roll back");
        assertEquals(0, notificationRepository.count(), "notification insert must roll back");
        assertNotNull(db.queryForObject("SELECT correlation_failed_at FROM alerts WHERE id = ?", Object.class, failingAlert.getId()));

        // Queue a fresh alert on project B; poll must handle fresh work before retrying the failed alert.
        Alert freshAlert = savePendingWebhookAlert(
                projectB.getId(), "webhook:8", "prod", "beta-webhook",
                "Repeated error logs detected for source 'beta-webhook' (webhook:8): 6 severe logs observed in the last 5 min (threshold: 5)."
        );

        worker.poll();

        assertFalse(isPending(failingAlert.getId()));
        assertFalse(isPending(freshAlert.getId()));
        assertEquals(2, incidentRepository.count());
        assertEquals(2, deliveryRepository.count());
        assertEquals(2, notificationRepository.count());
        List<NotificationDelivery> deliveries = deliveryRepository.findAll();
        assertEquals("alert-" + freshAlert.getId(), deliveries.get(0).getEventId(), "fresh alert must run before failed retry");
        assertEquals("alert-" + failingAlert.getId(), deliveries.get(1).getEventId());
        assertTrue(deliveries.stream().allMatch(d -> "DELIVERED".equals(d.getStatus())));
    }
}

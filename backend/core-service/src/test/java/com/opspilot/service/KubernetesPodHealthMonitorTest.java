package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.alerting.AlertEvaluator;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.impl.KubernetesConnector;
import com.opspilot.entity.Alert;
import com.opspilot.entity.AlertRule;
import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.entity.Project;
import com.opspilot.enums.IntegrationStatus;
import com.opspilot.enums.ProviderType;
import com.opspilot.messaging.EventPublisher;
import com.opspilot.notification.InAppNotificationChannel;
import com.opspilot.repository.AlertRepository;
import com.opspilot.repository.AlertRuleRepository;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.repository.NotificationRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class KubernetesPodHealthMonitorTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private IntegrationRepository integrationRepository;
    private AlertRuleRepository alertRuleRepository;
    private AlertRepository alertRepository;
    private KubernetesConnector kubernetesConnector;
    private AlertEvaluator alertEvaluator;
    private KubernetesPodHealthMonitor monitor;
    private AlertRule podRule;

    private Instant now;
    private final Clock mutableClock = new Clock() {
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    };

    @BeforeEach
    void setUp() {
        now = Instant.parse("2026-12-24T06:00:00Z");
        integrationRepository = mock(IntegrationRepository.class);
        alertRuleRepository = mock(AlertRuleRepository.class);
        alertRepository = mock(AlertRepository.class);
        kubernetesConnector = mock(KubernetesConnector.class);
        alertEvaluator = new AlertEvaluator(alertRuleRepository, alertRepository, mock(EventPublisher.class));

        podRule = new AlertRule();
        podRule.setId(3L);
        podRule.setEventType("POD_CRASHED");
        podRule.setSeverity("CRITICAL");
        podRule.setThreshold(1);
        podRule.setTimeWindow(5);
        podRule.setEnabled(true);

        when(alertRuleRepository.findByEnabledTrue()).thenReturn(List.of(podRule));
        when(alertRepository.findMatchingAlerts(any(), any(), any(), any())).thenReturn(List.of());

        monitor = new KubernetesPodHealthMonitor(
                integrationRepository, alertRuleRepository, kubernetesConnector, alertEvaluator, mapper, mutableClock);
    }

    private Integration k8sIntegration(long id, long projectId, String env, String configJson) {
        Project p = new Project();
        p.setId(projectId);
        p.setEnvironment(env);
        Integration i = new Integration();
        i.setId(id);
        i.setProject(p);
        i.setProvider(ProviderType.KUBERNETES);
        i.setName("k8s-" + id);
        i.setStatus(IntegrationStatus.CONNECTED);
        i.setConfiguration(configJson);
        i.setCredentialReference("{\"token\":\"tok-secret\"}");
        return i;
    }

    @Test
    void disabledModePerformsNoCalls() {
        monitor.setKubernetesEnabled(false);
        monitor.scanFailingPods();
        monitor.setKubernetesEnabled(true);
        monitor.setPodCheckEnabled(false);
        monitor.scanFailingPods();

        verifyNoInteractions(integrationRepository, kubernetesConnector, alertRepository);
    }

    @Test
    void parsesHealthyRecoveredCrashLoopOomAndFailedPodsCorrectly() throws Exception {
        String json = """
                {
                  "items": [
                    {
                      "metadata": {"name": "healthy-api", "namespace": "prod"},
                      "status": {
                        "phase": "Running",
                        "containerStatuses": [{"name": "app", "ready": true, "restartCount": 0, "state": {"running": {"startedAt": "2026-12-24T05:00:00Z"}}}]
                      }
                    },
                    {
                      "metadata": {"name": "recovered-api", "namespace": "prod"},
                      "status": {
                        "phase": "Running",
                        "containerStatuses": [{
                          "name": "app", "ready": true, "restartCount": 1,
                          "state": {"running": {"startedAt": "2026-12-24T05:30:00Z"}},
                          "lastState": {"terminated": {"reason": "OOMKilled", "finishedAt": "2026-12-24T05:29:00Z"}}
                        }]
                      }
                    },
                    {
                      "metadata": {"name": "crash-api", "namespace": "prod"},
                      "status": {
                        "phase": "Running",
                        "containerStatuses": [{
                          "name": "app", "ready": false, "restartCount": 5,
                          "state": {"waiting": {"reason": "CrashLoopBackOff"}},
                          "lastState": {"terminated": {"reason": "Error", "finishedAt": "2026-12-24T05:59:00Z"}}
                        }]
                      }
                    },
                    {
                      "metadata": {"name": "oom-worker", "namespace": "prod"},
                      "status": {
                        "phase": "Running",
                        "containerStatuses": [{
                          "name": "app", "ready": false, "restartCount": 2,
                          "state": {"terminated": {"reason": "OOMKilled", "finishedAt": "2026-12-24T05:58:00Z"}}
                        }]
                      }
                    },
                    {
                      "metadata": {"name": "evicted-job", "namespace": "prod"},
                      "status": {"phase": "Failed", "reason": "Evicted", "startTime": "2026-12-24T05:40:00Z"}
                    }
                  ]
                }
                """;
        var snapshots = KubernetesConnector.parsePodSnapshots(mapper.readTree(json), "prod");
        assertEquals(5, snapshots.size());
        assertTrue(snapshots.get(0).healthy());
        assertTrue(snapshots.get(1).healthy(), "old OOMKilled termination on ready running pod must be treated as recovered");
        assertEquals("CrashLoopBackOff", snapshots.get(2).failureReason());
        assertEquals("OOMKilled", snapshots.get(3).failureReason());
        assertEquals("Failed", snapshots.get(4).failureReason());

        Integration intg = k8sIntegration(10L, 42L, "prod", "{\"clusterName\":\"prod-eu\",\"namespace\":\"prod\",\"apiServer\":\"https://k8s.example.com:6443\"}");
        when(integrationRepository.findActiveKubernetesIntegrationsWithProject()).thenReturn(List.of(intg));
        when(kubernetesConnector.fetchPodSnapshots(any(ConnectorConfig.class), eq("prod"))).thenReturn(snapshots);

        monitor.scanFailingPods();

        ArgumentCaptor<Alert> captor = ArgumentCaptor.forClass(Alert.class);
        verify(alertRepository, times(3)).save(captor.capture());
        List<Alert> alerts = captor.getAllValues();
        assertEquals(List.of("k8s:prod-eu/prod/crash-api", "k8s:prod-eu/prod/oom-worker", "k8s:prod-eu/prod/evicted-job"),
                alerts.stream().map(Alert::getResource).toList());
        assertTrue(alerts.get(0).getMessage().contains("CrashLoopBackOff"));
        assertTrue(alerts.get(1).getMessage().contains("OOMKilled"));
        assertTrue(alerts.get(2).getMessage().contains("Failed"));
        assertTrue(alerts.stream().allMatch(a -> "POD_CRASHED".equals(a.getEventType()) && Long.valueOf(42L).equals(a.getProjectId())));

        // Repeated scan with identical fingerprints must NOT emit duplicates.
        now = now.plusSeconds(60);
        monitor.scanFailingPods();
        verify(alertRepository, times(3)).save(any());

        // Pod crash-api recovers, then fails again with a new failure -> emits one fresh alert.
        var recovered = new KubernetesConnector.PodSnapshot("prod", "crash-api", "Running", null, null, 5, true);
        when(kubernetesConnector.fetchPodSnapshots(any(ConnectorConfig.class), eq("prod"))).thenReturn(List.of(recovered));
        monitor.scanFailingPods();
        verify(alertRepository, times(3)).save(any());

        var newFailure = new KubernetesConnector.PodSnapshot("prod", "crash-api", "Running", "CrashLoopBackOff", "CrashLoopBackOff|2026-12-24T06:05:00Z", 6, false);
        when(kubernetesConnector.fetchPodSnapshots(any(ConnectorConfig.class), eq("prod"))).thenReturn(List.of(newFailure));
        monitor.scanFailingPods();
        verify(alertRepository, times(4)).save(any());

        // Confirm InAppNotificationChannel maps POD_CRASHED to KUBERNETES.
        NotificationRepository notifRepo = mock(NotificationRepository.class);
        when(notifRepo.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        InAppNotificationChannel channel = new InAppNotificationChannel(notifRepo);
        NotificationPolicy policy = new NotificationPolicy();
        policy.setCooldown(5);
        Alert queued = alerts.get(1);
        queued.setIncidentId(77L);
        assertTrue(channel.deliver(queued.getMessage(), policy, queued));
        ArgumentCaptor<NotificationEntity> nCap = ArgumentCaptor.forClass(NotificationEntity.class);
        verify(notifRepo).save(nCap.capture());
        assertEquals("KUBERNETES", nCap.getValue().getSourceType());
        assertTrue(nCap.getValue().getMessage().contains("OOMKilled"));
    }

    @Test
    void skipsAmbiguousNamespacesIsolatesProjectsAndContinuesAfterProviderTimeout() {
        Integration noNs = k8sIntegration(1L, 10L, "dev", "{\"apiServer\":\"https://a.example.com\"}");
        Integration wildcardNs = k8sIntegration(2L, 10L, "dev", "{\"namespace\":\"*\",\"apiServer\":\"https://a.example.com\"}");
        Integration timingOut = k8sIntegration(3L, 10L, "prod", "{\"clusterName\":\"eu-1\",\"namespace\":\"app\",\"apiServer\":\"https://bad.example.com\"}");
        Integration healthyCluster = k8sIntegration(4L, 20L, "prod", "{\"clusterName\":\"us-1\",\"namespace\":\"app\",\"apiServer\":\"https://good.example.com\"}");
        when(integrationRepository.findActiveKubernetesIntegrationsWithProject())
                .thenReturn(List.of(noNs, wildcardNs, timingOut, healthyCluster));

        when(kubernetesConnector.fetchPodSnapshots(any(ConnectorConfig.class), eq("app"))).thenAnswer(inv -> {
            ConnectorConfig cfg = inv.getArgument(0);
            if (Long.valueOf(3L).equals(cfg.integrationId())) {
                throw new IllegalStateException("Cannot reach Kubernetes API: HttpTimeoutException");
            }
            if (Long.valueOf(4L).equals(cfg.integrationId())) {
                return List.of(new KubernetesConnector.PodSnapshot("app", "api-0", "Failed", "Failed", "Failed|Error|t1", 0, false));
            }
            throw new AssertionError("Unexpected integration scanned: " + cfg.integrationId());
        });

        monitor.scanFailingPods();

        verify(kubernetesConnector, never()).fetchPodSnapshots(argThat(c -> c != null && c.integrationId() <= 2L), anyString());
        ArgumentCaptor<Alert> captor = ArgumentCaptor.forClass(Alert.class);
        verify(alertRepository, times(1)).save(captor.capture());
        assertEquals(20L, captor.getValue().getProjectId());
        assertEquals("k8s:us-1/app/api-0", captor.getValue().getResource());
    }
}

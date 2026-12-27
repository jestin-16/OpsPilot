package com.opspilot.service;

import com.opspilot.dto.IntegrationHealthResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Service
public class IntegrationHealthService {
    private final PrometheusService prometheusService;
    private final KubernetesMonitoringService kubernetesMonitoringService;
    private final DataSource dataSource;
    private final boolean prometheusEnabled;
    private final boolean kubernetesEnabled;
    private final boolean lokiEnabled;
    private String lokiUrl = "";
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(1500))
            .build();

    public IntegrationHealthService(PrometheusService prometheusService,
                                    KubernetesMonitoringService kubernetesMonitoringService,
                                    DataSource dataSource,
                                    @Value("${monitoring.prometheus.enabled:true}") boolean prometheusEnabled,
                                    @Value("${monitoring.kubernetes.enabled:true}") boolean kubernetesEnabled,
                                    @Value("${monitoring.loki.enabled:false}") boolean lokiEnabled) {
        this.prometheusService = prometheusService;
        this.kubernetesMonitoringService = kubernetesMonitoringService;
        this.dataSource = dataSource;
        this.prometheusEnabled = prometheusEnabled;
        this.kubernetesEnabled = kubernetesEnabled;
        this.lokiEnabled = lokiEnabled;
    }

    @org.springframework.beans.factory.annotation.Autowired
    void setLokiUrl(@Value("${monitoring.loki.url:}") String lokiUrl) {
        this.lokiUrl = lokiUrl != null ? lokiUrl.trim() : "";
    }

    private boolean isDatabaseHealthy() {
        try (Connection conn = dataSource.getConnection()) {
            return conn.isValid(2);
        } catch (Exception e) {
            return false;
        }
    }

    private String checkLokiReady() {
        if (lokiUrl.isBlank()) {
            return "Loki URL is not configured";
        }
        try {
            String readyUrl = lokiUrl.replaceAll("/+$", "") + "/ready";
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(readyUrl))
                    .timeout(Duration.ofSeconds(2))
                    .GET()
                    .build();
            HttpResponse<Void> resp = httpClient.send(req, HttpResponse.BodyHandlers.discarding());
            if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                return null;
            }
            return "Loki readiness returned HTTP " + resp.statusCode();
        } catch (Exception e) {
            return "Loki API unavailable (" + e.getClass().getSimpleName() + ")";
        }
    }

    public IntegrationHealthResponse getHealth() {
        Instant checkedAt = Instant.now();
        List<IntegrationHealthResponse.IntegrationStatus> integrations = new ArrayList<>();
        
        // Check core services
        boolean dbHealthy = isDatabaseHealthy();
        
        // Optional integrations
        boolean k8sAvailable = kubernetesEnabled && kubernetesMonitoringService.isAvailable();
        String k8sStatus = !kubernetesEnabled ? "DISABLED" : (k8sAvailable ? "CONNECTED" : "DISCONNECTED");
        String k8sMsg = !kubernetesEnabled ? "Integration disabled" : (k8sAvailable ? null : "Kubernetes API unavailable");
        integrations.add(new IntegrationHealthResponse.IntegrationStatus("KUBERNETES", kubernetesEnabled, k8sStatus, k8sMsg, checkedAt));

        boolean promAvailable = prometheusEnabled && prometheusService.isAvailable();
        String promStatus = !prometheusEnabled ? "DISABLED" : (promAvailable ? "CONNECTED" : "DISCONNECTED");
        String promMsg = !prometheusEnabled ? "Integration disabled" : (promAvailable ? null : prometheusService.getLastError());
        integrations.add(new IntegrationHealthResponse.IntegrationStatus("PROMETHEUS", prometheusEnabled, promStatus, promMsg, checkedAt));

        String lokiErr = lokiEnabled ? checkLokiReady() : "Integration disabled";
        String lokiStatus = !lokiEnabled ? "DISABLED" : (lokiErr == null ? "CONNECTED" : "DISCONNECTED");
        integrations.add(new IntegrationHealthResponse.IntegrationStatus("LOKI", lokiEnabled, lokiStatus, lokiErr, checkedAt));

        // Calculate overall status
        String overallStatus;
        if (!dbHealthy) {
            overallStatus = "CRITICAL";
        } else {
            boolean hasOptionalErrors = integrations.stream()
                .anyMatch(i -> i.enabled() && !"CONNECTED".equals(i.status()));
            overallStatus = hasOptionalErrors ? "OPERATIONAL_WITH_WARNINGS" : "OPERATIONAL";
        }

        return new IntegrationHealthResponse(overallStatus, integrations);
    }
}
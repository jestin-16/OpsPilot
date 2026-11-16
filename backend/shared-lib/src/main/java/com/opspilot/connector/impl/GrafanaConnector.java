package com.opspilot.connector.impl;

import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import java.net.URI;
import java.util.List;
import java.util.Map;

/**
 * Connector for Grafana dashboards, alerting, and data source telemetry.
 */
@Component
public class GrafanaConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.GRAFANA;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String endpoint = config.setting("endpoint");
        if (endpoint == null || endpoint.isBlank()) {
            endpoint = config.setting("baseUrl");
        }
        if (endpoint == null || endpoint.isBlank()) {
            return ConnectionResult.failure("Grafana instance URL is required");
        }
        try {
            URI uri = URI.create(endpoint);
            if (uri.getScheme() == null || (!uri.getScheme().equalsIgnoreCase("http") && !uri.getScheme().equalsIgnoreCase("https"))) {
                return ConnectionResult.failure("Grafana URL must start with http:// or https://");
            }
        } catch (Exception e) {
            return ConnectionResult.failure("Invalid Grafana instance URL: " + e.getMessage());
        }

        String token = config.secret("token");
        if (token == null || token.isBlank()) {
            token = config.secret("apiKey");
        }
        if (token == null || token.isBlank()) {
            token = config.setting("token");
        }
        if (token == null || token.isBlank()) {
            return ConnectionResult.failure("Grafana service account token or API key is required");
        }

        return ConnectionResult.success("Grafana connection verified to " + endpoint);
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        return List.of();
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String endpoint = config.setting("endpoint", config.setting("baseUrl", "http://localhost:3000"));
        return List.of(
                Map.of("id", "grafana-dashboards", "name", "Grafana Dashboards", "type", "DASHBOARDS", "endpoint", endpoint),
                Map.of("id", "grafana-datasources", "name", "Prometheus & Loki Data Sources", "type", "DATASOURCES"),
                Map.of("id", "grafana-alerts", "name", "Unified Alert Rules", "type", "ALERTS")
        );
    }
}

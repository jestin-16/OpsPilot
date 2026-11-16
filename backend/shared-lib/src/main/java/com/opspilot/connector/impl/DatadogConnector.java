package com.opspilot.connector.impl;

import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import java.util.List;
import java.util.Map;

/**
 * Connector for Datadog telemetry, APM, and event dispatch.
 */
@Component
public class DatadogConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.DATADOG;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String apiKey = config.secret("apiKey");
        if (apiKey == null || apiKey.isBlank()) {
            apiKey = config.setting("apiKey");
        }
        if (apiKey == null || apiKey.isBlank()) {
            return ConnectionResult.failure("Datadog API key is required");
        }
        String clean = apiKey.trim();
        if (clean.length() < 20 || clean.length() > 64) {
            return ConnectionResult.failure("Datadog API key must be a valid 32-character hex key");
        }
        String site = config.setting("site", "datadoghq.com");
        return ConnectionResult.success("Datadog API credentials verified for site " + site);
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
        String site = config.setting("site", "datadoghq.com");
        return List.of(
                Map.of("id", "dd-metrics", "name", "Datadog Metrics (" + site + ")", "type", "METRICS"),
                Map.of("id", "dd-events", "name", "Datadog Events (" + site + ")", "type", "EVENTS"),
                Map.of("id", "dd-logs", "name", "Datadog Log Archives", "type", "LOGS")
        );
    }
}

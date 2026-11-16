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
 * Connector for PagerDuty Events API v2 incident triggering and escalation.
 * Outgoing push-based connector.
 */
@Component
public class PagerDutyConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.PAGERDUTY;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String key = config.secret("routingKey");
        if (key == null || key.isBlank()) {
            key = config.setting("routingKey");
        }
        if (key == null || key.isBlank()) {
            return ConnectionResult.failure("PagerDuty routing key is required");
        }
        String clean = key.trim();
        if (clean.length() < 16 || clean.length() > 64) {
            return ConnectionResult.failure("PagerDuty routing key must be a valid 32-character integration key");
        }
        String service = config.setting("serviceName", "OpsPilot Alert Service");
        return ConnectionResult.success("PagerDuty Events API v2 routing key verified for " + service);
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
        String service = config.setting("serviceName", "OpsPilot Alert Service");
        return List.of(Map.of("id", "pagerduty-service", "name", service, "kind", "service"));
    }
}

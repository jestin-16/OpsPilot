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
 * Connector for generic outbound alert & event webhooks with optional HMAC-SHA256 signing.
 * Outgoing push-based connector.
 */
@Component
public class GenericWebhookConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.WEBHOOK;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String url = config.secret("webhookUrl");
        if (url == null || url.isBlank()) {
            url = config.setting("webhookUrl");
        }
        if (url == null || url.isBlank()) {
            return ConnectionResult.failure("Webhook target URL is required");
        }
        try {
            URI uri = ConnectorHttp.validate(url);
            return ConnectionResult.success("Outbound webhook endpoint validated for " + uri.getHost());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Invalid webhook URL");
        }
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
        return List.of(Map.of("id", "outbound-webhook", "name", "Outbound HTTP Webhook", "kind", "webhook"));
    }
}

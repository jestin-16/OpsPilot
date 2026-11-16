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
 * Connector for Slack Incoming Webhook alerts and deployment notifications.
 * Outgoing push-based connector.
 */
@Component
public class SlackConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.SLACK;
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
            return ConnectionResult.failure("Slack Webhook URL is required");
        }
        try {
            URI uri = ConnectorHttp.validate(url);
            String host = uri.getHost();
            if (host == null || (!host.endsWith("slack.com") && !host.endsWith("slack-edge.com"))) {
                return ConnectionResult.failure("Slack Webhook URL must point to hooks.slack.com");
            }
            String channel = config.setting("channel", "#general");
            return ConnectionResult.success("Slack Webhook endpoint verified for " + channel);
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Invalid Slack Webhook URL");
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
        String channel = config.setting("channel", "#general");
        return List.of(Map.of("id", channel, "name", channel, "kind", "channel"));
    }
}

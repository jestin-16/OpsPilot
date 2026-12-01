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
import java.util.Locale;
import java.util.Map;

/**
 * Connector for Microsoft Teams incoming webhooks / Workflows alert channels.
 * Outgoing push-based connector.
 */
@Component
public class MicrosoftTeamsConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.MICROSOFT_TEAMS;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String url = config.secret("webhookUrl");
        if (url == null || url.isBlank()) {
            url = config.secret("teamsWebhookUrl");
        }
        if (url == null || url.isBlank()) {
            url = config.setting("webhookUrl");
        }
        if (url == null || url.isBlank()) {
            return ConnectionResult.failure("Microsoft Teams webhook URL is required");
        }
        try {
            URI uri = ConnectorHttp.validate(url);
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            if (!"https".equalsIgnoreCase(uri.getScheme())) {
                return ConnectionResult.failure("Microsoft Teams webhook URL must use https://");
            }
            if (!host.endsWith(".webhook.office.com") && !host.endsWith(".logic.azure.com") && !host.endsWith(".powerplatform.com")) {
                return ConnectionResult.failure("Microsoft Teams webhook URL must point to *.webhook.office.com, *.logic.azure.com, or *.powerplatform.com");
            }
            String label = config.setting("channelLabel", "Teams Channel");
            return ConnectionResult.success("Microsoft Teams webhook verified for " + label);
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Invalid Microsoft Teams webhook URL");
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
        String label = config.setting("channelLabel", "Teams Channel");
        return List.of(Map.of("id", "teams-channel", "name", label, "kind", "channel"));
    }
}

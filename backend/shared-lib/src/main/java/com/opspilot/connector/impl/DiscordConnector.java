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
 * Connector for Discord webhook notifications and channel alerts.
 * Outgoing push-based connector.
 */
@Component
public class DiscordConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.DISCORD;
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
            return ConnectionResult.failure("Discord Webhook URL is required");
        }
        try {
            URI uri = ConnectorHttp.validate(url);
            String host = uri.getHost();
            if (host == null || (!host.endsWith("discord.com") && !host.endsWith("discordapp.com"))) {
                return ConnectionResult.failure("Discord Webhook URL must point to discord.com or discordapp.com");
            }
            return ConnectionResult.success("Discord Webhook endpoint verified");
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Invalid Discord Webhook URL");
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
        return List.of(Map.of("id", "discord-webhook", "name", "Default Webhook Channel", "kind", "channel"));
    }
}

package com.opspilot.connector.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.Levels;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Connector for Datadog telemetry, APM, logs search, and monitor discovery.
 */
@Component
public class DatadogConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Override
    public ProviderType type() {
        return ProviderType.DATADOG;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    private URI resolveBaseUri(ConnectorConfig config) {
        String custom = config.setting("apiBaseUrl");
        if (custom != null && !custom.isBlank()) {
            return ConnectorHttp.validate(custom);
        }
        String site = config.setting("site", "datadoghq.com").trim();
        return ConnectorHttp.validate("https://api." + site);
    }

    private String resolveApiKey(ConnectorConfig config) {
        String apiKey = config.secret("apiKey");
        if (apiKey == null || apiKey.isBlank()) {
            apiKey = config.setting("apiKey");
        }
        return apiKey != null ? apiKey.trim() : "";
    }

    private String resolveAppKey(ConnectorConfig config) {
        String appKey = config.secret("appKey");
        if (appKey == null || appKey.isBlank()) {
            appKey = config.setting("appKey");
        }
        return appKey != null ? appKey.trim() : "";
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String apiKey = resolveApiKey(config);
        if (apiKey.isBlank()) {
            return ConnectionResult.failure("Datadog API key is required");
        }
        if (apiKey.length() < 16 || apiKey.length() > 64) {
            return ConnectionResult.failure("Datadog API key must be between 16 and 64 characters");
        }
        String site = config.setting("site", "datadoghq.com");
        try {
            URI base = resolveBaseUri(config);
            URI validateUri = URI.create(base.toString().replaceAll("/+$", "") + "/api/v1/validate");
            HttpClient client = ConnectorHttp.client(false, null);
            Map<String, String> headers = new HashMap<>();
            headers.put("DD-API-KEY", apiKey);
            String appKey = resolveAppKey(config);
            if (!appKey.isBlank()) {
                headers.put("DD-APPLICATION-KEY", appKey);
            }
            ConnectorHttp.get(client, validateUri, headers);
            return ConnectionResult.success("Datadog API credentials verified for site " + site);
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Datadog rejected credentials (HTTP " + e.status() + ")");
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Datadog API");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        String apiKey = resolveApiKey(config);
        String appKey = resolveAppKey(config);
        if (apiKey.isBlank() || appKey.isBlank()) {
            return List.of();
        }
        try {
            URI base = resolveBaseUri(config);
            URI searchUri = URI.create(base.toString().replaceAll("/+$", "") + "/api/v2/logs/events/search");
            HttpClient client = ConnectorHttp.client(false, null);
            Map<String, String> headers = Map.of(
                    "DD-API-KEY", apiKey,
                    "DD-APPLICATION-KEY", appKey
            );
            String query = filters != null && filters.getQuery() != null && !filters.getQuery().isBlank() ? filters.getQuery() : "*";
            int limit = filters != null && filters.getPageSize() > 0 ? Math.min(filters.getPageSize(), 100) : 25;
            String body = JSON.writeValueAsString(Map.of(
                    "filter", Map.of("query", query, "from", "now-1h", "to", "now"),
                    "sort", "-timestamp",
                    "page", Map.of("limit", limit)
            ));
            String raw = ConnectorHttp.post(client, searchUri, headers, body);
            JsonNode root = JSON.readTree(raw);
            JsonNode data = root.path("data");
            List<LogEntry> entries = new ArrayList<>();
            if (data.isArray()) {
                for (JsonNode item : data) {
                    JsonNode attrs = item.path("attributes");
                    String msg = attrs.path("message").asText("");
                    if (msg.isBlank()) continue;
                    String level = Levels.normalize(attrs.path("status").asText("INFO"));
                    String service = attrs.path("service").asText("datadog");
                    Instant ts = parseInstant(attrs.path("timestamp").asText(""));
                    entries.add(LogEntry.of(ProviderType.DATADOG, level, msg, ts,
                            Map.of("service", service, "host", attrs.path("host").asText(""))));
                }
            }
            return entries;
        } catch (Exception e) {
            return List.of();
        }
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String apiKey = resolveApiKey(config);
        String appKey = resolveAppKey(config);
        String site = config.setting("site", "datadoghq.com");
        if (!apiKey.isBlank() && !appKey.isBlank()) {
            try {
                URI base = resolveBaseUri(config);
                URI monitorsUri = URI.create(base.toString().replaceAll("/+$", "") + "/api/v1/monitor?page_size=20");
                String raw = ConnectorHttp.get(ConnectorHttp.client(false, null), monitorsUri,
                        Map.of("DD-API-KEY", apiKey, "DD-APPLICATION-KEY", appKey));
                JsonNode array = JSON.readTree(raw);
                if (array.isArray() && !array.isEmpty()) {
                    List<Map<String, Object>> out = new ArrayList<>();
                    for (JsonNode m : array) {
                        out.add(Map.of(
                                "id", m.path("id").asText(""),
                                "name", m.path("name").asText("Monitor"),
                                "type", m.path("type").asText("MONITOR"),
                                "status", m.path("overall_state").asText("OK")
                        ));
                    }
                    return out;
                }
            } catch (Exception ignored) {
                // Fall back to static capability descriptors when monitors endpoint is unavailable.
            }
        }
        return List.of(
                Map.of("id", "dd-metrics", "name", "Datadog Metrics (" + site + ")", "type", "METRICS"),
                Map.of("id", "dd-events", "name", "Datadog Events (" + site + ")", "type", "EVENTS"),
                Map.of("id", "dd-logs", "name", "Datadog Log Archives", "type", "LOGS")
        );
    }

    private static Instant parseInstant(String text) {
        try {
            return text != null && !text.isBlank() ? Instant.parse(text) : Instant.now();
        } catch (Exception e) {
            return Instant.now();
        }
    }
}

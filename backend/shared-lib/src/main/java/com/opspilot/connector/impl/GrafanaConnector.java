package com.opspilot.connector.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Connector for Grafana dashboards, annotations, alert rules, and data source telemetry.
 */
@Component
public class GrafanaConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Override
    public ProviderType type() {
        return ProviderType.GRAFANA;
    }

    @Override
    public boolean isPushBased() {
        return true;
    }

    private String resolveEndpoint(ConnectorConfig config) {
        String endpoint = config.setting("endpoint");
        if (endpoint == null || endpoint.isBlank()) {
            endpoint = config.setting("baseUrl");
        }
        return endpoint != null ? endpoint.trim() : "";
    }

    private String resolveToken(ConnectorConfig config) {
        String token = config.secret("token");
        if (token == null || token.isBlank()) {
            token = config.secret("apiKey");
        }
        if (token == null || token.isBlank()) {
            token = config.setting("token");
        }
        return token != null ? token.trim() : "";
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String endpoint = resolveEndpoint(config);
        if (endpoint.isBlank()) {
            return ConnectionResult.failure("Grafana instance URL is required");
        }
        String token = resolveToken(config);
        if (token.isBlank()) {
            return ConnectionResult.failure("Grafana service account token or API key is required");
        }
        try {
            URI base = ConnectorHttp.validate(endpoint);
            String cleanBase = base.toString().replaceAll("/+$", "");
            HttpClient client = ConnectorHttp.client(false, null);
            Map<String, String> headers = Map.of("Authorization", "Bearer " + token);
            ConnectorHttp.get(client, URI.create(cleanBase + "/api/health"), headers);
            String orgRaw = ConnectorHttp.get(client, URI.create(cleanBase + "/api/org"), headers);
            String orgName = JSON.readTree(orgRaw).path("name").asText("");
            String suffix = orgName.isBlank() ? "" : " (org: " + orgName + ")";
            return ConnectionResult.success("Grafana connection verified to " + base.getHost() + suffix);
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Grafana rejected credentials or request (HTTP " + e.status() + ")");
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Grafana instance");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        String endpoint = resolveEndpoint(config);
        String token = resolveToken(config);
        if (endpoint.isBlank() || token.isBlank()) {
            return List.of();
        }
        try {
            URI base = ConnectorHttp.validate(endpoint);
            URI uri = URI.create(base.toString().replaceAll("/+$", "") + "/api/annotations?limit=25");
            String raw = ConnectorHttp.get(ConnectorHttp.client(false, null), uri, Map.of("Authorization", "Bearer " + token));
            JsonNode arr = JSON.readTree(raw);
            List<LogEntry> entries = new ArrayList<>();
            if (arr.isArray()) {
                for (JsonNode a : arr) {
                    String text = a.path("text").asText("");
                    if (text.isBlank()) continue;
                    String newState = a.path("newState").asText("");
                    String level = "alerting".equalsIgnoreCase(newState) ? "ERROR"
                            : "pending".equalsIgnoreCase(newState) ? "WARN" : "INFO";
                    long millis = a.path("time").asLong(0L);
                    Instant ts = millis > 0 ? Instant.ofEpochMilli(millis) : Instant.now();
                    entries.add(LogEntry.of(ProviderType.GRAFANA, level, text, ts,
                            Map.of("dashboardId", a.path("dashboardId").asText(""), "state", newState)));
                }
            }
            return entries;
        } catch (Exception e) {
            return List.of();
        }
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String endpoint = resolveEndpoint(config);
        String token = resolveToken(config);
        if (!endpoint.isBlank() && !token.isBlank()) {
            try {
                URI base = ConnectorHttp.validate(endpoint);
                URI uri = URI.create(base.toString().replaceAll("/+$", "") + "/api/search?type=dash-db&limit=25");
                String raw = ConnectorHttp.get(ConnectorHttp.client(false, null), uri, Map.of("Authorization", "Bearer " + token));
                JsonNode arr = JSON.readTree(raw);
                if (arr.isArray() && !arr.isEmpty()) {
                    List<Map<String, Object>> out = new ArrayList<>();
                    for (JsonNode d : arr) {
                        out.add(Map.of(
                                "id", d.path("uid").asText(d.path("id").asText("")),
                                "name", d.path("title").asText("Dashboard"),
                                "type", "DASHBOARD"
                        ));
                    }
                    return out;
                }
            } catch (Exception ignored) {
                // Fall back to static capability descriptors.
            }
        }
        return List.of(
                Map.of("id", "grafana-dashboards", "name", "Grafana Dashboards", "type", "DASHBOARDS",
                        "endpoint", endpoint.isBlank() ? "http://localhost:3000" : endpoint),
                Map.of("id", "grafana-datasources", "name", "Prometheus & Loki Data Sources", "type", "DATASOURCES"),
                Map.of("id", "grafana-alerts", "name", "Unified Alert Rules", "type", "ALERTS")
        );
    }
}

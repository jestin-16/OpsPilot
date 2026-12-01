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
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Connector for project-scoped Prometheus servers: buildinfo verification, scrape target discovery, and alert history.
 */
@Component
public class PrometheusConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Override
    public ProviderType type() {
        return ProviderType.PROMETHEUS;
    }

    private String requireEndpoint(ConnectorConfig config) {
        String endpoint = config.setting("endpoint");
        if (endpoint == null || endpoint.isBlank()) {
            endpoint = config.setting("baseUrl");
        }
        if (endpoint == null || endpoint.isBlank()) {
            throw new IllegalStateException("Prometheus endpoint URL is required");
        }
        return ConnectorHttp.validate(endpoint).toString().replaceAll("/+$", "");
    }

    private Map<String, String> authHeaders(ConnectorConfig config) {
        Map<String, String> headers = new HashMap<>();
        String token = config.secret("token");
        if (token != null && !token.isBlank()) {
            headers.put("Authorization", "Bearer " + token.trim());
            return headers;
        }
        String user = config.secret("username");
        String pass = config.secret("password");
        if (user != null && !user.isBlank()) {
            String raw = user + ":" + (pass != null ? pass : "");
            headers.put("Authorization", "Basic " + Base64.getEncoder().encodeToString(raw.getBytes(StandardCharsets.UTF_8)));
        }
        return headers;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            String base = requireEndpoint(config);
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            String raw = ConnectorHttp.get(client, URI.create(base + "/api/v1/status/buildinfo"), authHeaders(config));
            JsonNode data = JSON.readTree(raw).path("data");
            String version = data.path("version").asText("");
            return ConnectionResult.success("Prometheus reachable" + (version.isBlank() ? "" : " (v" + version + ")"));
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Prometheus returned HTTP " + e.status());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Prometheus server");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        try {
            requireEndpoint(config);
        } catch (Exception e) {
            return Flux.error(new IllegalStateException(e.getMessage()));
        }
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        String base = requireEndpoint(config);
        List<LogEntry> entries = new ArrayList<>();
        try {
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            String raw = ConnectorHttp.get(client, URI.create(base + "/api/v1/alerts"), authHeaders(config));
            JsonNode alerts = JSON.readTree(raw).path("data").path("alerts");
            if (alerts.isArray()) {
                for (JsonNode a : alerts) {
                    String state = a.path("state").asText("inactive");
                    JsonNode labels = a.path("labels");
                    String name = labels.path("alertname").asText("PrometheusAlert");
                    String severity = labels.path("severity").asText("firing".equalsIgnoreCase(state) ? "ERROR" : "WARN");
                    String level = "firing".equalsIgnoreCase(state) ? ("critical".equalsIgnoreCase(severity) ? "ERROR" : "WARN") : "INFO";
                    String summary = a.path("annotations").path("summary").asText(name + " [" + state + "]");
                    Instant ts = parseInstant(a.path("activeAt").asText(""));
                    LogEntry entry = LogEntry.of(ProviderType.PROMETHEUS, level, summary, ts,
                            Map.of("alertname", name, "state", state, "service", labels.path("job").asText("prometheus")));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not query Prometheus alerts");
        }
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String base = requireEndpoint(config);
        try {
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            String raw = ConnectorHttp.get(client, URI.create(base + "/api/v1/targets?state=active"), authHeaders(config));
            JsonNode targets = JSON.readTree(raw).path("data").path("activeTargets");
            List<Map<String, Object>> out = new ArrayList<>();
            if (targets.isArray()) {
                for (JsonNode t : targets) {
                    out.add(Map.of(
                            "id", t.path("scrapeUrl").asText(""),
                            "name", t.path("labels").path("job").asText("target"),
                            "health", t.path("health").asText("unknown")
                    ));
                }
            }
            return out;
        } catch (Exception e) {
            return List.of();
        }
    }

    private static Instant parseInstant(String text) {
        try {
            return text != null && !text.isBlank() ? Instant.parse(text) : Instant.now();
        } catch (Exception e) {
            return Instant.now();
        }
    }
}

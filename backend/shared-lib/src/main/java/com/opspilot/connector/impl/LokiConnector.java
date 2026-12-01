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
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Connector for project-scoped Grafana Loki log aggregation servers.
 */
@Component
public class LokiConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Override
    public ProviderType type() {
        return ProviderType.LOKI;
    }

    private String requireEndpoint(ConnectorConfig config) {
        String endpoint = config.setting("endpoint");
        if (endpoint == null || endpoint.isBlank()) {
            endpoint = config.setting("baseUrl");
        }
        if (endpoint == null || endpoint.isBlank()) {
            throw new IllegalStateException("Loki endpoint URL is required");
        }
        return ConnectorHttp.validate(endpoint).toString().replaceAll("/+$", "");
    }

    private Map<String, String> headers(ConnectorConfig config) {
        Map<String, String> h = new HashMap<>();
        String tenantId = config.setting("tenantId");
        if (tenantId != null && !tenantId.isBlank()) {
            h.put("X-Scope-OrgID", tenantId.trim());
        }
        String token = config.secret("token");
        if (token != null && !token.isBlank()) {
            h.put("Authorization", "Bearer " + token.trim());
            return h;
        }
        String user = config.secret("username");
        String pass = config.secret("password");
        if (user != null && !user.isBlank()) {
            String raw = user + ":" + (pass != null ? pass : "");
            h.put("Authorization", "Basic " + Base64.getEncoder().encodeToString(raw.getBytes(StandardCharsets.UTF_8)));
        }
        return h;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            String base = requireEndpoint(config);
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            ConnectorHttp.get(client, URI.create(base + "/loki/api/v1/labels"), headers(config));
            return ConnectionResult.success("Grafana Loki connected at " + URI.create(base).getHost());
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Loki returned HTTP " + e.status());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Loki server");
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
        String logQl = config.setting("query", "{job=~\".+\"}");
        if (logQl == null || logQl.isBlank()) {
            logQl = "{job=~\".+\"}";
        }
        int limit = filters != null && filters.getPageSize() > 0 ? Math.min(filters.getPageSize(), 200) : 50;
        List<LogEntry> entries = new ArrayList<>();
        try {
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            String encoded = URLEncoder.encode(logQl, StandardCharsets.UTF_8);
            URI uri = URI.create(base + "/loki/api/v1/query_range?query=" + encoded + "&limit=" + limit + "&direction=BACKWARD");
            String raw = ConnectorHttp.get(client, uri, headers(config));
            JsonNode streams = JSON.readTree(raw).path("data").path("result");
            if (streams.isArray()) {
                for (JsonNode s : streams) {
                    JsonNode streamLabels = s.path("stream");
                    String service = streamLabels.path("service").asText(streamLabels.path("job").asText("loki"));
                    String streamLevel = streamLabels.path("level").asText("");
                    JsonNode values = s.path("values");
                    if (values.isArray()) {
                        for (JsonNode pair : values) {
                            if (!pair.isArray() || pair.size() < 2) continue;
                            long nanos = Long.parseLong(pair.get(0).asText("0"));
                            Instant ts = nanos > 0 ? Instant.ofEpochSecond(nanos / 1_000_000_000L, nanos % 1_000_000_000L) : Instant.now();
                            String line = pair.get(1).asText("");
                            String level = streamLevel.isBlank() ? Levels.detect(line) : Levels.normalize(streamLevel);
                            LogEntry entry = LogEntry.of(ProviderType.LOKI, level, line, ts, Map.of("service", service));
                            if (filters == null || filters.matches(entry)) {
                                entries.add(entry);
                            }
                        }
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not query Loki logs");
        }
        entries.sort(Comparator.comparing(LogEntry::getTimestamp).reversed());
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String base = requireEndpoint(config);
        try {
            boolean insecure = "true".equalsIgnoreCase(config.setting("insecureSkipTlsVerify"));
            HttpClient client = ConnectorHttp.client(insecure, config.secret("caCert"));
            String raw = ConnectorHttp.get(client, URI.create(base + "/loki/api/v1/labels"), headers(config));
            JsonNode labels = JSON.readTree(raw).path("data");
            List<Map<String, Object>> out = new ArrayList<>();
            if (labels.isArray()) {
                for (JsonNode label : labels) {
                    String name = label.asText("");
                    if (!name.isBlank()) {
                        out.add(Map.of("id", name, "name", name, "type", "LABEL"));
                    }
                }
            }
            return out;
        } catch (Exception e) {
            return List.of();
        }
    }
}

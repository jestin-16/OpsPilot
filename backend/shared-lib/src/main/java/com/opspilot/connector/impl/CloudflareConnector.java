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
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * Connector for Cloudflare Workers, Pages deployments, and edge token verification.
 */
@Component
public class CloudflareConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_API = "https://api.cloudflare.com/client/v4";

    @Override
    public ProviderType type() {
        return ProviderType.CLOUDFLARE;
    }

    private record Settings(String baseUrl, String accountId, String token) {}

    private Settings requireSettings(ConnectorConfig config) {
        String accountId = config.setting("accountId");
        if (accountId == null || accountId.isBlank()) {
            throw new IllegalStateException("Cloudflare Account ID is required");
        }
        String token = config.secret("apiToken");
        if (token == null || token.isBlank()) {
            token = config.secret("token");
        }
        if (token == null || token.isBlank()) {
            throw new IllegalStateException("Cloudflare API token is required");
        }
        URI base = ConnectorHttp.validate(config.setting("apiBaseUrl", DEFAULT_API));
        return new Settings(
                base.toString().replaceAll("/+$", ""),
                URLEncoder.encode(accountId.trim(), StandardCharsets.UTF_8),
                token.trim()
        );
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            Settings s = requireSettings(config);
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client, URI.create(s.baseUrl() + "/user/tokens/verify"),
                    Map.of("Authorization", "Bearer " + s.token()));
            JsonNode root = JSON.readTree(raw);
            if (!root.path("success").asBoolean(false)) {
                return ConnectionResult.failure("Cloudflare token verification failed");
            }
            return ConnectionResult.success("Cloudflare API token verified for account " + config.setting("accountId"));
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Cloudflare rejected credentials (HTTP " + e.status() + ")");
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Cloudflare API");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        try {
            requireSettings(config);
        } catch (Exception e) {
            return Flux.error(new IllegalStateException(e.getMessage()));
        }
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        Settings s = requireSettings(config);
        List<LogEntry> entries = new ArrayList<>();
        try {
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client, URI.create(s.baseUrl() + "/accounts/" + s.accountId() + "/pages/projects"),
                    Map.of("Authorization", "Bearer " + s.token()));
            JsonNode projects = JSON.readTree(raw).path("result");
            if (projects.isArray()) {
                for (JsonNode p : projects) {
                    String name = p.path("name").asText("pages-project");
                    JsonNode latest = p.path("latest_deployment");
                    if (latest.isMissingNode() || latest.isNull()) continue;
                    String stage = latest.path("latest_stage").path("status").asText("success");
                    String env = latest.path("environment").asText("production");
                    String level = "failure".equalsIgnoreCase(stage) ? "ERROR"
                            : "active".equalsIgnoreCase(stage) ? "WARN" : "INFO";
                    Instant ts = parseInstant(latest.path("created_on").asText(""));
                    LogEntry entry = LogEntry.of(ProviderType.CLOUDFLARE, level,
                            "Pages deployment " + name + " (" + env + "): " + stage, ts,
                            Map.of("service", name, "environment", env, "deploymentId", latest.path("id").asText("")));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not fetch Cloudflare deployments");
        }
        entries.sort(Comparator.comparing(LogEntry::getTimestamp).reversed());
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        Settings s = requireSettings(config);
        List<Map<String, Object>> out = new ArrayList<>();
        try {
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client, URI.create(s.baseUrl() + "/accounts/" + s.accountId() + "/workers/scripts"),
                    Map.of("Authorization", "Bearer " + s.token()));
            JsonNode scripts = JSON.readTree(raw).path("result");
            if (scripts.isArray()) {
                for (JsonNode sc : scripts) {
                    String id = sc.path("id").asText("");
                    if (!id.isBlank()) {
                        out.add(Map.of("id", id, "name", id, "type", "WORKER"));
                    }
                }
            }
        } catch (Exception ignored) {
            // Best-effort discovery
        }
        return out;
    }

    private static Instant parseInstant(String text) {
        try {
            return text != null && !text.isBlank() ? Instant.parse(text) : Instant.now();
        } catch (Exception e) {
            return Instant.now();
        }
    }
}

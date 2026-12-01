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
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Connector for Bitbucket Cloud / Server repositories: commit history, pipelines, and branch discovery.
 */
@Component
public class BitbucketConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_API = "https://api.bitbucket.org/2.0";

    @Override
    public ProviderType type() {
        return ProviderType.BITBUCKET;
    }

    private record Settings(String baseUrl, String workspace, String repoSlug, String token) {}

    private Settings requireSettings(ConnectorConfig config) {
        String workspace = config.setting("workspace");
        if (workspace == null || workspace.isBlank()) {
            throw new IllegalStateException("Bitbucket workspace is required");
        }
        String repoSlug = config.setting("repoSlug");
        if (repoSlug == null || repoSlug.isBlank()) {
            throw new IllegalStateException("Bitbucket repository slug is required");
        }
        URI uri = ConnectorHttp.validate(config.setting("apiBaseUrl", DEFAULT_API));
        String token = config.secret("token");
        return new Settings(
                uri.toString().replaceAll("/+$", ""),
                URLEncoder.encode(workspace.trim(), StandardCharsets.UTF_8),
                URLEncoder.encode(repoSlug.trim(), StandardCharsets.UTF_8),
                token != null ? token.trim() : ""
        );
    }

    private static Map<String, String> headers(String token) {
        Map<String, String> h = new HashMap<>();
        if (token != null && !token.isBlank()) {
            h.put("Authorization", "Bearer " + token);
        }
        return h;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            Settings s = requireSettings(config);
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client,
                    URI.create(s.baseUrl() + "/repositories/" + s.workspace() + "/" + s.repoSlug()),
                    headers(s.token()));
            JsonNode repo = JSON.readTree(raw);
            String full = repo.path("full_name").asText(config.setting("workspace") + "/" + config.setting("repoSlug"));
            return ConnectionResult.success("Bitbucket repository " + full + " verified");
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Bitbucket API returned HTTP " + e.status());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not connect to Bitbucket");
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
        String service = config.setting("workspace") + "/" + config.setting("repoSlug");
        List<LogEntry> entries = new ArrayList<>();
        try {
            HttpClient client = ConnectorHttp.client(false, null);
            String commitsRaw = ConnectorHttp.get(client,
                    URI.create(s.baseUrl() + "/repositories/" + s.workspace() + "/" + s.repoSlug() + "/commits?pagelen=15"),
                    headers(s.token()));
            JsonNode values = JSON.readTree(commitsRaw).path("values");
            if (values.isArray()) {
                for (JsonNode c : values) {
                    String hash = c.path("hash").asText("");
                    String author = c.path("author").path("raw").asText("unknown");
                    String msg = c.path("message").asText("").split("\n", 2)[0];
                    Instant ts = parseInstant(c.path("date").asText(""));
                    LogEntry entry = LogEntry.of(ProviderType.BITBUCKET, "INFO",
                            "Commit by " + author + ": " + msg, ts,
                            Map.of("sha", hash, "author", author, "service", service));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not fetch Bitbucket commits");
        }
        entries.sort(Comparator.comparing(LogEntry::getTimestamp).reversed());
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        Settings s = requireSettings(config);
        try {
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client,
                    URI.create(s.baseUrl() + "/repositories/" + s.workspace() + "/" + s.repoSlug() + "/refs/branches?pagelen=20"),
                    headers(s.token()));
            JsonNode values = JSON.readTree(raw).path("values");
            List<Map<String, Object>> branches = new ArrayList<>();
            if (values.isArray()) {
                for (JsonNode b : values) {
                    String name = b.path("name").asText("");
                    if (!name.isBlank()) {
                        branches.add(Map.of("id", name, "name", name, "type", "BRANCH"));
                    }
                }
            }
            return branches;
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

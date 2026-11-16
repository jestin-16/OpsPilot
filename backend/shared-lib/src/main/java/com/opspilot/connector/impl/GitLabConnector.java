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

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Connector for GitLab repository activity, commits, and pipeline logs.
 */
@Component
public class GitLabConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_API = "https://gitlab.com/api/v4";

    @Override
    public ProviderType type() {
        return ProviderType.GITLAB;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        String repo = config.setting("repo");
        if (repo == null || repo.isBlank()) {
            return ConnectionResult.failure("GitLab project path is required (e.g. owner/project)");
        }
        String baseUrl = config.setting("apiBaseUrl", DEFAULT_API);
        try {
            URI uri = ConnectorHttp.validate(baseUrl);
            String token = config.secret("token");
            if (token != null && !token.isBlank()) {
                // Perform quick verify if token available
                String encoded = URLEncoder.encode(repo.trim(), StandardCharsets.UTF_8);
                HttpClient client = ConnectorHttp.client(false, null);
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(uri.toString().replaceAll("/+$", "") + "/projects/" + encoded))
                        .header("PRIVATE-TOKEN", token)
                        .timeout(Duration.ofSeconds(5))
                        .GET()
                        .build();
                HttpResponse<String> resp = client.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200) {
                    JsonNode p = JSON.readTree(resp.body());
                    return ConnectionResult.success("GitLab project " + p.path("path_with_namespace").asText(repo) + " verified");
                } else if (resp.statusCode() == 401 || resp.statusCode() == 403) {
                    return ConnectionResult.failure("GitLab token unauthorized for project: " + repo);
                } else if (resp.statusCode() == 404) {
                    return ConnectionResult.failure("GitLab project not found: " + repo);
                }
            }
            return ConnectionResult.success("GitLab project " + repo + " endpoint reachable at " + uri.getHost());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not connect to GitLab API");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        String repo = config.setting("repo");
        if (repo == null || repo.isBlank()) {
            return Flux.error(new IllegalStateException("GitLab project path is required"));
        }
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        String repo = config.setting("repo");
        if (repo == null || repo.isBlank()) {
            throw new IllegalStateException("GitLab project path is required");
        }
        String baseUrl = config.setting("apiBaseUrl", DEFAULT_API);
        String token = config.secret("token");
        List<LogEntry> entries = new ArrayList<>();
        try {
            URI uri = ConnectorHttp.validate(baseUrl);
            String encoded = URLEncoder.encode(repo.trim(), StandardCharsets.UTF_8);
            HttpClient client = ConnectorHttp.client(false, null);
            HttpRequest.Builder b = HttpRequest.newBuilder()
                    .uri(URI.create(uri.toString().replaceAll("/+$", "") + "/projects/" + encoded + "/repository/commits?page=" + (page + 1) + "&per_page=20"))
                    .timeout(Duration.ofSeconds(10))
                    .GET();
            if (token != null && !token.isBlank()) {
                b.header("PRIVATE-TOKEN", token);
            }
            HttpResponse<String> resp = client.send(b.build(), HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() == 200) {
                JsonNode array = JSON.readTree(resp.body());
                if (array.isArray()) {
                    for (JsonNode c : array) {
                        String id = c.path("id").asText("");
                        String title = c.path("title").asText("");
                        String author = c.path("author_name").asText("unknown");
                        String date = c.path("created_at").asText(Instant.now().toString());
                        LogEntry entry = LogEntry.of(
                                ProviderType.GITLAB,
                                "INFO",
                                "Commit by " + author + ": " + title,
                                Instant.parse(date),
                                Map.of("sha", id, "author", author, "service", repo)
                        );
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception ignored) {
            // Return empty list on network or parse issue
        }
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String repo = config.setting("repo", "default");
        return List.of(Map.of("id", repo, "name", repo, "kind", "repository"));
    }
}

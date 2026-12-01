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
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * Connector for GitLab repository activity, commits, and pipeline status logs.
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
            String encoded = URLEncoder.encode(repo.trim(), StandardCharsets.UTF_8);
            HttpClient client = ConnectorHttp.client(false, null);
            HttpRequest.Builder b = HttpRequest.newBuilder()
                    .uri(URI.create(uri.toString().replaceAll("/+$", "") + "/projects/" + encoded))
                    .timeout(Duration.ofSeconds(5))
                    .GET();
            if (token != null && !token.isBlank()) {
                b.header("PRIVATE-TOKEN", token);
            }
            HttpResponse<String> resp = client.send(b.build(), HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() == 200) {
                JsonNode p = JSON.readTree(resp.body());
                return ConnectionResult.success("GitLab project " + p.path("path_with_namespace").asText(repo) + " verified");
            } else if (resp.statusCode() == 401 || resp.statusCode() == 403) {
                return ConnectionResult.failure("GitLab token unauthorized for project: " + repo);
            } else if (resp.statusCode() == 404) {
                return ConnectionResult.failure("GitLab project not found: " + repo);
            }
            return ConnectionResult.failure("GitLab returned HTTP " + resp.statusCode());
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
            String base = uri.toString().replaceAll("/+$", "");
            String encoded = URLEncoder.encode(repo.trim(), StandardCharsets.UTF_8);
            HttpClient client = ConnectorHttp.client(false, null);

            // Commits
            HttpResponse<String> commitResp = sendGet(client, base + "/projects/" + encoded + "/repository/commits?page=" + (page + 1) + "&per_page=15", token);
            if (commitResp.statusCode() == 200) {
                JsonNode array = JSON.readTree(commitResp.body());
                if (array.isArray()) {
                    for (JsonNode c : array) {
                        String id = c.path("id").asText("");
                        String title = c.path("title").asText("");
                        String author = c.path("author_name").asText("unknown");
                        Instant ts = parseInstant(c.path("created_at").asText(""));
                        entries.add(LogEntry.of(ProviderType.GITLAB, "INFO",
                                "Commit by " + author + ": " + title, ts,
                                Map.of("sha", id, "author", author, "service", repo, "event", "commit")));
                    }
                }
            }

            // Pipelines
            HttpResponse<String> pipeResp = sendGet(client, base + "/projects/" + encoded + "/pipelines?page=" + (page + 1) + "&per_page=10", token);
            if (pipeResp.statusCode() == 200) {
                JsonNode array = JSON.readTree(pipeResp.body());
                if (array.isArray()) {
                    for (JsonNode p : array) {
                        String status = p.path("status").asText("unknown");
                        String ref = p.path("ref").asText("");
                        String pid = p.path("id").asText("");
                        String level = ("failed".equalsIgnoreCase(status) || "canceled".equalsIgnoreCase(status)) ? "ERROR"
                                : ("running".equalsIgnoreCase(status) || "pending".equalsIgnoreCase(status)) ? "WARN" : "INFO";
                        Instant ts = parseInstant(p.path("updated_at").asText(p.path("created_at").asText("")));
                        entries.add(LogEntry.of(ProviderType.GITLAB, level,
                                "Pipeline #" + pid + " on " + ref + " (" + status + ")", ts,
                                Map.of("pipelineId", pid, "ref", ref, "status", status, "service", repo, "event", "pipeline")));
                    }
                }
            }
        } catch (Exception ignored) {
            // Return collected entries on partial network/parse error
        }
        entries.sort(Comparator.comparing(LogEntry::getTimestamp).reversed());
        return entries;
    }

    private static HttpResponse<String> sendGet(HttpClient client, String url, String token) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder().uri(URI.create(url)).timeout(Duration.ofSeconds(10)).GET();
        if (token != null && !token.isBlank()) {
            b.header("PRIVATE-TOKEN", token);
        }
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static Instant parseInstant(String text) {
        try {
            return text != null && !text.isBlank() ? Instant.parse(text) : Instant.now();
        } catch (Exception e) {
            return Instant.now();
        }
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        String repo = config.setting("repo", "default");
        return List.of(Map.of("id", repo, "name", repo, "kind", "repository"));
    }
}

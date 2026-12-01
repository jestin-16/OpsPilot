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
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * Connector for Sentry error tracking: project health verification, unresolved issues, and event history.
 */
@Component
public class SentryConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_BASE_URL = "https://sentry.io";

    @Override
    public ProviderType type() {
        return ProviderType.SENTRY;
    }

    private record Settings(String baseUrl, String org, String projectSlug, String authToken) {}

    private Settings requireSettings(ConnectorConfig config) {
        String org = config.setting("organization");
        if (org == null || org.isBlank()) {
            throw new IllegalStateException("Sentry organization slug is required");
        }
        String projectSlug = config.setting("projectSlug");
        if (projectSlug == null || projectSlug.isBlank()) {
            throw new IllegalStateException("Sentry project slug is required");
        }
        String token = config.secret("authToken");
        if (token == null || token.isBlank()) {
            token = config.secret("token");
        }
        if (token == null || token.isBlank()) {
            throw new IllegalStateException("Sentry auth token is required");
        }
        String base = config.setting("baseUrl", DEFAULT_BASE_URL);
        URI uri = ConnectorHttp.validate(base);
        return new Settings(
                uri.toString().replaceAll("/+$", ""),
                URLEncoder.encode(org.trim(), StandardCharsets.UTF_8),
                URLEncoder.encode(projectSlug.trim(), StandardCharsets.UTF_8),
                token.trim()
        );
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            Settings s = requireSettings(config);
            HttpClient client = ConnectorHttp.client(false, null);
            URI uri = URI.create(s.baseUrl() + "/api/0/projects/" + s.org() + "/" + s.projectSlug() + "/");
            String body = ConnectorHttp.get(client, uri, Map.of("Authorization", "Bearer " + s.authToken()));
            JsonNode proj = JSON.readTree(body);
            String slug = proj.path("slug").asText(config.setting("projectSlug"));
            return ConnectionResult.success("Sentry project " + config.setting("organization") + "/" + slug + " verified");
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Sentry API returned HTTP " + e.status());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not connect to Sentry");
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
            URI uri = URI.create(s.baseUrl() + "/api/0/projects/" + s.org() + "/" + s.projectSlug() + "/events/");
            String raw = ConnectorHttp.get(client, uri, Map.of("Authorization", "Bearer " + s.authToken()));
            JsonNode arr = JSON.readTree(raw);
            if (arr.isArray()) {
                for (JsonNode ev : arr) {
                    String title = ev.path("title").asText(ev.path("message").asText("Sentry event"));
                    String level = Levels.normalize(ev.path("level").asText("ERROR"));
                    String eventId = ev.path("eventID").asText(ev.path("id").asText(""));
                    String release = ev.path("release").path("version").asText("");
                    Instant ts = parseInstant(ev.path("dateCreated").asText(""));
                    LogEntry entry = LogEntry.of(ProviderType.SENTRY, level, title, ts,
                            Map.of("eventId", eventId, "release", release, "service", config.setting("projectSlug", "sentry")));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not fetch Sentry events");
        }
        entries.sort(Comparator.comparing(LogEntry::getTimestamp).reversed());
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        Settings s = requireSettings(config);
        try {
            HttpClient client = ConnectorHttp.client(false, null);
            URI uri = URI.create(s.baseUrl() + "/api/0/projects/" + s.org() + "/" + s.projectSlug() + "/issues/?query=is:unresolved");
            String raw = ConnectorHttp.get(client, uri, Map.of("Authorization", "Bearer " + s.authToken()));
            JsonNode arr = JSON.readTree(raw);
            List<Map<String, Object>> issues = new ArrayList<>();
            if (arr.isArray()) {
                for (JsonNode i : arr) {
                    issues.add(Map.of(
                            "id", i.path("shortId").asText(i.path("id").asText("")),
                            "name", i.path("title").asText("Issue"),
                            "level", i.path("level").asText("error"),
                            "count", i.path("count").asText("1")
                    ));
                }
            }
            return issues;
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

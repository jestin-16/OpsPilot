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
 * Connector for HCP Terraform / Terraform Enterprise organizations, workspaces, and plan/apply run activity.
 */
@Component
public class TerraformCloudConnector implements IntegrationConnector {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_API = "https://app.terraform.io/api/v2";

    @Override
    public ProviderType type() {
        return ProviderType.TERRAFORM_CLOUD;
    }

    private record Settings(String baseUrl, String organization, String token) {}

    private Settings requireSettings(ConnectorConfig config) {
        String org = config.setting("organization");
        if (org == null || org.isBlank()) {
            throw new IllegalStateException("Terraform organization name is required");
        }
        String token = config.secret("token");
        if (token == null || token.isBlank()) {
            throw new IllegalStateException("Terraform Cloud API token is required");
        }
        URI uri = ConnectorHttp.validate(config.setting("endpoint", DEFAULT_API));
        return new Settings(
                uri.toString().replaceAll("/+$", ""),
                URLEncoder.encode(org.trim(), StandardCharsets.UTF_8),
                token.trim()
        );
    }

    private static Map<String, String> headers(String token) {
        return Map.of(
                "Authorization", "Bearer " + token,
                "Content-Type", "application/vnd.api+json"
        );
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            Settings s = requireSettings(config);
            HttpClient client = ConnectorHttp.client(false, null);
            String raw = ConnectorHttp.get(client, URI.create(s.baseUrl() + "/organizations/" + s.organization()), headers(s.token()));
            String name = JSON.readTree(raw).path("data").path("attributes").path("name").asText(config.setting("organization"));
            return ConnectionResult.success("Terraform Cloud organization " + name + " verified");
        } catch (ConnectorHttp.HttpStatusException e) {
            return ConnectionResult.failure("Terraform Cloud returned HTTP " + e.status());
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not reach Terraform Cloud API");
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
            String raw = ConnectorHttp.get(client,
                    URI.create(s.baseUrl() + "/organizations/" + s.organization() + "/runs?page[size]=20"),
                    headers(s.token()));
            JsonNode data = JSON.readTree(raw).path("data");
            if (data.isArray()) {
                for (JsonNode run : data) {
                    JsonNode attrs = run.path("attributes");
                    String status = attrs.path("status").asText("unknown");
                    String msg = attrs.path("message").asText("Terraform run");
                    String runId = run.path("id").asText("");
                    String level = "errored".equalsIgnoreCase(status) ? "ERROR"
                            : ("applying".equalsIgnoreCase(status) || "planning".equalsIgnoreCase(status)) ? "WARN" : "INFO";
                    Instant ts = parseInstant(attrs.path("created-at").asText(""));
                    LogEntry entry = LogEntry.of(ProviderType.TERRAFORM_CLOUD, level,
                            "Run " + runId + " [" + status + "]: " + msg, ts,
                            Map.of("runId", runId, "status", status, "service", config.setting("organization", "terraform")));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not fetch Terraform Cloud runs");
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
                    URI.create(s.baseUrl() + "/organizations/" + s.organization() + "/workspaces?page[size]=25"),
                    headers(s.token()));
            JsonNode data = JSON.readTree(raw).path("data");
            List<Map<String, Object>> out = new ArrayList<>();
            if (data.isArray()) {
                for (JsonNode ws : data) {
                    JsonNode attrs = ws.path("attributes");
                    out.add(Map.of(
                            "id", ws.path("id").asText(""),
                            "name", attrs.path("name").asText("workspace"),
                            "type", "WORKSPACE",
                            "terraformVersion", attrs.path("terraform-version").asText("")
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

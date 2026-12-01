package com.opspilot.projectlogs;

import com.opspilot.util.WebhookSignature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.impl.GitHubEventMapper;
import com.opspilot.entity.Integration;
import com.opspilot.enums.IntegrationStatus;
import com.opspilot.enums.ProviderType;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.security.ingest.ProjectIngestPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Push endpoints.
 * POST /api/ingest/{projectId}: application logs, Bearer ingest token of an APP_LOGS integration (checked by IngestTokenFilter).
 * POST /api/ingest/{projectId}/github/{integrationId}: GitHub webhook deliveries, authenticated by the HMAC signature.
 */
@RestController
@RequestMapping({"/api/ingest", "/api/v1/ingest"})
public class ProjectIngestController {

    private static final ObjectMapper JSON = new ObjectMapper();
    static final int MAX_ENTRIES_PER_REQUEST = 1000;

    private final LogIngestService ingestService;
    private final IntegrationRepository integrationRepository;
    private final GitHubDeploymentRecorder deploymentRecorder;
    private final CiDeploymentRecorder ciDeploymentRecorder;
    private final int maxBodyBytes;

    public ProjectIngestController(LogIngestService ingestService, IntegrationRepository integrationRepository,
                                   GitHubDeploymentRecorder deploymentRecorder,
                                   CiDeploymentRecorder ciDeploymentRecorder,
                                   @Value("${ingest.max-body-bytes:5242880}") int maxBodyBytes) {
        this.ingestService = ingestService;
        this.integrationRepository = integrationRepository;
        this.deploymentRecorder = deploymentRecorder;
        this.ciDeploymentRecorder = ciDeploymentRecorder;
        this.maxBodyBytes = maxBodyBytes;
    }

    @PostMapping("/{projectId}")
    public ResponseEntity<Map<String, Object>> push(@PathVariable Long projectId,
                                                    @AuthenticationPrincipal ProjectIngestPrincipal principal,
                                                    HttpServletRequest request) throws IOException {
        if (principal == null || !projectId.equals(principal.projectId())) {
            throw new ForbiddenException("Token does not belong to this project");
        }
        byte[] body = readBounded(request.getInputStream());
        if (body == null) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of("error", "Body exceeds " + maxBodyBytes + " bytes"));
        }
        IngestPayloadParser.Result parsed = IngestPayloadParser.parse(body, request.getContentType(), MAX_ENTRIES_PER_REQUEST);
        List<LogEntry> stored = ingestService.ingest(projectId, principal.integrationId(), principal.integrationName(), parsed.entries());
        return ResponseEntity.accepted().body(Map.of("accepted", stored.size(), "rejected", parsed.rejected()));
    }

    /** POST /api/ingest/{projectId}/deployments: a CI pipeline reports a deployment, with the project's ingest token. */
    @PostMapping("/{projectId}/deployments")
    public ResponseEntity<Map<String, Object>> recordDeployment(@PathVariable Long projectId,
                                                                @AuthenticationPrincipal ProjectIngestPrincipal principal,
                                                                HttpServletRequest request) throws IOException {
        if (principal == null || !projectId.equals(principal.projectId())) {
            throw new ForbiddenException("Token does not belong to this project");
        }
        byte[] body = readBounded(request.getInputStream());
        if (body == null) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of("error", "Body too large"));
        }
        JsonNode json;
        try {
            json = JSON.readTree(body);
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Body is not JSON"));
        }
        if (json == null || !json.isObject()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Expected a JSON object"));
        }
        var deployment = ciDeploymentRecorder.record(projectId, principal.integrationName(), json);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "deploymentId", deployment.getId(), "status", deployment.getStatus()));
    }

    @PostMapping("/{projectId}/github/{integrationId}")
    public ResponseEntity<Map<String, Object>> githubWebhook(@PathVariable Long projectId, @PathVariable Long integrationId,
                                                             @RequestHeader(value = "X-GitHub-Event", required = false) String event,
                                                             @RequestHeader(value = "X-Hub-Signature-256", required = false) String signature,
                                                             HttpServletRequest request) throws IOException {
        Optional<Integration> found = integrationRepository.findByIdAndProjectId(integrationId, projectId)
                .filter(i -> i.getProvider() == ProviderType.GITHUB || i.getProvider() == ProviderType.CICD)
                .filter(i -> i.getStatus() != IntegrationStatus.DISCONNECTED);
        byte[] body = readBounded(request.getInputStream());
        if (body == null) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of("error", "Body too large"));
        }
        // Same answer for "no such integration" and "bad signature" so ids can't be probed.
        if (found.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid signature"));
        }
        Integration integration = found.get();
        ConnectorConfig config = ConnectorConfig.fromJson(projectId, integrationId, integration.getProvider(), integration.getName(),
                integration.getConfiguration(), integration.getCredentialReference());
        if (!WebhookSignature.verify(config.secret("webhookSecret"), body, signature)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid signature"));
        }
        if ("ping".equals(event)) {
            return ResponseEntity.ok(Map.of("accepted", 0, "message", "pong"));
        }
        JsonNode payload;
        try {
            payload = JSON.readTree(body);
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Body is not JSON"));
        }
        // Deployments made through GitHub (Actions environments, the Deployments API) become the project's
        // deployment records; everything else becomes a timeline log entry.
        if (GitHubDeploymentRecorder.handles(event)) {
            return deploymentRecorder.record(projectId, event, payload)
                    .<ResponseEntity<Map<String, Object>>>map(d -> ResponseEntity.accepted().body(Map.of("accepted", 1, "deploymentId", d.getId())))
                    .orElseGet(() -> ResponseEntity.ok(Map.of("accepted", 0, "message", "No deployment in payload")));
        }
        Optional<LogEntry> entry = GitHubEventMapper.fromWebhook(event, payload, integration.getProvider());
        if (entry.isEmpty()) {
            return ResponseEntity.ok(Map.of("accepted", 0, "message", "Event type ignored"));
        }
        ingestService.ingest(projectId, integrationId, integration.getName(), List.of(entry.get()));
        return ResponseEntity.accepted().body(Map.of("accepted", 1));
    }

    @PostMapping("/{projectId}/gitlab/{integrationId}")
    public ResponseEntity<Map<String, Object>> gitlabWebhook(@PathVariable Long projectId, @PathVariable Long integrationId,
                                                             @RequestHeader(value = "X-Gitlab-Event", required = false) String event,
                                                             @RequestHeader(value = "X-Gitlab-Token", required = false) String token,
                                                             HttpServletRequest request) throws IOException {
        Optional<Integration> found = integrationRepository.findByIdAndProjectId(integrationId, projectId)
                .filter(i -> i.getProvider() == ProviderType.GITLAB)
                .filter(i -> i.getStatus() != IntegrationStatus.DISCONNECTED);
        byte[] body = readBounded(request.getInputStream());
        if (body == null) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of("error", "Body too large"));
        }
        if (found.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid webhook token"));
        }
        Integration integration = found.get();
        ConnectorConfig config = ConnectorConfig.fromJson(projectId, integrationId, integration.getProvider(), integration.getName(),
                integration.getConfiguration(), integration.getCredentialReference());
        String expected = config.secret("webhookSecret");
        if (expected == null || expected.isBlank() || token == null
                || !java.security.MessageDigest.isEqual(
                        expected.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                        token.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid webhook token"));
        }
        JsonNode payload;
        try {
            payload = JSON.readTree(body);
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Body is not JSON"));
        }
        String kind = payload.path("object_kind").asText(event != null ? event : "event");
        String project = payload.path("project").path("path_with_namespace").asText("gitlab");
        String level = "INFO";
        String message;
        if ("pipeline".equalsIgnoreCase(kind)) {
            JsonNode attrs = payload.path("object_attributes");
            String status = attrs.path("status").asText("unknown");
            String ref = attrs.path("ref").asText("");
            if ("failed".equalsIgnoreCase(status) || "canceled".equalsIgnoreCase(status)) level = "ERROR";
            else if ("running".equalsIgnoreCase(status) || "pending".equalsIgnoreCase(status)) level = "WARN";
            message = "Pipeline #" + attrs.path("id").asText("") + " on " + ref + " (" + status + ")";
        } else if ("merge_request".equalsIgnoreCase(kind)) {
            JsonNode attrs = payload.path("object_attributes");
            message = "Merge request !" + attrs.path("iid").asText("") + " " + attrs.path("action").asText("updated")
                    + ": " + attrs.path("title").asText("");
        } else {
            String user = payload.path("user_name").asText(payload.path("user_username").asText("someone"));
            String ref = payload.path("ref").asText("").replace("refs/heads/", "");
            int commits = payload.path("total_commits_count").asInt(payload.path("commits").size());
            message = user + " pushed " + commits + " commit(s) to " + (ref.isBlank() ? "repo" : ref);
        }
        LogEntry entry = LogEntry.of(ProviderType.GITLAB, level, message, java.time.Instant.now(),
                Map.of("service", project, "event", kind));
        ingestService.ingest(projectId, integrationId, integration.getName(), List.of(entry));
        return ResponseEntity.accepted().body(Map.of("accepted", 1));
    }

    @PostMapping("/{projectId}/sentry/{integrationId}")
    public ResponseEntity<Map<String, Object>> sentryWebhook(@PathVariable Long projectId, @PathVariable Long integrationId,
                                                             @RequestHeader(value = "Sentry-Hook-Signature", required = false) String signature,
                                                             HttpServletRequest request) throws IOException {
        Optional<Integration> found = integrationRepository.findByIdAndProjectId(integrationId, projectId)
                .filter(i -> i.getProvider() == ProviderType.SENTRY)
                .filter(i -> i.getStatus() != IntegrationStatus.DISCONNECTED);
        byte[] body = readBounded(request.getInputStream());
        if (body == null) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of("error", "Body too large"));
        }
        if (found.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid signature"));
        }
        Integration integration = found.get();
        ConnectorConfig config = ConnectorConfig.fromJson(projectId, integrationId, integration.getProvider(), integration.getName(),
                integration.getConfiguration(), integration.getCredentialReference());
        String secret = config.secret("webhookSecret");
        if (!WebhookSignature.verify(secret, body, signature != null && !signature.startsWith("sha256=") ? "sha256=" + signature : signature)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid signature"));
        }
        JsonNode payload;
        try {
            payload = JSON.readTree(body);
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Body is not JSON"));
        }
        JsonNode issue = payload.path("data").path("issue");
        String title = issue.path("title").asText(payload.path("data").path("event").path("title").asText("Sentry issue alert"));
        String level = com.opspilot.connector.Levels.normalize(issue.path("level").asText("ERROR"));
        String projectSlug = issue.path("project").path("slug").asText("sentry");
        LogEntry entry = LogEntry.of(ProviderType.SENTRY, level, title, java.time.Instant.now(),
                Map.of("service", projectSlug, "action", payload.path("action").asText("triggered")));
        ingestService.ingest(projectId, integrationId, integration.getName(), List.of(entry));
        return ResponseEntity.accepted().body(Map.of("accepted", 1));
    }

    /** Returns null when the body is larger than the limit. */
    private byte[] readBounded(InputStream in) throws IOException {
        byte[] data = in.readNBytes(maxBodyBytes + 1);
        return data.length > maxBodyBytes ? null : data;
    }
}

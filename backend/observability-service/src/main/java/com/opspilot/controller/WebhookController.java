package com.opspilot.controller;

import com.opspilot.dto.WebhookPayload;
import com.opspilot.entity.LogEntity;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.Project;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.entity.CommitLogEntity;
import com.opspilot.entity.PullRequestLogEntity;
import com.opspilot.repository.CommitLogRepository;
import com.opspilot.repository.PullRequestLogRepository;
import com.opspilot.service.PipelineAiAnalysisService;
import com.opspilot.event.InfrastructureEvent;
import com.opspilot.event.EventType;
import com.opspilot.enums.ProviderType;
import com.opspilot.messaging.EventPublisher;
import com.opspilot.messaging.EventEnvelope;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.util.WebhookSignature;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.time.LocalDateTime;

import java.util.HashMap;
import java.util.Map;

@RestController
@RequestMapping({"/api/v1/webhooks", "/api/webhooks"})
public class WebhookController {

    @Autowired
    private PipelineRunRepository pipelineRunRepository;

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private LogRepository logRepository;

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired
    private CommitLogRepository commitLogRepository;

    @Autowired(required = false)
    private PullRequestLogRepository pullRequestLogRepository;

    @Autowired(required = false)
    private PipelineAiAnalysisService pipelineAiAnalysisService;

    @Autowired
    private EventPublisher eventPublisher;

    @Autowired
    private ObjectMapper objectMapper;

    @Value("${GITHUB_WEBHOOK_SECRET:}")
    private String githubWebhookSecret;

    @Value("${GITLAB_WEBHOOK_SECRET:}")
    private String gitlabWebhookSecret;

    @PostMapping("/github")
    public ResponseEntity<Map<String, Object>> handleGitHubWebhook(
            @RequestHeader(value = "X-GitHub-Event", defaultValue = "push") String eventType,
            @RequestHeader(value = "X-Hub-Signature-256", required = false) String signature,
            @RequestBody byte[] rawBody
    ) {
        // Fail closed: this endpoint is public, so the HMAC signature is the only thing proving GitHub sent it.
        if (githubWebhookSecret == null || githubWebhookSecret.isBlank()) {
            return ResponseEntity.status(503).body(Map.of("message",
                    "GitHub webhook secret is not configured (set GITHUB_WEBHOOK_SECRET), or use a project integration's webhook URL"));
        }
        if (!WebhookSignature.verify(githubWebhookSecret, rawBody, signature)) {
            return ResponseEntity.status(401).body(Map.of("message", "Missing or invalid X-Hub-Signature-256"));
        }
        WebhookPayload payload;
        com.fasterxml.jackson.databind.JsonNode rootNode;
        try {
            payload = objectMapper.readValue(rawBody, WebhookPayload.class);
            rootNode = objectMapper.readTree(rawBody);
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid JSON payload"));
        }

        String repoName = payload.getRepository() != null ? payload.getRepository().getName() : "unknown-repo";
        Project matchedProject = projectRepository.findByRepositoryName(repoName.toLowerCase()).stream()
                .findFirst()
                .orElse(null);

        if ("pull_request".equalsIgnoreCase(eventType) && rootNode.has("pull_request")) {
            return handlePullRequestWebhook(matchedProject, repoName, rootNode);
        }

        if ("workflow_run".equalsIgnoreCase(eventType) && rootNode.has("workflow_run")) {
            return handleWorkflowRunWebhook(matchedProject, repoName, rootNode);
        }

        // Events without a head commit (ping, tag, branch delete) are recorded as such, not with invented values.
        String branch = payload.getRef() != null ? payload.getRef().replace("refs/heads/", "") : "unknown";
        String headId = payload.getHeadCommit() != null ? payload.getHeadCommit().getId() : null;
        String commitSha = headId != null ? headId.substring(0, Math.min(7, headId.length())) : "none";
        String commitMessage = payload.getHeadCommit() != null && payload.getHeadCommit().getMessage() != null
                ? payload.getHeadCommit().getMessage() : "(no commit)";
        String author = (payload.getHeadCommit() != null && payload.getHeadCommit().getAuthor() != null)
                ? payload.getHeadCommit().getAuthor().getName()
                : "unknown";

        PipelineRunEntity run = new PipelineRunEntity(
                matchedProject,
                eventType,
                branch,
                commitSha,
                commitMessage,
                author,
                "RECEIVED" // a push says nothing about whether a pipeline passed
        );

        PipelineRunEntity savedRun = pipelineRunRepository.save(run);

        // Emit Log
        logRepository.save(new LogEntity(
                null,
                "cicd-webhook-service",
                "INFO",
                "GitHub Webhook [" + eventType + "] received for repo: " + repoName + " branch: " + branch + " commit: " + commitSha
        ));

        // Save Commit Log
        commitLogRepository.save(new CommitLogEntity(
                matchedProject,
                commitSha,
                branch,
                author,
                commitMessage
        ));

        // Emit Notification
        notificationRepository.save(new NotificationEntity(
                matchedProject != null ? matchedProject.getOwner() : null,
                null,
                "GitHub " + eventType + " received on " + branch + " [" + commitSha + "] (run #" + savedRun.getRunId() + ")",
                "SYSTEM_ALERT"
        ));

        // Emit Normalized Infrastructure Event
        String eventId = "github-" + repoName + "-" + commitSha + "-" + eventType;
        
        InfrastructureEvent infraEvent = new InfrastructureEvent();
        infraEvent.setId(eventId);
        infraEvent.setTimestamp(LocalDateTime.now());
        infraEvent.setProjectId(matchedProject != null ? matchedProject.getId() : null);
        infraEvent.setProvider(ProviderType.GITHUB);
        infraEvent.setResourceId(repoName + "/" + branch);
        infraEvent.setEventType(EventType.DEPLOYMENT_STARTED); // default map for webhook push
        infraEvent.setSeverity("INFO");
        infraEvent.setMessage("GitHub Webhook [" + eventType + "] received for repo: " + repoName);
        infraEvent.setMetadata("commitSha: " + commitSha + ", branch: " + branch);

        EventEnvelope envelope = new EventEnvelope();
        envelope.setEventId(eventId);
        envelope.setEventType(EventType.DEPLOYMENT_STARTED);
        envelope.setProjectId(matchedProject != null ? matchedProject.getId() : null);
        envelope.setSource("github-webhook");
        envelope.setPayload(infraEvent);
        
        eventPublisher.publish(envelope);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "processed");
        response.put("runId", savedRun.getRunId());
        response.put("eventType", eventType);
        response.put("commitSha", commitSha);
        return ResponseEntity.ok(response);
    }

    private ResponseEntity<Map<String, Object>> handlePullRequestWebhook(
            Project matchedProject,
            String repoName,
            com.fasterxml.jackson.databind.JsonNode rootNode) {
        com.fasterxml.jackson.databind.JsonNode prNode = rootNode.path("pull_request");
        int prNumber = prNode.path("number").asInt(0);
        String title = prNode.path("title").asText("Pull Request #" + prNumber);
        String action = rootNode.path("action").asText("updated");
        boolean merged = prNode.path("merged").asBoolean(false);
        String state = merged ? "MERGED" : prNode.path("state").asText("open").toUpperCase();
        String author = prNode.path("user").path("login").asText(rootNode.path("sender").path("login").asText("github"));
        String sourceBranch = prNode.path("head").path("ref").asText("feature");
        String targetBranch = prNode.path("base").path("ref").asText("main");
        String headSha = prNode.path("head").path("sha").asText("");
        String htmlUrl = prNode.path("html_url").asText(null);

        if (pullRequestLogRepository != null && prNumber > 0) {
            PullRequestLogEntity pr = (matchedProject != null
                    ? pullRequestLogRepository.findByProject_IdAndPrNumber(matchedProject.getId(), prNumber)
                    : java.util.Optional.<PullRequestLogEntity>empty())
                    .orElseGet(PullRequestLogEntity::new);
            pr.setProject(matchedProject);
            pr.setPrNumber(prNumber);
            pr.setTitle(title);
            pr.setState(state);
            pr.setAuthor(author);
            pr.setSourceBranch(sourceBranch);
            pr.setTargetBranch(targetBranch);
            pr.setHeadSha(headSha);
            pr.setHtmlUrl(htmlUrl);
            if (prNode.has("additions")) pr.setAdditions(prNode.path("additions").asInt());
            if (prNode.has("deletions")) pr.setDeletions(prNode.path("deletions").asInt());
            if (prNode.has("changed_files")) pr.setChangedFiles(prNode.path("changed_files").asInt());
            if (merged) pr.setMergedAt(LocalDateTime.now());
            pr.setUpdatedAt(LocalDateTime.now());
            pullRequestLogRepository.save(pr);
        }

        logRepository.save(new LogEntity(
                null,
                "github-pull-request",
                "INFO",
                "PR #" + prNumber + " (" + action + " -> " + state + "): " + title + " [" + sourceBranch + " -> " + targetBranch + "] by " + author
        ));

        NotificationEntity notif = new NotificationEntity(
                matchedProject != null ? matchedProject.getOwner() : null,
                null,
                "Pull Request #" + prNumber + " " + (merged ? "merged" : action) + " in " + repoName + ": " + title,
                "PULL_REQUEST"
        );
        notif.setTitle("PR #" + prNumber + " · " + state);
        notif.setProjectId(matchedProject != null ? matchedProject.getId() : null);
        notif.setSourceType("PULL_REQUEST");
        notificationRepository.save(notif);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "processed");
        response.put("eventType", "pull_request");
        response.put("prNumber", prNumber);
        response.put("state", state);
        return ResponseEntity.ok(response);
    }

    private ResponseEntity<Map<String, Object>> handleWorkflowRunWebhook(
            Project matchedProject,
            String repoName,
            com.fasterxml.jackson.databind.JsonNode rootNode) {
        com.fasterxml.jackson.databind.JsonNode wr = rootNode.path("workflow_run");
        String externalId = wr.path("id").asText(null);
        String branch = wr.path("head_branch").asText("main");
        String sha = wr.path("head_sha").asText("");
        String workflowName = wr.path("name").asText("GitHub Actions");
        String commitMsg = wr.path("head_commit").path("message").asText(wr.path("display_title").asText("Workflow run"));
        String author = wr.path("actor").path("login").asText("GitHub Actions");
        String ghStatus = wr.path("status").asText("queued");
        String conclusion = wr.path("conclusion").asText("");
        final String finalStatus = "completed".equalsIgnoreCase(ghStatus)
                ? ("success".equalsIgnoreCase(conclusion) ? "SUCCESS" : "FAILED")
                : "IN_PROGRESS";
        String htmlUrl = wr.path("html_url").asText(null);

        PipelineRunEntity run = (externalId != null ? pipelineRunRepository.findByExternalRunId(externalId) : java.util.Optional.<PipelineRunEntity>empty())
                .orElseGet(() -> new PipelineRunEntity(matchedProject, "workflow_run", branch, sha, commitMsg, author, finalStatus));
        if (run.getProject() == null) run.setProject(matchedProject);
        run.setStatus(finalStatus);
        run.setExternalRunId(externalId);
        run.setWorkflowName(workflowName);
        run.setHtmlUrl(htmlUrl);
        run.setExitCode("SUCCESS".equals(finalStatus) ? 0 : ("FAILED".equals(finalStatus) ? 1 : null));
        if (run.getBuildLogs() == null && htmlUrl != null) {
            run.setBuildLogs("Logs available at: " + htmlUrl);
        }
        run = pipelineRunRepository.save(run);

        if ("FAILED".equals(finalStatus) && pipelineAiAnalysisService != null) {
            try {
                run = pipelineAiAnalysisService.analyzeAndNotify(run);
            } catch (Exception ignored) {}
        }

        Map<String, Object> response = new HashMap<>();
        response.put("status", "processed");
        response.put("eventType", "workflow_run");
        response.put("runId", run.getRunId());
        response.put("runStatus", run.getStatus());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/gitlab")
    public ResponseEntity<Map<String, Object>> handleGitLabWebhook(
            @RequestHeader(value = "X-Gitlab-Event", defaultValue = "Push Hook") String eventType,
            @RequestHeader(value = "X-Gitlab-Token", required = false) String gitlabToken,
            @RequestBody byte[] rawBody
    ) {
        if (gitlabWebhookSecret == null || gitlabWebhookSecret.isBlank()) {
            return ResponseEntity.status(503).body(Map.of("message",
                    "GitLab webhook secret is not configured (set GITLAB_WEBHOOK_SECRET), or use a project integration's webhook URL"));
        }
        if (gitlabToken == null || !java.security.MessageDigest.isEqual(
                gitlabWebhookSecret.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                gitlabToken.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
            return ResponseEntity.status(401).body(Map.of("message", "Missing or invalid X-Gitlab-Token"));
        }

        Map<String, Object> payload;
        try {
            payload = objectMapper.readValue(rawBody, new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid JSON payload"));
        }

        String repoName = "unknown-repo";
        if (payload.get("project") instanceof Map<?, ?> proj && proj.get("name") != null) {
            repoName = proj.get("name").toString();
        }
        String ref = payload.get("ref") != null ? payload.get("ref").toString() : "refs/heads/main";
        String branch = ref.replace("refs/heads/", "");
        String commitSha = "none";
        String commitMessage = "(no commit)";
        String author = "unknown";

        if (payload.get("commits") instanceof java.util.List<?> commits && !commits.isEmpty()) {
            if (commits.get(0) instanceof Map<?, ?> firstCommit) {
                commitSha = firstCommit.get("id") != null ? firstCommit.get("id").toString().substring(0, Math.min(7, firstCommit.get("id").toString().length())) : "none";
                commitMessage = firstCommit.get("message") != null ? firstCommit.get("message").toString() : commitMessage;
                if (firstCommit.get("author") instanceof Map<?, ?> auth && auth.get("name") != null) {
                    author = auth.get("name").toString();
                }
            }
        } else if (payload.get("checkout_sha") != null) {
            String sha = payload.get("checkout_sha").toString();
            commitSha = sha.substring(0, Math.min(7, sha.length()));
            author = payload.get("user_name") != null ? payload.get("user_name").toString() : author;
        }

        Project matchedProject = projectRepository.findByRepositoryName(repoName.toLowerCase()).stream()
                .findFirst()
                .orElse(null);

        PipelineRunEntity run = new PipelineRunEntity(
                matchedProject,
                eventType,
                branch,
                commitSha,
                commitMessage,
                author,
                "RECEIVED"
        );
        PipelineRunEntity savedRun = pipelineRunRepository.save(run);

        logRepository.save(new LogEntity(
                null,
                "cicd-webhook-service",
                "INFO",
                "GitLab Webhook [" + eventType + "] received for repo: " + repoName + " branch: " + branch + " commit: " + commitSha
        ));

        commitLogRepository.save(new CommitLogEntity(
                matchedProject,
                commitSha,
                branch,
                author,
                commitMessage
        ));

        notificationRepository.save(new NotificationEntity(
                matchedProject != null ? matchedProject.getOwner() : null,
                null,
                "GitLab " + eventType + " received on " + branch + " [" + commitSha + "] (run #" + savedRun.getRunId() + ")",
                "SYSTEM_ALERT"
        ));

        String eventId = "gitlab-" + repoName + "-" + commitSha + "-" + eventType;
        InfrastructureEvent infraEvent = new InfrastructureEvent();
        infraEvent.setId(eventId);
        infraEvent.setTimestamp(LocalDateTime.now());
        infraEvent.setProjectId(matchedProject != null ? matchedProject.getId() : null);
        infraEvent.setProvider(ProviderType.GITLAB);
        infraEvent.setResourceId(repoName + "/" + branch);
        infraEvent.setEventType(EventType.DEPLOYMENT_STARTED);
        infraEvent.setSeverity("INFO");
        infraEvent.setMessage("GitLab Webhook [" + eventType + "] received for repo: " + repoName);
        infraEvent.setMetadata("commitSha: " + commitSha + ", branch: " + branch);

        EventEnvelope envelope = new EventEnvelope();
        envelope.setEventId(eventId);
        envelope.setEventType(EventType.DEPLOYMENT_STARTED);
        envelope.setProjectId(matchedProject != null ? matchedProject.getId() : null);
        envelope.setSource("gitlab-webhook");
        envelope.setPayload(infraEvent);

        eventPublisher.publish(envelope);

        Map<String, Object> resp = new HashMap<>();
        resp.put("status", "processed");
        resp.put("runId", savedRun.getRunId());
        resp.put("eventType", eventType);
        resp.put("commitSha", commitSha);
        return ResponseEntity.ok(resp);
    }
}

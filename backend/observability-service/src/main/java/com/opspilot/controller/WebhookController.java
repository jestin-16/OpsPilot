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
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.net.URI;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@RestController
@RequestMapping({"/api/v1/webhooks", "/api/webhooks"})
public class WebhookController {

    private static final Logger log = LoggerFactory.getLogger(WebhookController.class);
    private static final String GITHUB_WORKFLOW_EVENT = "workflow_run";
    private static final String GITLAB_PIPELINE_EVENT = "gitlab_pipeline";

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

    private record RepoIdentity(String provider, String shortName, String fullName, String url) {
        boolean hasFullIdentity() {
            return (fullName != null && !fullName.isBlank()) || (url != null && !url.isBlank());
        }

        String canonicalUrl() {
            if (url != null && !url.isBlank()) {
                return stripTrailingSlashAndGit(url.trim());
            }
            if (fullName != null && !fullName.isBlank()) {
                String host = "GITLAB".equals(provider) ? "https://gitlab.com/" : "https://github.com/";
                return host + stripLeadingAndTrailingSlashes(fullName.trim());
            }
            return shortName != null ? shortName.trim().toLowerCase(Locale.ROOT) : "unknown-repo";
        }
    }

    private record ProjectMatch(Project project, String reason) {}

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

        com.fasterxml.jackson.databind.JsonNode repoNode = rootNode.path("repository");
        String repoName = textOrNull(repoNode, "name");
        if (repoName == null && payload.getRepository() != null && payload.getRepository().getName() != null) {
            repoName = payload.getRepository().getName();
        }
        if (repoName == null || repoName.isBlank()) {
            repoName = "unknown-repo";
        }
        String fullName = textOrNull(repoNode, "full_name");
        if (fullName == null) {
            String ownerLogin = textOrNull(repoNode.path("owner"), "login");
            if (ownerLogin != null && !"unknown-repo".equals(repoName)) {
                fullName = ownerLogin + "/" + repoName;
            }
        }
        String repoUrl = firstNonBlank(textOrNull(repoNode, "html_url"), textOrNull(repoNode, "clone_url"));
        RepoIdentity identity = new RepoIdentity("GITHUB", repoName, fullName, repoUrl);
        ProjectMatch match = resolveProject(identity);
        if (match.project() == null) {
            return ignoredResponse(eventType, match.reason());
        }
        Project matchedProject = match.project();

        if ("pull_request".equalsIgnoreCase(eventType) && rootNode.has("pull_request")) {
            return handlePullRequestWebhook(matchedProject, repoName, rootNode);
        }

        if (GITHUB_WORKFLOW_EVENT.equalsIgnoreCase(eventType) && rootNode.has("workflow_run")) {
            return handleWorkflowRunWebhook(matchedProject, identity, rootNode);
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
        run.setRepoUrl(identity.canonicalUrl());

        PipelineRunEntity savedRun = pipelineRunRepository.save(run);

        // Emit Log
        LogEntity logEntry = new LogEntity(
                null,
                "cicd-webhook-service",
                "INFO",
                "GitHub Webhook [" + eventType + "] received for repo: " + repoName + " branch: " + branch + " commit: " + commitSha
        );
        logEntry.setProject(matchedProject);
        logEntry.setSourceType(ProviderType.GITHUB.name());
        logRepository.save(logEntry);

        // Save Commit Log
        commitLogRepository.save(new CommitLogEntity(
                matchedProject,
                commitSha,
                branch,
                author,
                commitMessage
        ));

        // Emit Normalized Infrastructure Event
        String eventId = "github-" + repoName + "-" + commitSha + "-" + eventType;
        
        InfrastructureEvent infraEvent = new InfrastructureEvent();
        infraEvent.setId(eventId);
        infraEvent.setTimestamp(LocalDateTime.now());
        infraEvent.setProjectId(matchedProject.getId());
        infraEvent.setProvider(ProviderType.GITHUB);
        infraEvent.setResourceId(repoName + "/" + branch);
        infraEvent.setEventType(EventType.DEPLOYMENT_STARTED); // default map for webhook push
        infraEvent.setSeverity("INFO");
        infraEvent.setMessage("GitHub Webhook [" + eventType + "] received for repo: " + repoName);
        infraEvent.setMetadata("commitSha: " + commitSha + ", branch: " + branch);

        EventEnvelope envelope = new EventEnvelope();
        envelope.setEventId(eventId);
        envelope.setEventType(EventType.DEPLOYMENT_STARTED);
        envelope.setProjectId(matchedProject.getId());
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
        String state = merged ? "MERGED" : prNode.path("state").asText("open").toUpperCase(Locale.ROOT);
        String author = prNode.path("user").path("login").asText(rootNode.path("sender").path("login").asText("github"));
        String sourceBranch = prNode.path("head").path("ref").asText("feature");
        String targetBranch = prNode.path("base").path("ref").asText("main");
        String headSha = prNode.path("head").path("sha").asText("");
        String htmlUrl = prNode.path("html_url").asText(null);

        if (pullRequestLogRepository != null && prNumber > 0) {
            PullRequestLogEntity pr = pullRequestLogRepository.findByProject_IdAndPrNumber(matchedProject.getId(), prNumber)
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

        LogEntity logEntry = new LogEntity(
                null,
                "github-pull-request",
                "INFO",
                "PR #" + prNumber + " (" + action + " -> " + state + "): " + title + " [" + sourceBranch + " -> " + targetBranch + "] by " + author
        );
        logEntry.setProject(matchedProject);
        logEntry.setSourceType(ProviderType.GITHUB.name());
        logRepository.save(logEntry);

        NotificationEntity notif = new NotificationEntity(
                matchedProject.getOwner(),
                null,
                "Pull Request #" + prNumber + " " + (merged ? "merged" : action) + " in " + repoName + ": " + title,
                "PULL_REQUEST"
        );
        notif.setTitle("PR #" + prNumber + " · " + state);
        notif.setProjectId(matchedProject.getId());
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
            RepoIdentity identity,
            com.fasterxml.jackson.databind.JsonNode rootNode) {
        com.fasterxml.jackson.databind.JsonNode wr = rootNode.path("workflow_run");
        String externalId = textOrNull(wr, "id");
        String branch = wr.path("head_branch").asText("main");
        String sha = wr.path("head_sha").asText("");
        String workflowName = wr.path("name").asText("GitHub Actions");
        String commitMsg = wr.path("head_commit").path("message").asText(wr.path("display_title").asText("Workflow run"));
        String author = wr.path("actor").path("login").asText("GitHub Actions");
        String ghStatus = wr.path("status").asText("queued");
        String conclusion = wr.path("conclusion").asText("");
        String finalStatus = mapGitHubWorkflowStatus(ghStatus, conclusion);
        String htmlUrl = textOrNull(wr, "html_url");
        String canonicalRepoUrl = identity.canonicalUrl();

        PipelineRunEntity run = findScopedRun(matchedProject.getId(), GITHUB_WORKFLOW_EVENT, canonicalRepoUrl, externalId)
                .orElseGet(() -> new PipelineRunEntity(matchedProject, GITHUB_WORKFLOW_EVENT, branch, sha, commitMsg, author, finalStatus));
        boolean alreadyDiagnosed = run.getAiRootCause() != null && !run.getAiRootCause().isBlank();

        run.setProject(matchedProject);
        run.setEventType(GITHUB_WORKFLOW_EVENT);
        run.setRepoUrl(canonicalRepoUrl);
        run.setBranch(branch);
        run.setCommitSha(sha);
        run.setCommitMessage(commitMsg);
        run.setAuthor(author);
        run.setStatus(finalStatus);
        run.setExternalRunId(externalId);
        run.setWorkflowName(workflowName);
        run.setHtmlUrl(htmlUrl);
        run.setExitCode(exitCodeForStatus(finalStatus));
        if (run.getBuildLogs() == null && htmlUrl != null) {
            run.setBuildLogs("Logs available at: " + htmlUrl);
        }
        run = pipelineRunRepository.save(run);

        if (isObservedFailure(finalStatus) && !alreadyDiagnosed && pipelineAiAnalysisService != null) {
            try {
                run = pipelineAiAnalysisService.analyzeAndNotify(run);
            } catch (Exception e) {
                log.warn("Pipeline AI analysis failed for GitHub run {} ({})", run.getRunId(), e.getClass().getSimpleName());
            }
        }

        Map<String, Object> response = new HashMap<>();
        response.put("status", "processed");
        response.put("eventType", GITHUB_WORKFLOW_EVENT);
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
        String fullName = null;
        String repoUrl = null;
        if (payload.get("project") instanceof Map<?, ?> proj) {
            if (proj.get("name") != null && !proj.get("name").toString().isBlank()) {
                repoName = proj.get("name").toString();
            }
            if (proj.get("path_with_namespace") != null && !proj.get("path_with_namespace").toString().isBlank()) {
                fullName = proj.get("path_with_namespace").toString();
            }
            repoUrl = firstNonBlank(
                    proj.get("web_url") != null ? proj.get("web_url").toString() : null,
                    proj.get("git_http_url") != null ? proj.get("git_http_url").toString() : null,
                    proj.get("http_url") != null ? proj.get("http_url").toString() : null
            );
        }

        RepoIdentity identity = new RepoIdentity("GITLAB", repoName, fullName, repoUrl);
        ProjectMatch match = resolveProject(identity);
        if (match.project() == null) {
            return ignoredResponse(eventType, match.reason());
        }
        Project matchedProject = match.project();

        String objectKind = payload.get("object_kind") != null ? payload.get("object_kind").toString() : "";
        boolean isPipelineEvent = "pipeline".equalsIgnoreCase(objectKind)
                || ("Pipeline Hook".equalsIgnoreCase(eventType) && payload.get("object_attributes") instanceof Map<?, ?>);
        if (isPipelineEvent && payload.get("object_attributes") instanceof Map<?, ?> attrs) {
            return handleGitLabPipelineWebhook(matchedProject, identity, payload, attrs);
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

        PipelineRunEntity run = new PipelineRunEntity(
                matchedProject,
                eventType,
                branch,
                commitSha,
                commitMessage,
                author,
                "RECEIVED"
        );
        run.setRepoUrl(identity.canonicalUrl());
        PipelineRunEntity savedRun = pipelineRunRepository.save(run);

        LogEntity logEntry = new LogEntity(
                null,
                "cicd-webhook-service",
                "INFO",
                "GitLab Webhook [" + eventType + "] received for repo: " + repoName + " branch: " + branch + " commit: " + commitSha
        );
        logEntry.setProject(matchedProject);
        logEntry.setSourceType(ProviderType.GITLAB.name());
        logRepository.save(logEntry);

        commitLogRepository.save(new CommitLogEntity(
                matchedProject,
                commitSha,
                branch,
                author,
                commitMessage
        ));

        String eventId = "gitlab-" + repoName + "-" + commitSha + "-" + eventType;
        InfrastructureEvent infraEvent = new InfrastructureEvent();
        infraEvent.setId(eventId);
        infraEvent.setTimestamp(LocalDateTime.now());
        infraEvent.setProjectId(matchedProject.getId());
        infraEvent.setProvider(ProviderType.GITLAB);
        infraEvent.setResourceId(repoName + "/" + branch);
        infraEvent.setEventType(EventType.DEPLOYMENT_STARTED);
        infraEvent.setSeverity("INFO");
        infraEvent.setMessage("GitLab Webhook [" + eventType + "] received for repo: " + repoName);
        infraEvent.setMetadata("commitSha: " + commitSha + ", branch: " + branch);

        EventEnvelope envelope = new EventEnvelope();
        envelope.setEventId(eventId);
        envelope.setEventType(EventType.DEPLOYMENT_STARTED);
        envelope.setProjectId(matchedProject.getId());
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

    private ResponseEntity<Map<String, Object>> handleGitLabPipelineWebhook(
            Project matchedProject,
            RepoIdentity identity,
            Map<String, Object> payload,
            Map<?, ?> attrs) {
        String externalId = attrs.get("id") != null ? attrs.get("id").toString() : null;
        String branch = attrs.get("ref") != null ? attrs.get("ref").toString().replace("refs/heads/", "") : "main";
        String sha = attrs.get("sha") != null ? attrs.get("sha").toString() : "";
        String commitMsg = "GitLab pipeline";
        String author = "GitLab";
        if (payload.get("commit") instanceof Map<?, ?> commit) {
            if (commit.get("message") != null && !commit.get("message").toString().isBlank()) {
                commitMsg = commit.get("message").toString();
            }
            if (commit.get("author") instanceof Map<?, ?> commitAuthor && commitAuthor.get("name") != null) {
                author = commitAuthor.get("name").toString();
            }
        }
        if ("GitLab".equals(author) && payload.get("user") instanceof Map<?, ?> user && user.get("name") != null) {
            author = user.get("name").toString();
        }
        String rawStatus = attrs.get("status") != null ? attrs.get("status").toString() : "";
        String finalStatus = mapGitLabPipelineStatus(rawStatus);
        String canonicalRepoUrl = identity.canonicalUrl();
        String pipelineUrl = (attrs.get("url") != null && !attrs.get("url").toString().isBlank())
                ? attrs.get("url").toString()
                : (externalId != null && identity.url() != null
                        ? stripTrailingSlashAndGit(identity.url()) + "/-/pipelines/" + externalId
                        : null);
        String workflowName = "GitLab Pipeline";

        PipelineRunEntity run = findScopedRun(matchedProject.getId(), GITLAB_PIPELINE_EVENT, canonicalRepoUrl, externalId)
                .orElseGet(PipelineRunEntity::new);
        boolean alreadyDiagnosed = run.getAiRootCause() != null && !run.getAiRootCause().isBlank();

        run.setProject(matchedProject);
        run.setEventType(GITLAB_PIPELINE_EVENT);
        run.setRepoUrl(canonicalRepoUrl);
        run.setBranch(branch);
        run.setCommitSha(sha);
        run.setCommitMessage(commitMsg);
        run.setAuthor(author);
        run.setStatus(finalStatus);
        run.setExternalRunId(externalId);
        run.setWorkflowName(workflowName);
        run.setHtmlUrl(pipelineUrl);
        run.setExitCode(exitCodeForStatus(finalStatus));
        if (attrs.get("duration") instanceof Number durationSeconds) {
            run.setDurationMs(durationSeconds.longValue() * 1000L);
        }
        if (run.getBuildLogs() == null && pipelineUrl != null) {
            run.setBuildLogs("Logs available at: " + pipelineUrl);
        }
        run = pipelineRunRepository.save(run);

        if (isObservedFailure(finalStatus) && !alreadyDiagnosed && pipelineAiAnalysisService != null) {
            try {
                run = pipelineAiAnalysisService.analyzeAndNotify(run);
            } catch (Exception e) {
                log.warn("Pipeline AI analysis failed for GitLab run {} ({})", run.getRunId(), e.getClass().getSimpleName());
            }
        }

        Map<String, Object> resp = new HashMap<>();
        resp.put("status", "processed");
        resp.put("eventType", GITLAB_PIPELINE_EVENT);
        resp.put("runId", run.getRunId());
        resp.put("runStatus", run.getStatus());
        return ResponseEntity.ok(resp);
    }

    private Optional<PipelineRunEntity> findScopedRun(Long projectId, String eventType, String repoUrl, String externalId) {
        if (projectId == null || externalId == null || externalId.isBlank()) {
            return Optional.empty();
        }
        return pipelineRunRepository.findFirstByProject_IdAndEventTypeAndRepoUrlAndExternalRunIdOrderByRunIdDesc(
                projectId, eventType, repoUrl, externalId);
    }

    private ProjectMatch resolveProject(RepoIdentity identity) {
        Set<String> lookupNames = new LinkedHashSet<>();
        if (identity.fullName() != null && !identity.fullName().isBlank()) {
            String normalizedPath = normalizeRepoPath(identity.fullName());
            int slash = normalizedPath.lastIndexOf('/');
            if (slash >= 0 && slash + 1 < normalizedPath.length()) {
                lookupNames.add(normalizedPath.substring(slash + 1));
            } else if (!normalizedPath.isEmpty()) {
                lookupNames.add(normalizedPath);
            }
        }
        if (identity.url() != null && !identity.url().isBlank()) {
            String normalizedPath = normalizeRepoPath(identity.url());
            int slash = normalizedPath.lastIndexOf('/');
            if (slash >= 0 && slash + 1 < normalizedPath.length()) {
                lookupNames.add(normalizedPath.substring(slash + 1));
            }
        }
        if (identity.shortName() != null && !identity.shortName().isBlank()) {
            lookupNames.add(identity.shortName().trim().toLowerCase(Locale.ROOT));
        }

        Map<Long, Project> uniqueCandidates = new LinkedHashMap<>();
        for (String name : lookupNames) {
            if (name == null || name.isBlank() || "unknown-repo".equals(name)) {
                continue;
            }
            List<Project> found = projectRepository.findByRepositoryName(name);
            if (found != null) {
                for (Project project : found) {
                    if (project != null && project.getId() != null) {
                        uniqueCandidates.putIfAbsent(project.getId(), project);
                    }
                }
            }
        }
        List<Project> candidates = List.copyOf(uniqueCandidates.values());
        if (candidates.isEmpty()) {
            return new ProjectMatch(null, "unmatched_repository");
        }

        if (identity.hasFullIdentity()) {
            String eventHostPath = normalizeHostAndPath(identity.url());
            String eventPath = firstNonBlank(normalizeRepoPath(identity.fullName()), normalizeRepoPath(identity.url()));
            String eventHost = extractHost(identity.url());

            if (eventHostPath != null) {
                List<Project> hostPathMatches = candidates.stream()
                        .filter(p -> eventHostPath.equals(normalizeHostAndPath(p.getRepositoryUrl())))
                        .toList();
                if (hostPathMatches.size() == 1) {
                    return new ProjectMatch(hostPathMatches.get(0), null);
                }
                if (hostPathMatches.size() > 1) {
                    return new ProjectMatch(null, "ambiguous_repository");
                }
            }

            if (eventPath != null && eventPath.contains("/")) {
                List<Project> fullPathMatches = candidates.stream()
                        .filter(p -> matchesProjectFullPath(p, eventPath, eventHost))
                        .toList();
                if (fullPathMatches.size() == 1) {
                    return new ProjectMatch(fullPathMatches.get(0), null);
                }
                if (fullPathMatches.size() > 1) {
                    return new ProjectMatch(null, "ambiguous_repository");
                }
            }
            // Never fall back to short repo name when the provider supplied full repo identity.
            return new ProjectMatch(null, "unmatched_repository");
        }

        if (candidates.size() == 1) {
            return new ProjectMatch(candidates.get(0), null);
        }
        return new ProjectMatch(null, "ambiguous_repository");
    }

    private static boolean matchesProjectFullPath(Project project, String eventPath, String eventHost) {
        String projectUrl = project.getRepositoryUrl();
        if (projectUrl != null && !projectUrl.isBlank()) {
            String projectHost = extractHost(projectUrl);
            String projectPath = normalizeRepoPath(projectUrl);
            if (eventPath.equals(projectPath)
                    && (eventHost == null || projectHost == null || eventHost.equals(projectHost))) {
                return true;
            }
        }
        String projectRepoName = project.getGithubRepoName();
        if (projectRepoName != null && !projectRepoName.isBlank()) {
            String projectPath = normalizeRepoPath(projectRepoName);
            if (eventPath.equals(projectPath)) {
                return true;
            }
        }
        return false;
    }

    private static ResponseEntity<Map<String, Object>> ignoredResponse(String eventType, String reason) {
        return ResponseEntity.ok(Map.of(
                "status", "ignored",
                "eventType", eventType,
                "reason", reason
        ));
    }

    static String mapGitHubWorkflowStatus(String ghStatus, String conclusion) {
        String status = ghStatus == null ? "" : ghStatus.trim().toLowerCase(Locale.ROOT);
        if ("completed".equals(status)) {
            String done = conclusion == null ? "" : conclusion.trim().toLowerCase(Locale.ROOT);
            return switch (done) {
                case "success" -> "SUCCESS";
                case "failure", "startup_failure" -> "FAILED";
                case "timed_out" -> "TIMED_OUT";
                case "cancelled", "canceled", "stale" -> "CANCELED";
                case "skipped" -> "SKIPPED";
                case "neutral" -> "NEUTRAL";
                case "action_required" -> "PENDING";
                default -> "UNKNOWN";
            };
        }
        return switch (status) {
            case "queued", "waiting", "requested", "pending" -> "PENDING";
            case "in_progress" -> "IN_PROGRESS";
            default -> "UNKNOWN";
        };
    }

    static String mapGitLabPipelineStatus(String rawStatus) {
        String status = rawStatus == null ? "" : rawStatus.trim().toLowerCase(Locale.ROOT);
        return switch (status) {
            case "success" -> "SUCCESS";
            case "failed" -> "FAILED";
            case "canceled", "cancelled" -> "CANCELED";
            case "skipped" -> "SKIPPED";
            case "manual" -> "NEUTRAL";
            case "created", "waiting_for_resource", "preparing", "pending", "scheduled" -> "PENDING";
            case "running" -> "IN_PROGRESS";
            default -> "UNKNOWN";
        };
    }

    static boolean isObservedFailure(String status) {
        return "FAILED".equals(status) || "TIMED_OUT".equals(status);
    }

    private static Integer exitCodeForStatus(String status) {
        if ("SUCCESS".equals(status)) return 0;
        if (isObservedFailure(status)) return 1;
        return null;
    }

    private static String normalizeHostAndPath(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String trimmed = raw.trim();
        String host = extractHost(trimmed);
        String path = normalizeRepoPath(trimmed);
        if (host == null || path == null || path.isEmpty()) {
            return null;
        }
        return host + "/" + path;
    }

    private static String extractHost(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String trimmed = raw.trim();
        if (trimmed.startsWith("git@") && trimmed.contains(":")) {
            return trimmed.substring(4, trimmed.indexOf(':')).toLowerCase(Locale.ROOT);
        }
        if (trimmed.contains("://")) {
            try {
                String host = URI.create(trimmed).getHost();
                return host != null ? host.toLowerCase(Locale.ROOT) : null;
            } catch (IllegalArgumentException ignored) {
                return null;
            }
        }
        return null;
    }

    private static String normalizeRepoPath(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String trimmed = raw.trim();
        String path;
        if (trimmed.startsWith("git@") && trimmed.contains(":")) {
            path = trimmed.substring(trimmed.indexOf(':') + 1);
        } else if (trimmed.contains("://")) {
            try {
                URI uri = URI.create(trimmed);
                path = uri.getPath() != null ? uri.getPath() : "";
            } catch (IllegalArgumentException ignored) {
                return null;
            }
        } else {
            path = trimmed;
        }
        return stripTrailingSlashAndGit(stripLeadingAndTrailingSlashes(path)).toLowerCase(Locale.ROOT);
    }

    private static String stripLeadingAndTrailingSlashes(String value) {
        int start = 0;
        int end = value.length();
        while (start < end && value.charAt(start) == '/') start++;
        while (end > start && value.charAt(end - 1) == '/') end--;
        return value.substring(start, end);
    }

    private static String stripTrailingSlashAndGit(String value) {
        String s = value;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        if (s.toLowerCase(Locale.ROOT).endsWith(".git")) {
            s = s.substring(0, s.length() - 4);
        }
        return s;
    }

    private static String textOrNull(com.fasterxml.jackson.databind.JsonNode node, String field) {
        if (node == null || node.isMissingNode() || node.isNull()) return null;
        com.fasterxml.jackson.databind.JsonNode value = node.path(field);
        if (value.isMissingNode() || value.isNull()) return null;
        String text = value.asText();
        return text == null || text.isBlank() ? null : text;
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return null;
    }
}

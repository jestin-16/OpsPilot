package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.CommitLogEntity;
import com.opspilot.entity.Integration;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.PipelineSource;
import com.opspilot.entity.Project;
import com.opspilot.entity.PullRequestLogEntity;
import com.opspilot.enums.ProviderType;
import com.opspilot.repository.CommitLogRepository;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.PipelineSourceRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.repository.PullRequestLogRepository;
import com.opspilot.security.credential.CredentialProvider;
import com.opspilot.security.credential.CredentialReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestTemplate;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@Service
public class GithubSyncService {

    private static final Logger logger = LoggerFactory.getLogger(GithubSyncService.class);

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private CommitLogRepository commitLogRepository;

    @Autowired
    private PipelineRunRepository pipelineRunRepository;

    @Autowired(required = false)
    private PullRequestLogRepository pullRequestLogRepository;

    @Autowired(required = false)
    private IntegrationRepository integrationRepository;

    @Autowired(required = false)
    private PipelineSourceRepository pipelineSourceRepository;

    @Autowired(required = false)
    private CredentialProvider credentialProvider;

    @Autowired(required = false)
    private PipelineAiAnalysisService pipelineAiAnalysisService;

    private final RestTemplate restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public int syncHistoricalCommits(Long projectId) {
        Optional<Project> projectOpt = projectRepository.findById(projectId);
        if (projectOpt.isEmpty()) {
            throw new IllegalArgumentException("Project not found with id: " + projectId);
        }

        Project project = projectOpt.get();
        String[] repoInfo = extractOwnerAndRepo(project);

        if (repoInfo == null) {
            logger.info("Project {} does not have a recognizable GitHub owner/repo format. Falling back to pipeline run logs.", projectId);
            return importCommitsFromPipelineRuns(project);
        }

        String owner = repoInfo[0];
        String repo = repoInfo[1];
        String apiUrl = String.format("https://api.github.com/repos/%s/%s/commits", owner, repo);

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set("User-Agent", "OpsPilot-Observability/1.0");
            headers.set("Accept", "application/vnd.github.v3+json");

            String token = resolveGithubToken(project);
            if (token != null && !token.isBlank()) {
                headers.set("Authorization", "Bearer " + token);
            }

            HttpEntity<Void> requestEntity = new HttpEntity<>(headers);
            ResponseEntity<String> response = restTemplate.exchange(apiUrl, HttpMethod.GET, requestEntity, String.class);

            if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                JsonNode root = objectMapper.readTree(response.getBody());
                int savedCount = 0;

                for (JsonNode node : root) {
                    String sha = node.path("sha").asText();
                    if (sha == null || sha.isBlank()) continue;

                    // Project-scoped commit uniqueness check
                    if (commitLogRepository.existsByCommitShaAndProject_Id(sha, project.getId())) {
                        continue;
                    }

                    JsonNode commitInfo = node.path("commit");
                    String message = commitInfo.path("message").asText("Update");
                    String authorName = commitInfo.path("author").path("name").asText("GitHub Committer");
                    if (authorName.isBlank()) {
                        authorName = node.path("author").path("login").asText("GitHub Committer");
                    }
                    String dateStr = commitInfo.path("author").path("date").asText();

                    LocalDateTime timestamp;
                    try {
                        timestamp = LocalDateTime.ofInstant(Instant.parse(dateStr), ZoneId.of("UTC"));
                    } catch (Exception parseEx) {
                        timestamp = LocalDateTime.now();
                    }

                    CommitLogEntity commitLog = new CommitLogEntity(project, sha, "main", authorName, message, timestamp);
                    commitLogRepository.save(commitLog);
                    savedCount++;
                }

                logger.info("Successfully synced {} commits from GitHub for project {}", savedCount, projectId);
                return savedCount;
            }
        } catch (HttpClientErrorException.NotFound e) {
            logger.warn("GitHub repo {}/{} not found (404). Falling back to pipeline runs.", owner, repo);
            return importCommitsFromPipelineRuns(project);
        } catch (HttpClientErrorException.Forbidden e) {
            logger.warn("GitHub API rate limit or forbidden (403) for {}/{}. Falling back to pipeline runs.", owner, repo);
            return importCommitsFromPipelineRuns(project);
        } catch (Exception e) {
            logger.warn("Failed to fetch commits from GitHub API for project {}: {}. Falling back to pipeline runs.", projectId, e.getMessage());
            return importCommitsFromPipelineRuns(project);
        }

        return importCommitsFromPipelineRuns(project);
    }

    public int syncAllProjects() {
        List<Project> projects = projectRepository.findAll();
        int total = 0;
        for (Project project : projects) {
            try {
                total += syncHistoricalCommits(project.getId());
            } catch (Exception e) {
                logger.warn("Failed to sync project {}: {}", project.getId(), e.getMessage());
            }
        }
        return total;
    }

    private int importCommitsFromPipelineRuns(Project project) {
        if (project == null || project.getId() == null) return 0;

        List<PipelineRunEntity> runs = pipelineRunRepository.findByProject_IdOrderByCreatedAtDesc(project.getId());
        int imported = 0;

        for (PipelineRunEntity run : runs) {
            String sha = run.getCommitSha();
            if (sha == null || sha.isBlank()) continue;

            if (!commitLogRepository.existsByCommitShaAndProject_Id(sha, project.getId())) {
                String branch = run.getBranch() != null ? run.getBranch() : "main";
                String author = run.getAuthor() != null ? run.getAuthor() : "CI/CD Pipeline";
                String message = run.getCommitMessage() != null ? run.getCommitMessage() : "Triggered run #" + run.getRunId();
                LocalDateTime time = run.getCreatedAt() != null ? run.getCreatedAt() : LocalDateTime.now();

                CommitLogEntity commitLog = new CommitLogEntity(project, sha, branch, author, message, time);
                commitLogRepository.save(commitLog);
                imported++;
            }
        }

        return imported;
    }

    private String[] extractOwnerAndRepo(Project project) {
        String repoName = project.getGithubRepoName();
        if (repoName != null && repoName.contains("/")) {
            String[] parts = repoName.trim().split("/");
            if (parts.length >= 2 && !parts[0].isBlank() && !parts[1].isBlank()) {
                return new String[]{parts[0].trim(), parts[1].trim().replaceAll("\\.git$", "").replaceAll("/$", "")};
            }
        }

        String repoUrl = project.getRepositoryUrl();
        if (repoUrl != null && !repoUrl.isBlank()) {
            Pattern pattern = Pattern.compile("github\\.com[:/]([^/]+)/([^/\\s]+)");
            Matcher matcher = pattern.matcher(repoUrl.trim());
            if (matcher.find()) {
                String owner = matcher.group(1).trim();
                String repo = matcher.group(2).trim().replaceAll("\\.git$", "").replaceAll("/$", "");
                return new String[]{owner, repo};
            }
        }
        return null;
    }

    private String resolveGithubToken(Project project) {
        String envToken = System.getenv("GITHUB_TOKEN");
        if (envToken != null && !envToken.isBlank()) {
            return envToken.trim();
        }

        if (project != null && project.getId() != null && integrationRepository != null && credentialProvider != null) {
            try {
                for (Integration integration : integrationRepository.findByProjectId(project.getId())) {
                    if (integration.getProvider() == ProviderType.GITHUB || integration.getProvider() == ProviderType.CICD) {
                        if (integration.getCredentialReference() != null && !integration.getCredentialReference().isBlank()) {
                            String tok = credentialProvider.getCredential(new CredentialReference(integration.getCredentialReference(), "ENV"));
                            if (tok != null && !tok.isBlank()) return tok.trim();
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        if (project != null && project.getId() != null && pipelineSourceRepository != null) {
            try {
                for (PipelineSource src : pipelineSourceRepository.findAllByOrderByCreatedAtDesc()) {
                    if (project.getId().equals(src.getProjectId()) && PipelineSource.GITHUB_ACTIONS.equals(src.getProvider())
                            && src.getAccessToken() != null && !src.getAccessToken().isBlank()) {
                        return src.getAccessToken().trim();
                    }
                }
            } catch (Exception ignored) {}
        }

        String creds = project != null ? project.getCredentialsJson() : null;
        if (creds != null && !creds.isBlank()) {
            try {
                JsonNode json = objectMapper.readTree(creds);
                if (json.has("github_token")) return json.get("github_token").asText();
                if (json.has("token")) return json.get("token").asText();
                if (json.has("githubToken")) return json.get("githubToken").asText();
            } catch (Exception ignored) {
                if (creds.startsWith("ghp_") || creds.startsWith("github_pat_")) {
                    return creds.trim();
                }
            }
        }

        return null;
    }

    private HttpEntity<Void> githubEntity(Project project) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("User-Agent", "OpsPilot-Observability/1.0");
        headers.set("Accept", "application/vnd.github+json");
        String token = resolveGithubToken(project);
        if (token != null && !token.isBlank()) {
            headers.set("Authorization", "Bearer " + token);
        }
        return new HttpEntity<>(headers);
    }

    private static LocalDateTime parseGithubTime(String iso) {
        if (iso == null || iso.isBlank() || "null".equals(iso)) return null;
        try {
            return LocalDateTime.ofInstant(Instant.parse(iso), ZoneId.of("UTC"));
        } catch (Exception e) {
            return null;
        }
    }

    public int syncPullRequests(Long projectId) {
        if (pullRequestLogRepository == null) return 0;
        Project project = projectRepository.findById(projectId)
                .orElseThrow(() -> new IllegalArgumentException("Project not found with id: " + projectId));
        String[] repoInfo = extractOwnerAndRepo(project);
        if (repoInfo == null) return 0;

        String apiUrl = String.format("https://api.github.com/repos/%s/%s/pulls?state=all&sort=updated&direction=desc&per_page=25",
                repoInfo[0], repoInfo[1]);
        try {
            ResponseEntity<String> response = restTemplate.exchange(apiUrl, HttpMethod.GET, githubEntity(project), String.class);
            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) return 0;

            JsonNode root = objectMapper.readTree(response.getBody());
            List<PipelineRunEntity> projectRuns = pipelineRunRepository.findByProject_IdOrderByCreatedAtDesc(projectId);
            int synced = 0;

            for (JsonNode prNode : root) {
                int prNum = prNode.path("number").asInt(0);
                if (prNum <= 0) continue;

                PullRequestLogEntity pr = pullRequestLogRepository
                        .findByProject_IdAndPrNumber(projectId, prNum)
                        .orElseGet(PullRequestLogEntity::new);
                pr.setProject(project);
                pr.setPrNumber(prNum);
                pr.setTitle(prNode.path("title").asText("Pull Request #" + prNum));

                LocalDateTime mergedAt = parseGithubTime(prNode.path("merged_at").asText(null));
                String rawState = prNode.path("state").asText("open").toUpperCase();
                pr.setState(mergedAt != null ? "MERGED" : rawState);
                pr.setAuthor(prNode.path("user").path("login").asText("github-user"));
                pr.setSourceBranch(prNode.path("head").path("ref").asText("feature"));
                pr.setTargetBranch(prNode.path("base").path("ref").asText("main"));
                String headSha = prNode.path("head").path("sha").asText(null);
                pr.setHeadSha(headSha);
                pr.setHtmlUrl(prNode.path("html_url").asText(null));
                String body = prNode.path("body").asText(null);
                if (body != null && body.length() > 600) body = body.substring(0, 600);
                pr.setBodySummary(body);
                pr.setMergedAt(mergedAt);
                LocalDateTime createdAt = parseGithubTime(prNode.path("created_at").asText(null));
                if (createdAt != null) pr.setCreatedAt(createdAt);
                LocalDateTime updatedAt = parseGithubTime(prNode.path("updated_at").asText(null));
                pr.setUpdatedAt(updatedAt != null ? updatedAt : LocalDateTime.now());

                if (prNode.has("additions")) pr.setAdditions(prNode.path("additions").asInt());
                if (prNode.has("deletions")) pr.setDeletions(prNode.path("deletions").asInt());
                if (prNode.has("changed_files")) pr.setChangedFiles(prNode.path("changed_files").asInt());

                String checksStatus = "UNKNOWN";
                if (headSha != null) {
                    checksStatus = projectRuns.stream()
                            .filter(r -> headSha.equalsIgnoreCase(r.getCommitSha()))
                            .map(PipelineRunEntity::getStatus)
                            .findFirst()
                            .orElse("UNKNOWN");
                }
                pr.setChecksStatus(checksStatus);

                pullRequestLogRepository.save(pr);
                synced++;
            }
            return synced;
        } catch (Exception e) {
            logger.warn("Failed to sync pull requests for project {}: {}", projectId, e.getMessage());
            return 0;
        }
    }

    public Map<String, Integer> syncWorkflowRuns(Long projectId) {
        Project project = projectRepository.findById(projectId)
                .orElseThrow(() -> new IllegalArgumentException("Project not found with id: " + projectId));
        String[] repoInfo = extractOwnerAndRepo(project);
        if (repoInfo == null) return Map.of("synced_runs", 0, "analyzed_failures", 0);

        String owner = repoInfo[0];
        String repo = repoInfo[1];
        String apiUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs?per_page=15", owner, repo);

        int syncedRuns = 0;
        int analyzedFailures = 0;
        HttpEntity<Void> entity = githubEntity(project);

        try {
            ResponseEntity<String> response = restTemplate.exchange(apiUrl, HttpMethod.GET, entity, String.class);
            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
                return Map.of("synced_runs", 0, "analyzed_failures", 0);
            }

            JsonNode runs = objectMapper.readTree(response.getBody()).path("workflow_runs");
            for (JsonNode runNode : runs) {
                String ghId = runNode.path("id").asText("");
                if (ghId.isBlank()) continue;

                PipelineRunEntity run = pipelineRunRepository.findByExternalRunId(ghId).orElse(null);
                if (run == null) {
                    run = new PipelineRunEntity();
                    run.setProject(project);
                    run.setExternalRunId(ghId);
                } else if (run.getProject() == null) {
                    run.setProject(project);
                }

                String ghStatus = runNode.path("status").asText("queued");
                String conclusion = runNode.path("conclusion").asText("");
                String mappedStatus = "IN_PROGRESS";
                if ("completed".equalsIgnoreCase(ghStatus)) {
                    mappedStatus = "success".equalsIgnoreCase(conclusion) ? "SUCCESS" : "FAILED";
                }

                run.setEventType("workflow_run");
                run.setWorkflowName(runNode.path("name").asText("GitHub Actions"));
                run.setBranch(runNode.path("head_branch").asText("main"));
                run.setCommitSha(runNode.path("head_sha").asText(""));
                String commitMsg = runNode.path("head_commit").path("message").asText("");
                if (commitMsg.isBlank()) commitMsg = runNode.path("display_title").asText("Workflow run #" + runNode.path("run_number").asText(""));
                run.setCommitMessage(commitMsg);
                String actor = runNode.path("actor").path("login").asText(
                        runNode.path("head_commit").path("author").path("name").asText("GitHub Actions"));
                run.setAuthor(actor);
                run.setStatus(mappedStatus);
                run.setExitCode("SUCCESS".equals(mappedStatus) ? 0 : ("FAILED".equals(mappedStatus) ? 1 : null));
                run.setHtmlUrl(runNode.path("html_url").asText(null));
                run.setRepoUrl("https://github.com/" + owner + "/" + repo);

                LocalDateTime createdAt = parseGithubTime(runNode.path("created_at").asText(null));
                LocalDateTime updatedAt = parseGithubTime(runNode.path("updated_at").asText(null));
                if (createdAt != null) {
                    run.setCreatedAt(createdAt);
                    if (updatedAt != null && !updatedAt.isBefore(createdAt)) {
                        run.setDurationMs(Duration.between(createdAt, updatedAt).toMillis());
                    }
                }

                // Fetch jobs/steps breakdown if missing or if run just completed
                if (run.getJobsSummaryJson() == null || run.getJobsSummaryJson().isBlank()) {
                    JobFetchResult jobInfo = fetchJobsAndFallbackLogs(owner, repo, ghId, entity);
                    if (jobInfo.jobsJson() != null) {
                        run.setJobsSummaryJson(jobInfo.jobsJson());
                    }
                    if ((run.getBuildLogs() == null || run.getBuildLogs().isBlank() || run.getBuildLogs().startsWith("Logs available at:"))
                            && "completed".equalsIgnoreCase(ghStatus)) {
                        String downloadedLogs = downloadRunLogsZip(owner, repo, ghId, entity);
                        if (downloadedLogs != null && !downloadedLogs.isBlank()) {
                            run.setBuildLogs(downloadedLogs);
                        } else if (jobInfo.stepSummaryLog() != null && !jobInfo.stepSummaryLog().isBlank()) {
                            run.setBuildLogs(jobInfo.stepSummaryLog());
                        }
                    }
                }

                run = pipelineRunRepository.save(run);
                syncedRuns++;

                if ("FAILED".equalsIgnoreCase(run.getStatus()) && pipelineAiAnalysisService != null
                        && (run.getAiRootCause() == null || run.getAiRootCause().isBlank())) {
                    try {
                        pipelineAiAnalysisService.analyzeAndNotify(run);
                        analyzedFailures++;
                    } catch (Exception ex) {
                        logger.warn("AI analysis failed for synced run {}: {}", run.getRunId(), ex.getMessage());
                    }
                }
            }
        } catch (Exception e) {
            logger.warn("Failed to sync GitHub Actions workflow runs for project {}: {}", projectId, e.getMessage());
        }
        return Map.of("synced_runs", syncedRuns, "analyzed_failures", analyzedFailures);
    }

    public Map<String, Object> syncAllGitHubActivity(Long projectId) {
        int commits = syncHistoricalCommits(projectId);
        int pulls = syncPullRequests(projectId);
        Map<String, Integer> runsRes = syncWorkflowRuns(projectId);
        // Re-sync PR checks once runs are saved so PR check badges match workflow runs
        if (runsRes.getOrDefault("synced_runs", 0) > 0 && pulls > 0) {
            syncPullRequests(projectId);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("synced_count", commits);
        out.put("synced_commits", commits);
        out.put("synced_pulls", pulls);
        out.put("synced_runs", runsRes.getOrDefault("synced_runs", 0));
        out.put("analyzed_failures", runsRes.getOrDefault("analyzed_failures", 0));
        return out;
    }

    public Map<String, Integer> syncStandaloneGithubSources() {
        if (pipelineSourceRepository == null) {
            return Map.of("synced_runs", 0, "analyzed_failures", 0);
        }
        int syncedRuns = 0;
        int analyzedFailures = 0;
        for (PipelineSource source : pipelineSourceRepository.findAllByOrderByCreatedAtDesc()) {
            if (!source.isEnabled() || !PipelineSource.GITHUB_ACTIONS.equals(source.getProvider())) {
                continue;
            }
            String repoFull = source.getRepoFullName();
            if (repoFull == null || !repoFull.contains("/")) continue;
            String[] parts = repoFull.trim().split("/", 2);
            Project linkedProject = source.getProjectId() != null
                    ? projectRepository.findById(source.getProjectId()).orElse(null)
                    : null;

            HttpHeaders headers = new HttpHeaders();
            headers.set("User-Agent", "OpsPilot-Observability/1.0");
            headers.set("Accept", "application/vnd.github+json");
            String token = source.getAccessToken() != null && !source.getAccessToken().isBlank()
                    ? source.getAccessToken().trim()
                    : System.getenv("GITHUB_TOKEN");
            if (token != null && !token.isBlank()) {
                headers.set("Authorization", "Bearer " + token);
            }
            HttpEntity<Void> entity = new HttpEntity<>(headers);

            try {
                String apiUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs?per_page=15", parts[0], parts[1]);
                ResponseEntity<String> response = restTemplate.exchange(apiUrl, HttpMethod.GET, entity, String.class);
                if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) continue;

                JsonNode runs = objectMapper.readTree(response.getBody()).path("workflow_runs");
                for (JsonNode runNode : runs) {
                    String ghId = runNode.path("id").asText("");
                    if (ghId.isBlank()) continue;

                    PipelineRunEntity run = pipelineRunRepository.findByExternalRunId(ghId).orElse(null);
                    if (run == null) {
                        run = new PipelineRunEntity();
                        run.setExternalRunId(ghId);
                    }
                    if (run.getSource() == null) run.setSource(source);
                    if (run.getProject() == null && linkedProject != null) run.setProject(linkedProject);

                    String ghStatus = runNode.path("status").asText("queued");
                    String conclusion = runNode.path("conclusion").asText("");
                    String mappedStatus = "IN_PROGRESS";
                    if ("completed".equalsIgnoreCase(ghStatus)) {
                        mappedStatus = "success".equalsIgnoreCase(conclusion) ? "SUCCESS" : "FAILED";
                    }

                    run.setEventType("workflow_run");
                    run.setWorkflowName(runNode.path("name").asText("GitHub Actions"));
                    run.setBranch(runNode.path("head_branch").asText("main"));
                    run.setCommitSha(runNode.path("head_sha").asText(""));
                    String commitMsg = runNode.path("head_commit").path("message").asText("");
                    if (commitMsg.isBlank()) commitMsg = runNode.path("display_title").asText("Workflow run #" + runNode.path("run_number").asText(""));
                    run.setCommitMessage(commitMsg);
                    run.setAuthor(runNode.path("actor").path("login").asText("GitHub Actions"));
                    run.setStatus(mappedStatus);
                    run.setExitCode("SUCCESS".equals(mappedStatus) ? 0 : ("FAILED".equals(mappedStatus) ? 1 : null));
                    run.setHtmlUrl(runNode.path("html_url").asText(null));
                    run.setRepoUrl("https://github.com/" + repoFull);

                    LocalDateTime createdAt = parseGithubTime(runNode.path("created_at").asText(null));
                    LocalDateTime updatedAt = parseGithubTime(runNode.path("updated_at").asText(null));
                    if (createdAt != null) {
                        run.setCreatedAt(createdAt);
                        if (updatedAt != null && !updatedAt.isBefore(createdAt)) {
                            run.setDurationMs(Duration.between(createdAt, updatedAt).toMillis());
                        }
                    }

                    if (run.getJobsSummaryJson() == null || run.getJobsSummaryJson().isBlank()) {
                        JobFetchResult jobInfo = fetchJobsAndFallbackLogs(parts[0], parts[1], ghId, entity);
                        if (jobInfo.jobsJson() != null) run.setJobsSummaryJson(jobInfo.jobsJson());
                        if ((run.getBuildLogs() == null || run.getBuildLogs().isBlank() || run.getBuildLogs().startsWith("Logs available at:"))
                                && "completed".equalsIgnoreCase(ghStatus)) {
                            String downloadedLogs = downloadRunLogsZip(parts[0], parts[1], ghId, entity);
                            if (downloadedLogs != null && !downloadedLogs.isBlank()) {
                                run.setBuildLogs(downloadedLogs);
                            } else if (jobInfo.stepSummaryLog() != null && !jobInfo.stepSummaryLog().isBlank()) {
                                run.setBuildLogs(jobInfo.stepSummaryLog());
                            }
                        }
                    }

                    run = pipelineRunRepository.save(run);
                    syncedRuns++;

                    if ("FAILED".equalsIgnoreCase(run.getStatus()) && pipelineAiAnalysisService != null
                            && (run.getAiRootCause() == null || run.getAiRootCause().isBlank())) {
                        try {
                            pipelineAiAnalysisService.analyzeAndNotify(run);
                            analyzedFailures++;
                        } catch (Exception ignored) {}
                    }
                }
            } catch (Exception e) {
                logger.warn("Failed to sync standalone GitHub Actions source {}: {}", source.getName(), e.getMessage());
            }
        }
        return Map.of("synced_runs", syncedRuns, "analyzed_failures", analyzedFailures);
    }

    private JobFetchResult fetchJobsAndFallbackLogs(String owner, String repo, String ghRunId, HttpEntity<Void> entity) {
        try {
            String jobsUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs/%s/jobs", owner, repo, ghRunId);
            ResponseEntity<String> resp = restTemplate.exchange(jobsUrl, HttpMethod.GET, entity, String.class);
            if (!resp.getStatusCode().is2xxSuccessful() || resp.getBody() == null) {
                return new JobFetchResult(null, null);
            }
            JsonNode root = objectMapper.readTree(resp.getBody());
            List<Map<String, Object>> jobs = new ArrayList<>();
            StringBuilder stepLog = new StringBuilder();

            for (JsonNode jobNode : root.path("jobs")) {
                Map<String, Object> job = new LinkedHashMap<>();
                String jobName = jobNode.path("name").asText("job");
                String jobConclusion = jobNode.path("conclusion").asText(null);
                job.put("id", jobNode.path("id").asLong());
                job.put("name", jobName);
                job.put("status", jobNode.path("status").asText());
                job.put("conclusion", jobConclusion);
                job.put("startedAt", jobNode.path("started_at").asText(null));
                job.put("completedAt", jobNode.path("completed_at").asText(null));

                stepLog.append("--- Log File: ").append(jobName).append(".txt ---\n");
                List<Map<String, Object>> steps = new ArrayList<>();
                for (JsonNode stepNode : jobNode.path("steps")) {
                    String stepName = stepNode.path("name").asText();
                    String stepConclusion = stepNode.path("conclusion").asText(null);
                    String stepStatus = stepNode.path("status").asText();
                    Map<String, Object> step = new LinkedHashMap<>();
                    step.put("number", stepNode.path("number").asInt());
                    step.put("name", stepName);
                    step.put("status", stepStatus);
                    step.put("conclusion", stepConclusion);
                    steps.add(step);

                    if ("failure".equalsIgnoreCase(stepConclusion) || "timed_out".equalsIgnoreCase(stepConclusion)) {
                        stepLog.append("##[error]Step failed: ").append(stepName)
                                .append(" (conclusion=").append(stepConclusion).append(")\n");
                    } else {
                        stepLog.append("Step ").append(stepNode.path("number").asInt())
                                .append(": ").append(stepName).append(" -> ")
                                .append(stepConclusion != null ? stepConclusion : stepStatus).append("\n");
                    }
                }
                job.put("steps", steps);
                jobs.add(job);
            }
            return new JobFetchResult(objectMapper.writeValueAsString(jobs), stepLog.toString());
        } catch (Exception e) {
            return new JobFetchResult(null, null);
        }
    }

    private String downloadRunLogsZip(String owner, String repo, String ghRunId, HttpEntity<Void> entity) {
        try {
            String logsUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs/%s/logs", owner, repo, ghRunId);
            ResponseEntity<byte[]> resp = restTemplate.exchange(logsUrl, HttpMethod.GET, entity, byte[].class);
            if (!resp.getStatusCode().is2xxSuccessful() || resp.getBody() == null) return null;

            StringBuilder logBuilder = new StringBuilder();
            try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(resp.getBody()))) {
                ZipEntry zipEntry = zis.getNextEntry();
                while (zipEntry != null) {
                    if (!zipEntry.isDirectory()) {
                        logBuilder.append("--- Log File: ").append(zipEntry.getName()).append(" ---\n");
                        BufferedReader reader = new BufferedReader(new InputStreamReader(zis));
                        String line;
                        while ((line = reader.readLine()) != null) {
                            logBuilder.append(line).append("\n");
                        }
                    }
                    zipEntry = zis.getNextEntry();
                }
            }
            return logBuilder.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private record JobFetchResult(String jobsJson, String stepSummaryLog) {}
}

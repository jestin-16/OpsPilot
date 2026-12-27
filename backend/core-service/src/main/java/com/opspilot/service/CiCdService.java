package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.PipelineSource;
import com.opspilot.entity.Project;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.repository.ProjectRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@Service
public class CiCdService {

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private PipelineRunRepository pipelineRunRepository;

    @Autowired
    private IncidentService incidentService;

    @Autowired(required = false)
    private PipelineAiAnalysisService pipelineAiAnalysisService;

    private final RestTemplate restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate();
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final ExecutorService executorService = Executors.newFixedThreadPool(4, r -> {
        Thread t = new Thread(r, "cicd-log-fetch");
        t.setDaemon(true);
        return t;
    });

    @jakarta.annotation.PreDestroy
    public void shutdownExecutor() {
        executorService.shutdownNow();
    }

    public PipelineRunEntity trackExternalPipelineRun(String repoUrl, String eventType, String branch, String commitSha, String commitMessage, String author, String status, String logs, Long durationMs, String externalRunId) {
        return trackExternalPipelineRun(repoUrl, eventType, branch, commitSha, commitMessage, author, status, logs, durationMs, externalRunId, null, null);
    }

    public PipelineRunEntity trackExternalPipelineRun(String repoUrl, String eventType, String branch, String commitSha, String commitMessage, String author, String status, String logs, Long durationMs, String externalRunId, String workflowName, String htmlUrl) {
        List<Project> projects = projectRepository.findByRepositoryUrl(repoUrl);
        if (projects == null || projects.isEmpty()) {
            throw new IllegalArgumentException("No project found for repository URL: " + repoUrl);
        }
        Project project = projects.get(0);

        PipelineRunEntity run = null;
        if (externalRunId != null && !externalRunId.isBlank()) {
            run = pipelineRunRepository.findByExternalRunId(externalRunId).orElse(null);
        }

        boolean alreadyFailed = run != null && "FAILED".equalsIgnoreCase(run.getStatus());

        if (run == null) {
            run = new PipelineRunEntity(
                    project, eventType, branch != null ? branch : "main",
                    commitSha != null ? commitSha : "sha-" + System.currentTimeMillis(),
                    commitMessage != null ? commitMessage : "Pipeline update",
                    author != null ? author : "System", status != null ? status : "UNKNOWN"
            );
            run.setRepoUrl(repoUrl);
            run.setExternalRunId(externalRunId);
        } else {
            if (status != null) run.setStatus(status);
        }

        if (workflowName != null && !workflowName.isBlank()) {
            run.setWorkflowName(workflowName);
        }
        if (htmlUrl != null && !htmlUrl.isBlank()) {
            run.setHtmlUrl(htmlUrl);
        }
        if (logs != null && !logs.isBlank()) {
            run.setBuildLogs(logs);
        }
        if (durationMs != null) {
            run.setDurationMs(durationMs);
        }
        if ("FAILED".equalsIgnoreCase(status) && run.getExitCode() == null) {
            run.setExitCode(1);
        } else if ("SUCCESS".equalsIgnoreCase(status) && run.getExitCode() == null) {
            run.setExitCode(0);
        }

        run = pipelineRunRepository.save(run);

        if (("FAILED".equalsIgnoreCase(status) || "failure".equalsIgnoreCase(status)) && !alreadyFailed) {
            try {
                incidentService.createIncident(
                    project.getId(),
                    "External Pipeline Failed: #" + run.getRunId(),
                    "Automated incident created due to external CI/CD failure.\nRepository: " + repoUrl + "\nBranch: " + branch,
                    "HIGH",
                    "CI/CD Pipeline",
                    null,
                    run.getRunId(),
                    null
                );
            } catch (Exception e) {
                System.err.println("Failed to auto-create incident: " + e.getMessage());
            }
            if (pipelineAiAnalysisService != null && logs != null && !logs.startsWith("Logs available at:")) {
                try {
                    run = pipelineAiAnalysisService.analyzeAndNotify(run);
                } catch (Exception ignored) {}
            }
        }

        return run;
    }

    /**
     * Records a run reported by a standalone source (no Project required). The project comes from the
     * source's optional link. A failed run opens an incident the first time it transitions to FAILED.
     */
    public PipelineRunEntity trackSourceRun(PipelineSource source, String eventType, String branch, String commitSha, String commitMessage, String author, String status, String logs, Long durationMs, String externalRunId, String repoUrl) {
        Project project = source.getProjectId() != null ? projectRepository.findById(source.getProjectId()).orElse(null) : null;

        PipelineRunEntity run = null;
        if (externalRunId != null && !externalRunId.isBlank()) {
            run = pipelineRunRepository.findFirstBySource_IdAndExternalRunId(source.getId(), externalRunId).orElse(null);
        }
        boolean alreadyFailed = run != null && "FAILED".equalsIgnoreCase(run.getStatus());

        if (run == null) {
            run = new PipelineRunEntity(
                    project, eventType, branch != null ? branch : "main",
                    commitSha != null ? commitSha : "sha-" + System.currentTimeMillis(),
                    commitMessage != null ? commitMessage : "Pipeline update",
                    author != null ? author : "System", status != null ? status : "UNKNOWN"
            );
            run.setSource(source);
            run.setRepoUrl(repoUrl);
            run.setExternalRunId(externalRunId);
        } else if (status != null) {
            run.setStatus(status);
        }
        if (logs != null && !logs.isBlank()) run.setBuildLogs(logs);
        if (durationMs != null) run.setDurationMs(durationMs);
        if ("FAILED".equalsIgnoreCase(status) && run.getExitCode() == null) {
            run.setExitCode(1);
        } else if ("SUCCESS".equalsIgnoreCase(status) && run.getExitCode() == null) {
            run.setExitCode(0);
        }
        run = pipelineRunRepository.save(run);

        if ("FAILED".equalsIgnoreCase(status) && !alreadyFailed) {
            try {
                incidentService.createSourceIncident(
                        source, project,
                        "External Pipeline Failed: #" + run.getRunId(),
                        "Automated incident created due to external CI/CD failure.\nSource: " + source.getName() + "\nRepository: " + repoUrl + "\nBranch: " + branch,
                        "HIGH", "CI/CD Pipeline", run.getRunId());
            } catch (Exception e) {
                System.err.println("Failed to auto-create incident: " + e.getMessage());
            }
            if (pipelineAiAnalysisService != null && logs != null && !logs.startsWith("Logs available at:")) {
                try {
                    run = pipelineAiAnalysisService.analyzeAndNotify(run);
                } catch (Exception ignored) {}
            }
        }
        return run;
    }

    public PipelineRunEntity analyzeRun(Long runId) {
        PipelineRunEntity run = pipelineRunRepository.findById(runId)
                .orElseThrow(() -> new IllegalArgumentException("Pipeline run not found with id: " + runId));
        if (pipelineAiAnalysisService != null) {
            return pipelineAiAnalysisService.analyzeAndNotify(run, true);
        }
        return run;
    }

    public void updateRunMetadata(Long runId, String workflowName, String htmlUrl) {
        if (runId == null || (workflowName == null && htmlUrl == null)) return;
        pipelineRunRepository.findById(runId).ifPresent(run -> {
            if (workflowName != null && !workflowName.isBlank()) run.setWorkflowName(workflowName);
            if (htmlUrl != null && !htmlUrl.isBlank()) run.setHtmlUrl(htmlUrl);
            pipelineRunRepository.save(run);
        });
    }

    public void fetchAndSaveGitHubLogsAsync(Long runId, String owner, String repo, Long workflowRunId) {
        fetchAndSaveGitHubLogsAsync(runId, owner, repo, workflowRunId, null);
    }

    public void fetchAndSaveGitHubLogsAsync(Long runId, String owner, String repo, Long workflowRunId, String sourceToken) {
        executorService.submit(() -> {
            String token = sourceToken != null && !sourceToken.isBlank() ? sourceToken : System.getenv("GITHUB_TOKEN");
            HttpHeaders headers = new HttpHeaders();
            headers.set("User-Agent", "OpsPilot");
            headers.set("Accept", "application/vnd.github+json");
            if (token != null && !token.isBlank()) {
                headers.set("Authorization", "Bearer " + token);
            }
            HttpEntity<String> entity = new HttpEntity<>(headers);

            String jobsSummaryJson = fetchGitHubJobsSummary(owner, repo, workflowRunId, entity);
            String combinedLogs = null;

            try {
                String logsUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs/%d/logs", owner, repo, workflowRunId);
                ResponseEntity<byte[]> response = restTemplate.exchange(logsUrl, HttpMethod.GET, entity, byte[].class);

                if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                    StringBuilder logBuilder = new StringBuilder();
                    try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(response.getBody()))) {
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
                    combinedLogs = logBuilder.toString();
                } else {
                    System.err.println("Failed to fetch logs. HTTP Status: " + response.getStatusCode());
                }
            } catch (Exception e) {
                System.err.println("Error fetching GitHub Actions logs for run " + runId + ": " + e.getMessage());
            }

            final String finalLogs = combinedLogs;
            pipelineRunRepository.findById(runId).ifPresent(run -> {
                boolean updated = false;
                if (jobsSummaryJson != null && !jobsSummaryJson.isBlank()) {
                    run.setJobsSummaryJson(jobsSummaryJson);
                    updated = true;
                }
                if (finalLogs != null && !finalLogs.isBlank()) {
                    run.setBuildLogs(finalLogs);
                    updated = true;
                }
                if (updated) {
                    run = pipelineRunRepository.save(run);
                    System.out.println("Successfully fetched and saved logs/jobs for run " + runId);
                }
                if (pipelineAiAnalysisService != null && ("FAILED".equalsIgnoreCase(run.getStatus()) || "failure".equalsIgnoreCase(run.getStatus()))) {
                    try {
                        pipelineAiAnalysisService.analyzeAndNotify(run, true);
                    } catch (Exception ex) {
                        System.err.println("Failed AI error mapping for run " + runId + ": " + ex.getMessage());
                    }
                }
            });
        });
    }

    private String fetchGitHubJobsSummary(String owner, String repo, Long workflowRunId, HttpEntity<String> entity) {
        try {
            String jobsUrl = String.format("https://api.github.com/repos/%s/%s/actions/runs/%d/jobs", owner, repo, workflowRunId);
            ResponseEntity<String> resp = restTemplate.exchange(jobsUrl, HttpMethod.GET, entity, String.class);
            if (!resp.getStatusCode().is2xxSuccessful() || resp.getBody() == null) return null;

            JsonNode root = objectMapper.readTree(resp.getBody());
            List<Map<String, Object>> jobs = new ArrayList<>();
            for (JsonNode jobNode : root.path("jobs")) {
                Map<String, Object> job = new LinkedHashMap<>();
                job.put("id", jobNode.path("id").asLong());
                job.put("name", jobNode.path("name").asText());
                job.put("status", jobNode.path("status").asText());
                job.put("conclusion", jobNode.path("conclusion").asText(null));
                job.put("startedAt", jobNode.path("started_at").asText(null));
                job.put("completedAt", jobNode.path("completed_at").asText(null));

                List<Map<String, Object>> steps = new ArrayList<>();
                for (JsonNode stepNode : jobNode.path("steps")) {
                    Map<String, Object> step = new LinkedHashMap<>();
                    step.put("number", stepNode.path("number").asInt());
                    step.put("name", stepNode.path("name").asText());
                    step.put("status", stepNode.path("status").asText());
                    step.put("conclusion", stepNode.path("conclusion").asText(null));
                    steps.add(step);
                }
                job.put("steps", steps);
                jobs.add(job);
            }
            return objectMapper.writeValueAsString(jobs);
        } catch (Exception ignored) {
            return null;
        }
    }

    public void fetchAndSaveJenkinsLogsAsync(Long runId, String buildUrl) {
        fetchAndSaveJenkinsLogsAsync(runId, buildUrl, null, null);
    }

    public void fetchAndSaveJenkinsLogsAsync(Long runId, String buildUrl, String sourceUser, String sourceApiToken) {
        executorService.submit(() -> {
            String consoleLogs = null;
            try {
                boolean hasSourceCreds = sourceUser != null && !sourceUser.isBlank() && sourceApiToken != null && !sourceApiToken.isBlank();
                String user = hasSourceCreds ? sourceUser : System.getenv("JENKINS_USER");
                String apiToken = hasSourceCreds ? sourceApiToken : System.getenv("JENKINS_API_TOKEN");
                String consoleUrl = (buildUrl.endsWith("/") ? buildUrl : buildUrl + "/") + "consoleText";

                HttpHeaders headers = new HttpHeaders();
                headers.set("User-Agent", "OpsPilot");
                if (user != null && !user.isBlank() && apiToken != null && !apiToken.isBlank()) {
                    headers.setBasicAuth(user, apiToken);
                }

                HttpEntity<String> entity = new HttpEntity<>(headers);
                ResponseEntity<String> response = restTemplate.exchange(consoleUrl, HttpMethod.GET, entity, String.class);

                if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                    consoleLogs = response.getBody();
                } else {
                    System.err.println("Failed to fetch Jenkins logs. HTTP Status: " + response.getStatusCode());
                }
            } catch (Exception e) {
                System.err.println("Error fetching Jenkins logs for run " + runId + ": " + e.getMessage());
            }

            final String finalLogs = consoleLogs;
            pipelineRunRepository.findById(runId).ifPresent(run -> {
                if (finalLogs != null && !finalLogs.isBlank()) {
                    run.setBuildLogs(finalLogs);
                    run = pipelineRunRepository.save(run);
                    System.out.println("Successfully fetched and saved Jenkins logs for run " + runId);
                }
                if (pipelineAiAnalysisService != null && ("FAILED".equalsIgnoreCase(run.getStatus()) || "failure".equalsIgnoreCase(run.getStatus()))) {
                    try {
                        pipelineAiAnalysisService.analyzeAndNotify(run, true);
                    } catch (Exception ex) {
                        System.err.println("Failed AI error mapping for Jenkins run " + runId + ": " + ex.getMessage());
                    }
                }
            });
        });
    }
}

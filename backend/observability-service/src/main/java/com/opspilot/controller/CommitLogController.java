package com.opspilot.controller;

import com.opspilot.entity.CommitLogEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.PullRequestLogEntity;
import com.opspilot.entity.User;
import com.opspilot.repository.CommitLogRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.repository.PullRequestLogRepository;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.GithubSyncService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping({"/api/v1/commits", "/api/commits"})
public class CommitLogController {

    @Autowired
    private CommitLogRepository commitLogRepository;

    @Autowired(required = false)
    private PullRequestLogRepository pullRequestLogRepository;

    @Autowired(required = false)
    private ProjectRepository projectRepository;

    @Autowired
    private GithubSyncService githubSyncService;

    @Autowired
    private ProjectScope projectScope;

    @GetMapping
    public ResponseEntity<List<CommitLogEntity>> getAllCommits(@AuthenticationPrincipal User currentUser) {
        List<CommitLogEntity> commits = projectScope.visibleProjectIds(currentUser)
                .map(ids -> ids.isEmpty() ? List.<CommitLogEntity>of() : commitLogRepository.findTop50ByProject_IdInOrderByTimestampDesc(ids))
                .orElseGet(commitLogRepository::findTop50ByOrderByTimestampDesc);
        return ResponseEntity.ok(commits);
    }

    @GetMapping("/project/{projectId}")
    public ResponseEntity<List<CommitLogEntity>> getProjectCommits(@PathVariable Long projectId, @AuthenticationPrincipal User currentUser) {
        if (projectId == null || projectId <= 0) {
            return getAllCommits(currentUser);
        }
        projectScope.require(projectId, currentUser);
        List<CommitLogEntity> commits = commitLogRepository.findByProject_IdOrderByTimestampDesc(projectId);
        return ResponseEntity.ok(commits);
    }

    @PostMapping("/sync")
    public ResponseEntity<?> syncAllProjects(@AuthenticationPrincipal User currentUser) {
        try {
            // DevOps and Admin sync every project; anyone else syncs only the projects they own.
            java.util.Optional<List<Long>> visible = projectScope.visibleProjectIds(currentUser);
            int count = visible.isEmpty()
                    ? githubSyncService.syncAllProjects()
                    : visible.get().stream().mapToInt(githubSyncService::syncHistoricalCommits).sum();
            return ResponseEntity.ok(Map.of("synced_count", count));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("synced_count", 0, "warning", e.getMessage()));
        }
    }

    @PostMapping("/project/{projectId}/sync")
    public ResponseEntity<?> syncHistoricalCommits(@PathVariable Long projectId, @AuthenticationPrincipal User currentUser) {
        if (projectId == null || projectId <= 0) {
            return syncAllProjects(currentUser);
        }
        projectScope.require(projectId, currentUser);
        try {
            int count = githubSyncService.syncHistoricalCommits(projectId);
            return ResponseEntity.ok(Map.of("synced_count", count));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("synced_count", 0, "warning", e.getMessage()));
        }
    }

    @GetMapping("/pulls")
    public ResponseEntity<List<PullRequestLogEntity>> getAllPullRequests(@AuthenticationPrincipal User currentUser) {
        if (pullRequestLogRepository == null) return ResponseEntity.ok(List.of());
        List<PullRequestLogEntity> pulls = projectScope.visibleProjectIds(currentUser)
                .map(ids -> ids.isEmpty() ? List.<PullRequestLogEntity>of() : pullRequestLogRepository.findTop50ByProject_IdInOrderByUpdatedAtDesc(ids))
                .orElseGet(pullRequestLogRepository::findTop50ByOrderByUpdatedAtDesc);
        return ResponseEntity.ok(pulls);
    }

    @GetMapping("/project/{projectId}/pulls")
    public ResponseEntity<List<PullRequestLogEntity>> getProjectPullRequests(@PathVariable Long projectId, @AuthenticationPrincipal User currentUser) {
        if (projectId == null || projectId <= 0) {
            return getAllPullRequests(currentUser);
        }
        projectScope.require(projectId, currentUser);
        if (pullRequestLogRepository == null) return ResponseEntity.ok(List.of());
        return ResponseEntity.ok(pullRequestLogRepository.findByProject_IdOrderByUpdatedAtDesc(projectId));
    }

    @PostMapping("/sync-all")
    public ResponseEntity<?> syncAllActivity(@AuthenticationPrincipal User currentUser) {
        try {
            java.util.Optional<List<Long>> visible = projectScope.visibleProjectIds(currentUser);
            List<Long> targetIds = visible.orElseGet(() ->
                    projectRepository != null ? projectRepository.findAll().stream().map(Project::getId).toList() : List.of());

            int commits = 0;
            int pulls = 0;
            int runs = 0;
            int analyzedFailures = 0;
            for (Long pid : targetIds) {
                Map<String, Object> res = githubSyncService.syncAllGitHubActivity(pid);
                commits += ((Number) res.getOrDefault("synced_commits", 0)).intValue();
                pulls += ((Number) res.getOrDefault("synced_pulls", 0)).intValue();
                runs += ((Number) res.getOrDefault("synced_runs", 0)).intValue();
                analyzedFailures += ((Number) res.getOrDefault("analyzed_failures", 0)).intValue();
            }
            if (visible.isEmpty()) {
                Map<String, Integer> srcRes = githubSyncService.syncStandaloneGithubSources();
                runs += srcRes.getOrDefault("synced_runs", 0);
                analyzedFailures += srcRes.getOrDefault("analyzed_failures", 0);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("synced_count", commits);
            out.put("synced_commits", commits);
            out.put("synced_pulls", pulls);
            out.put("synced_runs", runs);
            out.put("analyzed_failures", analyzedFailures);
            return ResponseEntity.ok(out);
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("synced_count", 0, "synced_commits", 0, "synced_pulls", 0, "synced_runs", 0, "analyzed_failures", 0, "warning", e.getMessage()));
        }
    }

    @PostMapping("/project/{projectId}/sync-all")
    public ResponseEntity<?> syncProjectActivity(@PathVariable Long projectId, @AuthenticationPrincipal User currentUser) {
        if (projectId == null || projectId <= 0) {
            return syncAllActivity(currentUser);
        }
        projectScope.require(projectId, currentUser);
        try {
            return ResponseEntity.ok(githubSyncService.syncAllGitHubActivity(projectId));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("synced_count", 0, "synced_commits", 0, "synced_pulls", 0, "synced_runs", 0, "analyzed_failures", 0, "warning", e.getMessage()));
        }
    }
}

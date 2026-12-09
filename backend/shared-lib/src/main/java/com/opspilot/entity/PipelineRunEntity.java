package com.opspilot.entity;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import jakarta.persistence.*;
import java.time.LocalDateTime;

@Entity
@Table(name = "pipeline_runs")
@JsonIgnoreProperties({"hibernateLazyInitializer", "handler"})
public class PipelineRunEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "run_id")
    private Long runId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "project_id")
    @JsonIgnoreProperties({"hibernateLazyInitializer", "handler", "owner"})
    private Project project;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "source_id")
    @JsonIgnoreProperties({"hibernateLazyInitializer", "handler"})
    private PipelineSource source;

    @Column(name = "event_type", nullable = false)
    private String eventType; // e.g. push, pull_request, workflow_run

    @Column(nullable = false)
    private String branch;

    @Column(name = "commit_sha", nullable = false)
    private String commitSha;

    @Column(name = "commit_message", length = 1024)
    private String commitMessage;

    @Column(nullable = false)
    private String author;

    @Column(nullable = false)
    private String status; // e.g. SUCCESS, IN_PROGRESS, FAILED

    @Column(name = "exit_code")
    private Integer exitCode;

    @Column(name = "build_logs", columnDefinition = "TEXT")
    private String buildLogs;

    @Column(name = "duration_ms")
    private Long durationMs;

    @Column(name = "repo_url", length = 512)
    private String repoUrl;

    @Column(name = "external_run_id", length = 255)
    private String externalRunId;

    @Column(name = "workflow_name", length = 255)
    private String workflowName;

    @Column(name = "html_url", length = 512)
    private String htmlUrl;

    @Column(name = "jobs_summary_json", columnDefinition = "TEXT")
    private String jobsSummaryJson;

    @Column(name = "ai_error_category", length = 255)
    private String aiErrorCategory;

    @Column(name = "ai_root_cause", columnDefinition = "TEXT")
    private String aiRootCause;

    @Column(name = "ai_remediation", columnDefinition = "TEXT")
    private String aiRemediation;

    @Column(name = "ai_analyzed_at")
    private LocalDateTime aiAnalyzedAt;

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    public PipelineRunEntity() {
        this.createdAt = LocalDateTime.now();
    }

    public PipelineRunEntity(Project project, String eventType, String branch, String commitSha, String commitMessage, String author, String status) {
        this.project = project;
        this.eventType = eventType;
        this.branch = branch;
        this.commitSha = commitSha;
        this.commitMessage = commitMessage;
        this.author = author;
        this.status = status;
        this.createdAt = LocalDateTime.now();
    }

    public Long getRunId() {
        return runId;
    }

    public void setRunId(Long runId) {
        this.runId = runId;
    }

    public Project getProject() {
        return project;
    }

    public void setProject(Project project) {
        this.project = project;
    }

    public PipelineSource getSource() {
        return source;
    }

    public void setSource(PipelineSource source) {
        this.source = source;
    }

    public String getEventType() {
        return eventType;
    }

    public void setEventType(String eventType) {
        this.eventType = eventType;
    }

    public String getBranch() {
        return branch;
    }

    public void setBranch(String branch) {
        this.branch = branch;
    }

    public String getCommitSha() {
        return commitSha;
    }

    public void setCommitSha(String commitSha) {
        this.commitSha = commitSha;
    }

    public String getCommitMessage() {
        return commitMessage;
    }

    public void setCommitMessage(String commitMessage) {
        this.commitMessage = commitMessage;
    }

    public String getAuthor() {
        return author;
    }

    public void setAuthor(String author) {
        this.author = author;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public Integer getExitCode() {
        return exitCode;
    }

    public void setExitCode(Integer exitCode) {
        this.exitCode = exitCode;
    }

    public String getBuildLogs() {
        return buildLogs;
    }

    public void setBuildLogs(String buildLogs) {
        this.buildLogs = buildLogs;
    }

    public Long getDurationMs() {
        return durationMs;
    }

    public void setDurationMs(Long durationMs) {
        this.durationMs = durationMs;
    }

    public String getRepoUrl() {
        return repoUrl;
    }

    public void setRepoUrl(String repoUrl) {
        this.repoUrl = repoUrl;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public String getExternalRunId() {
        return externalRunId;
    }

    public void setExternalRunId(String externalRunId) {
        this.externalRunId = externalRunId;
    }

    public String getWorkflowName() {
        return workflowName;
    }

    public void setWorkflowName(String workflowName) {
        this.workflowName = workflowName;
    }

    public String getHtmlUrl() {
        return htmlUrl;
    }

    public void setHtmlUrl(String htmlUrl) {
        this.htmlUrl = htmlUrl;
    }

    public String getJobsSummaryJson() {
        return jobsSummaryJson;
    }

    public void setJobsSummaryJson(String jobsSummaryJson) {
        this.jobsSummaryJson = jobsSummaryJson;
    }

    public String getAiErrorCategory() {
        return aiErrorCategory;
    }

    public void setAiErrorCategory(String aiErrorCategory) {
        this.aiErrorCategory = aiErrorCategory;
    }

    public String getAiRootCause() {
        return aiRootCause;
    }

    public void setAiRootCause(String aiRootCause) {
        this.aiRootCause = aiRootCause;
    }

    public String getAiRemediation() {
        return aiRemediation;
    }

    public void setAiRemediation(String aiRemediation) {
        this.aiRemediation = aiRemediation;
    }

    public LocalDateTime getAiAnalyzedAt() {
        return aiAnalyzedAt;
    }

    public void setAiAnalyzedAt(LocalDateTime aiAnalyzedAt) {
        this.aiAnalyzedAt = aiAnalyzedAt;
    }
}

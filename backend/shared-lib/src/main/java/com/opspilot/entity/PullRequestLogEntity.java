package com.opspilot.entity;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.persistence.*;

import java.time.LocalDateTime;

@Entity
@Table(name = "pull_request_logs")
@JsonIgnoreProperties({"hibernateLazyInitializer", "handler"})
public class PullRequestLogEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "project_id")
    @JsonIgnore
    private Project project;

    @Column(name = "pr_number", nullable = false)
    private Integer prNumber;

    @Column(nullable = false, length = 512)
    private String title;

    @Column(nullable = false, length = 50)
    private String state; // OPEN, MERGED, CLOSED

    @Column(nullable = false)
    private String author;

    @Column(name = "source_branch", nullable = false)
    private String sourceBranch;

    @Column(name = "target_branch", nullable = false)
    private String targetBranch;

    @Column(name = "head_sha")
    private String headSha;

    @Column(name = "html_url", length = 512)
    private String htmlUrl;

    @Column(name = "body_summary", columnDefinition = "TEXT")
    private String bodySummary;

    @Column(name = "checks_status", length = 50)
    private String checksStatus; // SUCCESS, FAILED, PENDING, UNKNOWN

    private Integer additions;

    private Integer deletions;

    @Column(name = "changed_files")
    private Integer changedFiles;

    @Column(name = "merged_at")
    private LocalDateTime mergedAt;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    public PullRequestLogEntity() {
        LocalDateTime now = LocalDateTime.now();
        this.createdAt = now;
        this.updatedAt = now;
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    @JsonIgnore
    public Project getProject() { return project; }
    public void setProject(Project project) { this.project = project; }

    @JsonProperty("projectId")
    public Long getProjectId() { return project != null ? project.getId() : null; }

    @JsonProperty("projectName")
    public String getProjectName() { return project != null ? project.getProjectName() : null; }

    public Integer getPrNumber() { return prNumber; }
    public void setPrNumber(Integer prNumber) { this.prNumber = prNumber; }

    public String getTitle() { return title; }
    public void setTitle(String title) {
        this.title = title != null && title.length() > 500 ? title.substring(0, 500) : title;
    }

    public String getState() { return state; }
    public void setState(String state) { this.state = state; }

    public String getAuthor() { return author; }
    public void setAuthor(String author) { this.author = author; }

    public String getSourceBranch() { return sourceBranch; }
    public void setSourceBranch(String sourceBranch) { this.sourceBranch = sourceBranch; }

    public String getTargetBranch() { return targetBranch; }
    public void setTargetBranch(String targetBranch) { this.targetBranch = targetBranch; }

    public String getHeadSha() { return headSha; }
    public void setHeadSha(String headSha) { this.headSha = headSha; }

    public String getHtmlUrl() { return htmlUrl; }
    public void setHtmlUrl(String htmlUrl) { this.htmlUrl = htmlUrl; }

    public String getBodySummary() { return bodySummary; }
    public void setBodySummary(String bodySummary) { this.bodySummary = bodySummary; }

    public String getChecksStatus() { return checksStatus; }
    public void setChecksStatus(String checksStatus) { this.checksStatus = checksStatus; }

    public Integer getAdditions() { return additions; }
    public void setAdditions(Integer additions) { this.additions = additions; }

    public Integer getDeletions() { return deletions; }
    public void setDeletions(Integer deletions) { this.deletions = deletions; }

    public Integer getChangedFiles() { return changedFiles; }
    public void setChangedFiles(Integer changedFiles) { this.changedFiles = changedFiles; }

    public LocalDateTime getMergedAt() { return mergedAt; }
    public void setMergedAt(LocalDateTime mergedAt) { this.mergedAt = mergedAt; }

    public LocalDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(LocalDateTime updatedAt) { this.updatedAt = updatedAt; }

    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
}

package com.opspilot.entity;

import jakarta.persistence.*;
import java.time.LocalDateTime;

@Entity
@Table(name = "incidents")
public class Incident {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 255)
    private String title;

    @Column(columnDefinition = "TEXT")
    private String description;

    @Column(nullable = false, length = 50)
    private String severity; // LOW, MEDIUM, HIGH, CRITICAL

    @Column(nullable = false, length = 50)
    private String status; // OPEN, INVESTIGATING, MITIGATED, RESOLVED

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "project_id")
    private Project project;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "source_id")
    private PipelineSource source;

    @Column(name = "affected_service")
    private String affectedService;

    @Column(name = "affected_resources")
    private String affectedResources;

    @Column(name = "environment", length = 50)
    private String environment;

    @Column(name = "blast_radius", nullable = false, length = 32)
    private String blastRadius = "SERVICE";

    @Column(name = "blast_radius_score", nullable = false)
    private Integer blastRadiusScore = 1;

    @Column(name = "correlation_key", length = 255)
    private String correlationKey;

    @Column(name = "alert_count", nullable = false)
    private Integer alertCount = 1;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "started_at")
    private LocalDateTime startedAt;

    @Column(name = "resolved_at")
    private LocalDateTime resolvedAt;

    @Column(columnDefinition = "TEXT")
    private String timeline = "[]";

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "created_by_id")
    private User createdBy;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "deployment_id")
    private Deployment relatedDeployment;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "pipeline_run_id")
    private PipelineRunEntity relatedPipelineRun;

    @PrePersist
    protected void onCreate() {
        this.createdAt = LocalDateTime.now();
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    
    public String getSeverity() { return severity; }
    public void setSeverity(String severity) { this.severity = severity; }
    
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    
    public Project getProject() { return project; }
    public void setProject(Project project) { this.project = project; }
    
    public PipelineSource getSource() { return source; }
    public void setSource(PipelineSource source) { this.source = source; }

    public String getAffectedService() { return affectedService; }
    public void setAffectedService(String affectedService) { this.affectedService = affectedService; }
    
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
    
    public LocalDateTime getStartedAt() { return startedAt; }
    public void setStartedAt(LocalDateTime startedAt) { this.startedAt = startedAt; }

    public LocalDateTime getResolvedAt() { return resolvedAt; }
    public void setResolvedAt(LocalDateTime resolvedAt) { this.resolvedAt = resolvedAt; }

    public Integer getAlertCount() { return alertCount; }
    public void setAlertCount(Integer alertCount) { this.alertCount = alertCount; }

    public String getAffectedResources() { return affectedResources; }
    public void setAffectedResources(String affectedResources) { this.affectedResources = affectedResources; }

    public String getEnvironment() { return environment; }
    public void setEnvironment(String environment) { this.environment = environment; }

    public String getBlastRadius() { return blastRadius; }
    public void setBlastRadius(String blastRadius) { this.blastRadius = blastRadius; }

    public Integer getBlastRadiusScore() { return blastRadiusScore; }
    public void setBlastRadiusScore(Integer blastRadiusScore) { this.blastRadiusScore = blastRadiusScore; }

    public String getCorrelationKey() { return correlationKey; }
    public void setCorrelationKey(String correlationKey) { this.correlationKey = correlationKey; }

    public String getTimeline() { return timeline; }
    public void setTimeline(String timeline) { this.timeline = timeline; }
    
    public User getCreatedBy() { return createdBy; }
    public void setCreatedBy(User createdBy) { this.createdBy = createdBy; }
    
    public Deployment getRelatedDeployment() { return relatedDeployment; }
    public void setRelatedDeployment(Deployment relatedDeployment) { this.relatedDeployment = relatedDeployment; }
    
    public PipelineRunEntity getRelatedPipelineRun() { return relatedPipelineRun; }
    public void setRelatedPipelineRun(PipelineRunEntity relatedPipelineRun) { this.relatedPipelineRun = relatedPipelineRun; }
}

package com.opspilot.dto;

import java.time.LocalDateTime;

/**
 * Lightweight viewer-scoped notification projection for feed, summary, and incident-group APIs.
 * Omits related User and Deployment entities to avoid lazy loads and bloated JSON payloads.
 */
public class NotificationItemDto {

    private Long notificationId;
    private Long projectId;
    private Long incidentId;
    private Long pipelineRunId;
    private String title;
    private String message;
    private String sourceType;
    private String type;
    private String tool;
    private String aiExplanation;
    private String aiRemediation;
    private boolean read;
    private LocalDateTime createdAt;
    private long groupCount;
    private boolean groupHasUnread;
    private LocalDateTime groupLatestCreatedAt;

    public NotificationItemDto() {
    }

    public NotificationItemDto(
            Long notificationId,
            Long projectId,
            Long incidentId,
            Long pipelineRunId,
            String title,
            String message,
            String sourceType,
            String type,
            String tool,
            String aiExplanation,
            String aiRemediation,
            boolean read,
            LocalDateTime createdAt,
            long groupCount,
            boolean groupHasUnread,
            LocalDateTime groupLatestCreatedAt) {
        this.notificationId = notificationId;
        this.projectId = projectId;
        this.incidentId = incidentId;
        this.pipelineRunId = pipelineRunId;
        this.title = title;
        this.message = message;
        this.sourceType = sourceType;
        this.type = type;
        this.tool = tool;
        this.aiExplanation = aiExplanation;
        this.aiRemediation = aiRemediation;
        this.read = read;
        this.createdAt = createdAt;
        this.groupCount = groupCount;
        this.groupHasUnread = groupHasUnread;
        this.groupLatestCreatedAt = groupLatestCreatedAt;
    }

    public Long getNotificationId() { return notificationId; }
    public Long getProjectId() { return projectId; }
    public Long getIncidentId() { return incidentId; }
    public Long getPipelineRunId() { return pipelineRunId; }
    public String getTitle() { return title; }
    public String getMessage() { return message; }
    public String getSourceType() { return sourceType; }
    public String getType() { return type; }
    public String getTool() { return tool; }
    public String getAiExplanation() { return aiExplanation; }
    public String getAiRemediation() { return aiRemediation; }
    public boolean isRead() { return read; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public long getGroupCount() { return groupCount; }
    public boolean isGroupHasUnread() { return groupHasUnread; }
    public LocalDateTime getGroupLatestCreatedAt() { return groupLatestCreatedAt; }
}

package com.opspilot.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.opspilot.entity.Deployment;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;

import java.time.LocalDateTime;

/**
 * Viewer-scoped API view of a notification. Keeping the viewer's read flag on a separate DTO
 * prevents accidental persistence of viewer-specific read state onto a shared NotificationEntity.
 */
public class NotificationResponse {

    private Long notificationId;

    @JsonIgnoreProperties({"hibernateLazyInitializer", "handler", "passwordHash", "roles"})
    private User user;

    @JsonIgnoreProperties({"hibernateLazyInitializer", "handler", "project", "deployedBy"})
    private Deployment deployment;

    private String message;
    private String title;
    private String aiExplanation;
    private String aiRemediation;
    private Long incidentId;
    private Long pipelineRunId;
    private Long projectId;
    private String sourceType;
    private String type;
    private boolean read;
    private LocalDateTime createdAt;

    public static NotificationResponse from(NotificationEntity entity, boolean read) {
        NotificationResponse response = new NotificationResponse();
        response.notificationId = entity.getNotificationId();
        response.user = entity.getUser();
        response.deployment = entity.getDeployment();
        response.message = entity.getMessage();
        response.title = entity.getTitle();
        response.aiExplanation = entity.getAiExplanation();
        response.aiRemediation = entity.getAiRemediation();
        response.incidentId = entity.getIncidentId();
        response.pipelineRunId = entity.getPipelineRunId();
        response.projectId = entity.getProjectId();
        response.sourceType = entity.getSourceType();
        response.type = entity.getType();
        response.read = read;
        response.createdAt = entity.getCreatedAt();
        return response;
    }

    public Long getNotificationId() {
        return notificationId;
    }

    public User getUser() {
        return user;
    }

    public Deployment getDeployment() {
        return deployment;
    }

    public String getMessage() {
        return message;
    }

    public String getTitle() {
        return title;
    }

    public String getAiExplanation() {
        return aiExplanation;
    }

    public String getAiRemediation() {
        return aiRemediation;
    }

    public Long getIncidentId() {
        return incidentId;
    }

    public Long getPipelineRunId() {
        return pipelineRunId;
    }

    public Long getProjectId() {
        return projectId;
    }

    public String getSourceType() {
        return sourceType;
    }

    public String getType() {
        return type;
    }

    public boolean isRead() {
        return read;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }
}

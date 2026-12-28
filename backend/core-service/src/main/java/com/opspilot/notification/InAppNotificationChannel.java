package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.service.ErrorNotificationAiService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.Locale;

@Component
public class InAppNotificationChannel implements NotificationChannel {

    private final NotificationRepository notificationRepository;

    @Autowired(required = false)
    private ErrorNotificationAiService errorNotificationAiService;

    public InAppNotificationChannel(NotificationRepository notificationRepository) {
        this.notificationRepository = notificationRepository;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.IN_APP;
    }

    @Override
    public boolean deliver(String message, NotificationPolicy policy, Object context) throws Exception {
        if (!(context instanceof Alert) && !(context instanceof Incident)) {
            throw new IllegalArgumentException("IN_APP delivery requires Alert or Incident context");
        }
        String maskedMessage = CredentialMasker.mask(message);
        String safeMessage = (maskedMessage == null || maskedMessage.isBlank())
                ? "Alert triggered"
                : ErrorNotificationAiService.truncateColumn(maskedMessage, ErrorNotificationAiService.MAX_MESSAGE_LENGTH);
        NotificationEntity notification = new NotificationEntity();
        notification.setMessage(safeMessage);
        notification.setType("SYSTEM_ALERT");
        notification.setRead(false);

        String projectName = null;
        String resourceName = null;
        if (context instanceof Alert alert) {
            if (alert.getIncidentId() != null && notificationRepository.existsByIncidentIdAndTypeAndCreatedAtAfter(
                    alert.getIncidentId(), "SYSTEM_ALERT", java.time.LocalDateTime.now().minusMinutes(Math.max(1, policy.getCooldown())))) {
                return true;
            }
            String sourceType = sourceTypeForEvent(alert.getEventType());
            if (sourceType != null) {
                notification.setSourceType(sourceType);
            }
            notification.setProjectId(alert.getProjectId());
            notification.setIncidentId(alert.getIncidentId());
            resourceName = CredentialMasker.mask(alert.getResource());
            notification.setTitle(ErrorNotificationAiService.truncateColumn(
                    alert.getEventType() != null
                            ? alert.getEventType().replace('_', ' ') + (resourceName != null ? " · " + resourceName : "")
                            : null,
                    ErrorNotificationAiService.MAX_TITLE_LENGTH));
        } else if (context instanceof Incident incident) {
            // IncidentService may already have saved the enriched owner notification.
            if (incident.getId() != null && incident.getProject() != null &&
                    notificationRepository.existsByIncidentIdAndTypeAndUser(
                            incident.getId(), "INCIDENT_OPENED", incident.getProject().getOwner())) {
                return true;
            }
            notification.setType("INCIDENT_OPENED");
            notification.setIncidentId(incident.getId());
            notification.setTitle(ErrorNotificationAiService.truncateColumn(
                    incident.getTitle(), ErrorNotificationAiService.MAX_TITLE_LENGTH));
            resourceName = CredentialMasker.mask(incident.getAffectedService());
            if (incident.getProject() != null) {
                notification.setProjectId(incident.getProject().getId());
                projectName = incident.getProject().getProjectName();
                notification.setUser(incident.getProject().getOwner());
            }
        }

        if (errorNotificationAiService != null) {
            errorNotificationAiService.enrichAndSaveNotification(notification, projectName, resourceName, safeMessage);
        } else {
            notificationRepository.save(notification);
        }
        return true;
    }

    static String sourceTypeForEvent(String eventType) {
        if (eventType == null || eventType.isBlank()) {
            return null;
        }
        return switch (eventType.trim().toUpperCase(Locale.ROOT)) {
            case "POD_CRASHED", "OOMKILLED", "CRASHLOOPBACKOFF" -> "KUBERNETES";
            case "CONTAINER_EXITED" -> "DOCKER";
            case "BLACKBOX_DOWN", "HEALTH_CHECK_FAILURE" -> "BLACKBOX";
            case "PIPELINE_FAILED" -> "GITHUB_ACTIONS";
            case "DEPLOYMENT_FAILED" -> "DEPLOYMENT";
            case "HIGH_CPU", "HIGH_MEMORY", "METRIC_ANOMALY" -> "PROMETHEUS";
            case "REPEATED_ERROR_LOGS" -> "SYSTEM_LOGS";
            default -> null;
        };
    }
}

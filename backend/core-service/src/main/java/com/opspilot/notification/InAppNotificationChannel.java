package com.opspilot.notification;

import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.service.ErrorNotificationAiService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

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
        NotificationEntity notification = new NotificationEntity();
        notification.setMessage(message);
        notification.setType("SYSTEM_ALERT");
        notification.setRead(false);

        String projectName = null;
        String resourceName = null;
        if (context instanceof Alert alert) {
            if (alert.getIncidentId() != null && notificationRepository.existsByIncidentIdAndTypeAndCreatedAtAfter(
                    alert.getIncidentId(), "SYSTEM_ALERT", java.time.LocalDateTime.now().minusMinutes(Math.max(1, policy.getCooldown())))) {
                return true;
            }
            if ("HIGH_MEMORY".equals(alert.getEventType()) || "HIGH_CPU".equals(alert.getEventType())) {
                notification.setSourceType("PROMETHEUS");
            }
            notification.setProjectId(alert.getProjectId());
            notification.setIncidentId(alert.getIncidentId());
            resourceName = alert.getResource();
            notification.setTitle(alert.getEventType() != null
                    ? alert.getEventType().replace('_', ' ') + (alert.getResource() != null ? " · " + alert.getResource() : "")
                    : null);
        } else if (context instanceof Incident incident) {
            // IncidentService may already have saved the enriched owner notification.
            if (incident.getId() != null && incident.getProject() != null &&
                    notificationRepository.existsByIncidentIdAndTypeAndUser(
                            incident.getId(), "INCIDENT_OPENED", incident.getProject().getOwner())) {
                return true;
            }
            notification.setType("INCIDENT_OPENED");
            notification.setIncidentId(incident.getId());
            notification.setTitle(incident.getTitle());
            resourceName = incident.getAffectedService();
            if (incident.getProject() != null) {
                notification.setProjectId(incident.getProject().getId());
                projectName = incident.getProject().getProjectName();
                notification.setUser(incident.getProject().getOwner());
            }
        }

        if (errorNotificationAiService != null) {
            errorNotificationAiService.enrichAndSaveNotification(notification, projectName, resourceName, message);
        } else {
            notificationRepository.save(notification);
        }
        return true;
    }
}

package com.opspilot.service;

import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.entity.Deployment;
import com.opspilot.security.ProjectScope;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import com.opspilot.repository.NotificationRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class NotificationService {

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired
    private ProjectScope projectScope;

    @Autowired(required = false)
    private ErrorNotificationAiService errorNotificationAiService;

    public List<NotificationEntity> getUserNotifications(User user) {
        if (user == null) {
            return List.of(); // never fall back to everyone's notifications
        }
        var visible = projectScope.visibleProjectIds(user).map(java.util.HashSet::new);
        return notificationRepository.findByUserIdOrUserIsNullOrderByCreatedAtDesc(user.getId()).stream()
                .filter(n -> n.getProjectId() == null || visible.isEmpty() || visible.get().contains(n.getProjectId()))
                .toList();
    }

    private void requireAccess(NotificationEntity notification, User user) {
        if (user == null || (notification.getUser() != null && !notification.getUser().getId().equals(user.getId()))) {
            throw new ForbiddenException("This notification belongs to another user");
        }
        if (notification.getProjectId() != null) projectScope.require(notification.getProjectId(), user);
    }

    public NotificationEntity markAsRead(Long notificationId, User user) {
        NotificationEntity notification = notificationRepository.findById(notificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found with id: " + notificationId));
        // A user can mark their own notifications, or platform-wide broadcast alerts where user is null
        requireAccess(notification, user);
        notification.setRead(true);
        return notificationRepository.save(notification);
    }

    public NotificationEntity analyzeNotification(Long notificationId, User user) {
        NotificationEntity notification = notificationRepository.findById(notificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found with id: " + notificationId));
        requireAccess(notification, user);
        if (errorNotificationAiService != null) {
            return errorNotificationAiService.analyzeExisting(notification);
        }
        return notificationRepository.save(notification);
    }

    public void markAllAsRead(User user) {
        List<NotificationEntity> notifications = getUserNotifications(user);
        for (NotificationEntity notif : notifications) {
            if (!notif.isRead()) {
                notif.setRead(true);
                notificationRepository.save(notif);
            }
        }
    }

    public NotificationEntity createNotification(User user, Deployment deployment, String message, String type) {
        NotificationEntity notification = new NotificationEntity(user, deployment, message, type);
        return notificationRepository.save(notification);
    }
}

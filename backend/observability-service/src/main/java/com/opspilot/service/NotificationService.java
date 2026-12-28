package com.opspilot.service;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.Deployment;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.NotificationQueryRepository;
import com.opspilot.repository.NotificationReadReceiptRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.security.ProjectScope;
import com.opspilot.util.NotificationCursor;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.*;

@Service
public class NotificationService {

    public static final int DEFAULT_PAGE_SIZE = 25;
    public static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_SEARCH_LENGTH = 200;
    private static final int RECEIPT_BATCH_SIZE = 1000;

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired
    private NotificationReadReceiptRepository notificationReadReceiptRepository;

    @Autowired
    private NotificationQueryRepository notificationQueryRepository;

    @Autowired
    private ProjectScope projectScope;

    @Autowired(required = false)
    private ErrorNotificationAiService errorNotificationAiService;

    @PersistenceContext
    private EntityManager entityManager;

    public List<NotificationResponse> getUserNotifications(User user) {
        return getUserNotifications(user, null);
    }

    public List<NotificationResponse> getUserNotifications(User user, Long projectId) {
        if (projectId != null) {
            requireAuthorizedProject(projectId, user);
        } else if (user == null || user.getId() == null) {
            return List.of(); // never fall back to everyone's notifications
        }
        List<NotificationEntity> notifications = visibleNotifications(user, projectId);
        List<Long> broadcastIds = notifications.stream()
                .filter(n -> n.getUser() == null && n.getNotificationId() != null)
                .map(NotificationEntity::getNotificationId)
                .distinct()
                .toList();

        Set<Long> readBroadcastIds = broadcastIds.isEmpty()
                ? Set.of()
                : readBroadcastIdsForUser(user.getId(), broadcastIds);

        return notifications.stream()
                .map(n -> NotificationResponse.from(n, isReadForUser(n, readBroadcastIds)))
                .toList();
    }

    private void requireAuthorizedProject(Long projectId, User user) {
        if (projectId <= 0) {
            throw new IllegalArgumentException("Invalid projectId: " + projectId);
        }
        projectScope.require(projectId, user);
        if (user == null || user.getId() == null) {
            throw new ForbiddenException("Authentication is required");
        }
    }

    public NotificationFeedResponse getNotificationFeed(
            User user,
            Long projectId,
            String cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search,
            boolean groupByIncident) {
        int validatedLimit = validateLimit(limit);
        String normalizedTool = normalizeTool(tool);
        String normalizedSearch = normalizeSearch(search);
        NotificationCursor.Parsed parsedCursor = NotificationCursor.decode(cursor, groupByIncident);
        if (projectId != null) {
            requireAuthorizedProject(projectId, user);
        } else if (user == null || user.getId() == null) {
            return new NotificationFeedResponse(List.of(), null, false);
        }
        return notificationQueryRepository.findFeed(
                user.getId(),
                projectId,
                ProjectScope.isPrivileged(user),
                parsedCursor,
                validatedLimit,
                unreadOnly,
                normalizedTool,
                normalizedSearch,
                groupByIncident);
    }

    public NotificationFeedResponse getIncidentGroupNotifications(
            User user,
            Long projectId,
            Long incidentId,
            String cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search) {
        if (incidentId == null || incidentId <= 0) {
            throw new IllegalArgumentException("Invalid incidentId: " + incidentId);
        }
        if (projectId == null || projectId <= 0) {
            throw new IllegalArgumentException("Invalid projectId: " + projectId);
        }
        requireAuthorizedProject(projectId, user);
        int validatedLimit = validateLimit(limit);
        String normalizedTool = normalizeTool(tool);
        String normalizedSearch = normalizeSearch(search);
        NotificationCursor.Parsed parsedCursor = NotificationCursor.decode(cursor, false);
        return notificationQueryRepository.findGroupFeed(
                user.getId(),
                projectId,
                incidentId,
                parsedCursor,
                validatedLimit,
                unreadOnly,
                normalizedTool,
                normalizedSearch);
    }

    public NotificationSummaryResponse getNotificationSummary(User user, Long projectId) {
        if (projectId != null) {
            requireAuthorizedProject(projectId, user);
        } else if (user == null || user.getId() == null) {
            Map<String, Long> zeroCounts = new LinkedHashMap<>();
            for (String tab : NotificationQueryRepository.TOOL_TABS) {
                zeroCounts.put(tab, 0L);
            }
            return new NotificationSummaryResponse(0L, 0L, 0L, null, zeroCounts);
        }
        return notificationQueryRepository.getSummary(
                user.getId(),
                projectId,
                ProjectScope.isPrivileged(user));
    }

    private static int validateLimit(int limit) {
        if (limit < 1 || limit > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("limit must be between 1 and " + MAX_PAGE_SIZE);
        }
        return limit;
    }

    private static String normalizeTool(String tool) {
        if (tool == null || tool.isBlank()) {
            return null;
        }
        String normalized = tool.trim().toLowerCase(Locale.ROOT);
        if ("all".equals(normalized)) {
            return null;
        }
        if (!NotificationQueryRepository.VALID_TOOLS.contains(normalized)) {
            throw new IllegalArgumentException("Invalid tool filter: " + tool);
        }
        return normalized;
    }

    private static String normalizeSearch(String search) {
        if (search == null || search.isBlank()) {
            return null;
        }
        String trimmed = search.trim();
        if (trimmed.length() > MAX_SEARCH_LENGTH) {
            throw new IllegalArgumentException("Search query exceeds maximum length of " + MAX_SEARCH_LENGTH);
        }
        return trimmed;
    }

    private List<NotificationEntity> visibleNotifications(User user, Long projectId) {
        if (projectId != null) {
            return notificationRepository.findVisibleForProject(user.getId(), projectId);
        }
        if (ProjectScope.isPrivileged(user)) {
            return notificationRepository.findVisibleForPrivilegedUser(user.getId());
        }
        return notificationRepository.findVisibleForOwner(user.getId());
    }

    private Set<Long> readBroadcastIdsForUser(Long userId, List<Long> broadcastIds) {
        Set<Long> readIds = new HashSet<>();
        for (List<Long> batch : partition(broadcastIds, RECEIPT_BATCH_SIZE)) {
            Set<Long> found = notificationReadReceiptRepository.findReadNotificationIds(userId, batch);
            if (found != null) {
                readIds.addAll(found);
            }
        }
        return readIds;
    }

    private static boolean isReadForUser(NotificationEntity notification, Set<Long> readBroadcastIds) {
        if (notification.getUser() != null) {
            return notification.isRead();
        }
        return notification.getNotificationId() != null
                && readBroadcastIds.contains(notification.getNotificationId());
    }

    private static List<List<Long>> partition(List<Long> ids, int batchSize) {
        if (ids.isEmpty()) {
            return List.of();
        }
        List<List<Long>> batches = new ArrayList<>();
        for (int i = 0; i < ids.size(); i += batchSize) {
            batches.add(ids.subList(i, Math.min(i + batchSize, ids.size())));
        }
        return batches;
    }

    private void requireAccess(NotificationEntity notification, User user) {
        if (user == null || user.getId() == null
                || (notification.getUser() != null && !user.getId().equals(notification.getUser().getId()))) {
            throw new ForbiddenException("This notification belongs to another user");
        }
        if (notification.getProjectId() != null) {
            projectScope.require(notification.getProjectId(), user);
        }
    }

    @Transactional
    public NotificationResponse markAsRead(Long notificationId, User user) {
        NotificationEntity notification = notificationRepository.findById(notificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found with id: " + notificationId));
        // A user can mark their own notifications, or broadcasts visible within their project scope.
        // Broadcast read state is stored per user in notification_read_receipts without mutating the shared row.
        requireAccess(notification, user);
        if (notification.getUser() == null) {
            int inserted = notificationReadReceiptRepository.insertIgnore(
                    notificationId, user.getId(), LocalDateTime.now());
            boolean read = inserted > 0
                    || notificationReadReceiptRepository.existsByNotificationIdAndUserId(notificationId, user.getId());
            return NotificationResponse.from(notification, read);
        }
        if (notification.isRead()) {
            return NotificationResponse.from(notification, true);
        }
        int updated = notificationRepository.markPrivateAsReadByIds(user.getId(), List.of(notificationId));
        NotificationEntity refreshed = notificationRepository.findById(notificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found with id: " + notificationId));
        return NotificationResponse.from(refreshed, updated > 0 || refreshed.isRead());
    }

    public NotificationResponse analyzeNotification(Long notificationId, User user) {
        NotificationEntity notification = notificationRepository.findById(notificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found with id: " + notificationId));
        requireAccess(notification, user);
        NotificationEntity saved = notification;
        if (errorNotificationAiService != null) {
            NotificationEntity analyzed = errorNotificationAiService.populateAnalysis(notification);
            // Update only AI columns so a concurrent markAsRead on a private notice is never overwritten.
            notificationRepository.updateAiAnalysis(
                    notificationId,
                    analyzed.getSourceType(),
                    analyzed.getTitle(),
                    analyzed.getAiExplanation(),
                    analyzed.getAiRemediation());
            saved = notificationRepository.findById(notificationId).orElse(analyzed);
        }
        boolean read = saved.getUser() == null
                ? notificationReadReceiptRepository.existsByNotificationIdAndUserId(notificationId, user.getId())
                : notificationRepository.findIsReadById(notificationId).orElse(saved.isRead());
        return NotificationResponse.from(saved, read);
    }

    @Transactional
    public void markAllAsRead(User user) {
        markAllAsRead(user, null);
    }

    @Transactional
    public void markAllAsRead(User user, Long projectId) {
        if (projectId != null) {
            requireAuthorizedProject(projectId, user);
        } else if (user == null || user.getId() == null) {
            return;
        }
        if (entityManager != null) {
            entityManager.flush();
        }
        notificationQueryRepository.markAllAsRead(
                user.getId(),
                projectId,
                ProjectScope.isPrivileged(user),
                LocalDateTime.now());
        if (entityManager != null) {
            entityManager.clear();
        }
    }

    public NotificationEntity createNotification(User user, Deployment deployment, String message, String type) {
        NotificationEntity notification = new NotificationEntity(user, deployment, message, type);
        return notificationRepository.save(notification);
    }
}

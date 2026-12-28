package com.opspilot.controller;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.User;
import com.opspilot.repository.UserRepository;
import com.opspilot.service.NotificationService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping({"/api/v1/notifications", "/api/notifications"})
public class NotificationController {

    @Autowired
    private NotificationService notificationService;

    @Autowired
    private UserRepository userRepository;

    private User resolveUser(Authentication authentication) {
        if (authentication == null) {
            return null;
        }
        if (authentication.getPrincipal() instanceof User user) {
            return user;
        }
        String name = authentication.getName();
        if (name != null) {
            return userRepository.findByEmail(name).orElse(null);
        }
        return null;
    }

    private static Long parsePositiveLong(String raw, String paramName) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || !trimmed.matches("[1-9]\\d*")) {
            throw new IllegalArgumentException("Invalid " + paramName + ": " + raw);
        }
        try {
            return Long.parseLong(trimmed);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid " + paramName + ": " + raw);
        }
    }

    private static int parseLimit(String raw) {
        if (raw == null) {
            return NotificationService.DEFAULT_PAGE_SIZE;
        }
        Long parsed = parsePositiveLong(raw, "limit");
        if (parsed == null || parsed > NotificationService.MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("limit must be between 1 and " + NotificationService.MAX_PAGE_SIZE);
        }
        return parsed.intValue();
    }

    private static String rejectBlankCursor(String cursor) {
        if (cursor != null && cursor.isBlank()) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        return cursor;
    }

    @GetMapping
    public ResponseEntity<List<NotificationResponse>> getNotifications(
            @RequestParam(required = false) String projectId,
            Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.getUserNotifications(
                currentUser, parsePositiveLong(projectId, "projectId")));
    }

    @GetMapping("/feed")
    public ResponseEntity<NotificationFeedResponse> getNotificationFeed(
            @RequestParam(required = false) String projectId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String limit,
            @RequestParam(required = false, defaultValue = "false") boolean unreadOnly,
            @RequestParam(required = false) String tool,
            @RequestParam(required = false) String search,
            @RequestParam(required = false, defaultValue = "false") boolean groupByIncident,
            Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.getNotificationFeed(
                currentUser,
                parsePositiveLong(projectId, "projectId"),
                rejectBlankCursor(cursor),
                parseLimit(limit),
                unreadOnly,
                tool,
                search,
                groupByIncident));
    }

    @GetMapping("/summary")
    public ResponseEntity<NotificationSummaryResponse> getNotificationSummary(
            @RequestParam(required = false) String projectId,
            Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.getNotificationSummary(
                currentUser, parsePositiveLong(projectId, "projectId")));
    }

    @GetMapping("/groups/{projectId}/{incidentId}")
    public ResponseEntity<NotificationFeedResponse> getIncidentGroupNotifications(
            @PathVariable String projectId,
            @PathVariable String incidentId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String limit,
            @RequestParam(required = false, defaultValue = "false") boolean unreadOnly,
            @RequestParam(required = false) String tool,
            @RequestParam(required = false) String search,
            Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.getIncidentGroupNotifications(
                currentUser,
                parsePositiveLong(projectId, "projectId"),
                parsePositiveLong(incidentId, "incidentId"),
                rejectBlankCursor(cursor),
                parseLimit(limit),
                unreadOnly,
                tool,
                search));
    }

    @PutMapping("/{id}/read")
    public ResponseEntity<NotificationResponse> markAsRead(@PathVariable Long id, Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.markAsRead(id, currentUser));
    }

    @PostMapping("/{id}/analyze")
    public ResponseEntity<NotificationResponse> analyzeNotification(@PathVariable Long id, Authentication authentication) {
        User currentUser = resolveUser(authentication);
        return ResponseEntity.ok(notificationService.analyzeNotification(id, currentUser));
    }

    @PutMapping("/read-all")
    public ResponseEntity<Void> markAllAsRead(
            @RequestParam(required = false) String projectId,
            Authentication authentication) {
        User currentUser = resolveUser(authentication);
        notificationService.markAllAsRead(currentUser, parsePositiveLong(projectId, "projectId"));
        return ResponseEntity.ok().build();
    }
}

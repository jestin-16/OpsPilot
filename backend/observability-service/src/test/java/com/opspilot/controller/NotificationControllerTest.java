package com.opspilot.controller;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationItemDto;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.GlobalExceptionHandler;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.UserRepository;
import com.opspilot.service.NotificationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class NotificationControllerTest {

    private NotificationService notificationService;
    private UserRepository userRepository;
    private MockMvc mockMvc;
    private User owner;
    private UsernamePasswordAuthenticationToken auth;

    @BeforeEach
    void setUp() {
        notificationService = mock(NotificationService.class);
        userRepository = mock(UserRepository.class);
        NotificationController controller = new NotificationController();
        ReflectionTestUtils.setField(controller, "notificationService", notificationService);
        ReflectionTestUtils.setField(controller, "userRepository", userRepository);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        owner = new User();
        owner.setId(10L);
        owner.setEmail("owner@opspilot.test");
        auth = new UsernamePasswordAuthenticationToken(owner, null, List.of());
    }

    @Test
    void listsAllAuthorizedNotificationsWhenProjectIdOmittedAndScopesWhenProvided() throws Exception {
        NotificationEntity notice = new NotificationEntity();
        notice.setNotificationId(1L);
        notice.setProjectId(42L);
        notice.setType("SYSTEM_ALERT");
        notice.setMessage("Alpha alert");
        NotificationResponse response = NotificationResponse.from(notice, false);

        when(notificationService.getUserNotifications(owner, null)).thenReturn(List.of(response));
        when(notificationService.getUserNotifications(owner, 42L)).thenReturn(List.of(response));

        mockMvc.perform(get("/api/v1/notifications").principal(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].notificationId").value(1))
                .andExpect(jsonPath("$[0].read").value(false));

        mockMvc.perform(get("/api/notifications").param("projectId", "42").principal(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].projectId").value(42));

        verify(notificationService).getUserNotifications(owner, null);
        verify(notificationService).getUserNotifications(owner, 42L);
    }

    @Test
    void rejectsInvalidForbiddenAndMissingProjectIdsWithoutFallingBack() throws Exception {
        when(notificationService.getUserNotifications(owner, 99L))
                .thenThrow(new ForbiddenException("You do not have access to this project"));
        when(notificationService.getUserNotifications(owner, 999L))
                .thenThrow(new ResourceNotFoundException("Project not found with id: 999"));
        doThrow(new ForbiddenException("You do not have access to this project"))
                .when(notificationService).markAllAsRead(owner, 99L);

        for (String bad : List.of("", " ", "abc", "0", "-1", "999999999999999999999999")) {
            mockMvc.perform(get("/api/v1/notifications").param("projectId", bad).principal(auth))
                    .andExpect(status().isBadRequest());
            mockMvc.perform(put("/api/v1/notifications/read-all").param("projectId", bad).principal(auth))
                    .andExpect(status().isBadRequest());
            mockMvc.perform(get("/api/v1/notifications/feed").param("projectId", bad).principal(auth))
                    .andExpect(status().isBadRequest());
            mockMvc.perform(get("/api/v1/notifications/summary").param("projectId", bad).principal(auth))
                    .andExpect(status().isBadRequest());
        }

        mockMvc.perform(get("/api/v1/notifications").param("projectId", "99").principal(auth))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/notifications").param("projectId", "999").principal(auth))
                .andExpect(status().isNotFound());
        mockMvc.perform(put("/api/v1/notifications/read-all").param("projectId", "99").principal(auth))
                .andExpect(status().isForbidden());

        verify(notificationService, never()).getUserNotifications(eq(owner), isNull());
        verify(notificationService, never()).markAllAsRead(eq(owner), isNull());
    }

    @Test
    void servesFeedSummaryAndGroupEndpointsAndValidatesLimitAndCursor() throws Exception {
        NotificationItemDto item = new NotificationItemDto(
                7L, 42L, 9L, 55L, "CI Fail", "Tests failed", "GITHUB_ACTIONS",
                "PIPELINE_AI_DIAGNOSIS", "cicd", "Root cause", "Fix it",
                false, LocalDateTime.of(2026, 12, 28, 12, 0), 2L, true,
                LocalDateTime.of(2026, 12, 28, 12, 0));

        when(notificationService.getNotificationFeed(owner, 42L, null, 25, true, "cicd", "Tests", true))
                .thenReturn(new NotificationFeedResponse(List.of(item), "nextTok", true));
        when(notificationService.getNotificationSummary(owner, 42L))
                .thenReturn(new NotificationSummaryResponse(10L, 4L, 2L, item, Map.of("cicd", 3L)));
        when(notificationService.getIncidentGroupNotifications(owner, 42L, 9L, null, 10, false, null, null))
                .thenReturn(new NotificationFeedResponse(List.of(item), null, false));
        when(notificationService.getNotificationFeed(owner, null, "bad", 25, false, null, null, false))
                .thenThrow(new IllegalArgumentException("Invalid cursor"));
        when(notificationService.getNotificationFeed(owner, null, null, 25, false, "unknown", null, false))
                .thenThrow(new IllegalArgumentException("Invalid tool filter: unknown"));

        mockMvc.perform(get("/api/v1/notifications/feed")
                        .param("projectId", "42")
                        .param("unreadOnly", "true")
                        .param("tool", "cicd")
                        .param("search", "Tests")
                        .param("groupByIncident", "true")
                        .principal(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].notificationId").value(7))
                .andExpect(jsonPath("$.items[0].tool").value("cicd"))
                .andExpect(jsonPath("$.items[0].groupCount").value(2))
                .andExpect(jsonPath("$.items[0].groupHasUnread").value(true))
                .andExpect(jsonPath("$.nextCursor").value("nextTok"))
                .andExpect(jsonPath("$.hasMore").value(true));

        mockMvc.perform(get("/api/v1/notifications/summary").param("projectId", "42").principal(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(10))
                .andExpect(jsonPath("$.unreadCount").value(4))
                .andExpect(jsonPath("$.unreadAiCount").value(2))
                .andExpect(jsonPath("$.latestUnreadAiAlert.notificationId").value(7))
                .andExpect(jsonPath("$.toolCounts.cicd").value(3));

        mockMvc.perform(get("/api/v1/notifications/groups/42/9").param("limit", "10").principal(auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].incidentId").value(9))
                .andExpect(jsonPath("$.hasMore").value(false));

        for (String badLimit : List.of("", "0", "-1", "101", "abc")) {
            mockMvc.perform(get("/api/v1/notifications/feed").param("limit", badLimit).principal(auth))
                    .andExpect(status().isBadRequest());
            mockMvc.perform(get("/api/v1/notifications/groups/42/9").param("limit", badLimit).principal(auth))
                    .andExpect(status().isBadRequest());
        }
        mockMvc.perform(get("/api/v1/notifications/feed").param("cursor", " ").principal(auth))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/notifications/feed").param("cursor", "bad").principal(auth))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/notifications/feed").param("tool", "unknown").principal(auth))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/notifications/groups/abc/9").principal(auth))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/notifications/groups/42/0").principal(auth))
                .andExpect(status().isBadRequest());
    }

    @Test
    void supportsUnscopedAndProjectScopedMarkAllRead() throws Exception {
        mockMvc.perform(put("/api/v1/notifications/read-all").principal(auth))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/notifications/read-all").param("projectId", "42").principal(auth))
                .andExpect(status().isOk());

        verify(notificationService).markAllAsRead(owner, null);
        verify(notificationService).markAllAsRead(owner, 42L);
    }
}

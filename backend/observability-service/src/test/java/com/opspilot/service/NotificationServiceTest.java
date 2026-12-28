package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.NotificationQueryRepository;
import com.opspilot.repository.NotificationReadReceiptRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class NotificationServiceTest {

    private static NotificationService createService(
            NotificationRepository repository,
            NotificationReadReceiptRepository receipts,
            NotificationQueryRepository queryRepo,
            ProjectRepository projects,
            ErrorNotificationAiService aiService) {
        NotificationService service = new NotificationService();
        ReflectionTestUtils.setField(service, "notificationRepository", repository);
        ReflectionTestUtils.setField(service, "notificationReadReceiptRepository", receipts);
        ReflectionTestUtils.setField(service, "notificationQueryRepository", queryRepo);
        ReflectionTestUtils.setField(service, "projectScope", new ProjectScope(projects));
        if (aiService != null) {
            ReflectionTestUtils.setField(service, "errorNotificationAiService", aiService);
        }
        return service;
    }

    private static List<Long> notificationIds(List<NotificationResponse> responses) {
        return responses.stream().map(NotificationResponse::getNotificationId).toList();
    }

    private static long unreadCount(List<NotificationResponse> responses) {
        return responses.stream().filter(n -> !n.isRead()).count();
    }

    private static Map<Long, Boolean> readById(List<NotificationResponse> responses) {
        return responses.stream()
                .collect(Collectors.toMap(NotificationResponse::getNotificationId, NotificationResponse::isRead));
    }

    @Test
    void projectBroadcastsAreScopedForReadsAndActions() {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var receipts = mock(NotificationReadReceiptRepository.class);
        var queryRepo = mock(NotificationQueryRepository.class);
        var service = createService(repository, receipts, queryRepo, projects, null);

        User user = new User();
        user.setId(1L);
        User other = new User();
        other.setId(2L);
        Project project = new Project();
        project.setOwner(other);
        when(projects.findById(42L)).thenReturn(Optional.of(project));

        var hidden = new NotificationEntity();
        hidden.setNotificationId(9L);
        hidden.setProjectId(42L);
        var own = new NotificationEntity();
        own.setNotificationId(10L);
        own.setProjectId(11L);
        var broadcast = new NotificationEntity();
        broadcast.setNotificationId(11L);

        // Database-level query returns only authorized rows (hidden row is never loaded).
        when(repository.findVisibleForOwner(1L)).thenReturn(List.of(own, broadcast));
        when(repository.findById(9L)).thenReturn(Optional.of(hidden));
        when(receipts.findReadNotificationIds(eq(1L), anyCollection())).thenReturn(Set.of());

        assertEquals(List.of(10L, 11L), notificationIds(service.getUserNotifications(user)));
        assertThrows(ForbiddenException.class, () -> service.markAsRead(9L, user));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(9L, user));
        verify(repository, never()).save(any());
        verify(repository, never()).markPrivateAsReadByIds(anyLong(), anyCollection());
        verify(receipts, never()).insertIgnore(anyLong(), anyLong(), any());
    }

    @Test
    void webhookBurstNoticeBlocksOutsidersAndPreservesSystemLogsOnOwnerReanalysis() {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var receipts = mock(NotificationReadReceiptRepository.class);
        var queryRepo = mock(NotificationQueryRepository.class);
        var aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", repository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");
        var service = createService(repository, receipts, queryRepo, projects, aiService);

        User owner = new User();
        owner.setId(10L);
        User outsiderWithNoProjects = new User();
        outsiderWithNoProjects.setId(20L);
        User admin = new User();
        admin.setId(30L);
        admin.setRoles(Set.of(new Role("ADMIN", "Admin")));

        Project projectA = new Project();
        projectA.setId(42L);
        projectA.setOwner(owner);

        NotificationEntity notice = new NotificationEntity();
        notice.setNotificationId(100L);
        notice.setType("SYSTEM_ALERT");
        notice.setSourceType("SYSTEM_LOGS");
        notice.setProjectId(42L);
        notice.setIncidentId(55L);
        notice.setTitle("REPEATED ERROR LOGS · webhook:7");
        notice.setMessage("Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs (ERROR/FATAL/CRITICAL) observed in the last 5 min (threshold: 5).");

        when(projects.findById(42L)).thenReturn(Optional.of(projectA));
        when(repository.findVisibleForOwner(10L)).thenReturn(List.of(notice));
        when(repository.findVisibleForOwner(20L)).thenReturn(List.of());
        when(repository.findVisibleForPrivilegedUser(30L)).thenReturn(List.of(notice));
        when(repository.findById(100L)).thenReturn(Optional.of(notice));
        when(repository.updateAiAnalysis(anyLong(), anyString(), anyString(), anyString(), anyString()))
                .thenAnswer(inv -> {
                    notice.setSourceType(inv.getArgument(1));
                    notice.setTitle(inv.getArgument(2));
                    notice.setAiExplanation(inv.getArgument(3));
                    notice.setAiRemediation(inv.getArgument(4));
                    return 1;
                });
        when(receipts.findReadNotificationIds(anyLong(), anyCollection())).thenReturn(Set.of());
        when(receipts.existsByNotificationIdAndUserId(100L, 10L)).thenReturn(false);

        assertTrue(service.getUserNotifications(null).isEmpty());
        assertTrue(service.getUserNotifications(outsiderWithNoProjects).isEmpty());
        assertThrows(ForbiddenException.class, () -> service.markAsRead(100L, outsiderWithNoProjects));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(100L, outsiderWithNoProjects));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(100L, null));
        verify(repository, never()).save(any());
        verify(repository, never()).updateAiAnalysis(anyLong(), anyString(), anyString(), anyString(), anyString());
        verify(receipts, never()).insertIgnore(anyLong(), anyLong(), any());

        assertEquals(List.of(100L), notificationIds(service.getUserNotifications(owner)));
        assertEquals(List.of(100L), notificationIds(service.getUserNotifications(admin)));

        NotificationResponse reanalyzed = service.analyzeNotification(100L, owner);
        assertEquals("SYSTEM_LOGS", reanalyzed.getSourceType());
        assertEquals(42L, reanalyzed.getProjectId());
        assertEquals(55L, reanalyzed.getIncidentId());
        assertFalse(reanalyzed.isRead());
        assertFalse(notice.isRead());
        assertNotNull(reanalyzed.getAiExplanation());
        assertTrue(reanalyzed.getAiExplanation().contains("SYSTEM_LOGS"));
        assertTrue(reanalyzed.getAiExplanation().contains("5 severe logs"));
        assertNotNull(reanalyzed.getAiRemediation());
    }

    @Test
    void broadcastReadReceiptsAreIndependentPerUserAndConsistentAcrossResponses() throws Exception {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var receipts = mock(NotificationReadReceiptRepository.class);
        var queryRepo = mock(NotificationQueryRepository.class);
        var aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", repository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");
        var service = createService(repository, receipts, queryRepo, projects, aiService);

        User owner = new User();
        owner.setId(10L);
        owner.setEmail("owner@opspilot.test");
        owner.setPasswordHash("secret-hash");
        owner.setRoles(Set.of(new Role("USER", "User")));

        User outsider = new User();
        outsider.setId(20L);

        User admin = new User();
        admin.setId(30L);
        admin.setRoles(Set.of(new Role("ADMIN", "Admin")));

        User userWithoutId = new User();

        Project projectA = new Project();
        projectA.setId(42L);
        projectA.setOwner(owner);

        NotificationEntity projectBroadcast = new NotificationEntity();
        projectBroadcast.setNotificationId(1L);
        projectBroadcast.setProjectId(42L);
        projectBroadcast.setType("SYSTEM_ALERT");
        projectBroadcast.setMessage("Project alert");

        NotificationEntity platformBroadcast = new NotificationEntity();
        platformBroadcast.setNotificationId(2L);
        platformBroadcast.setType("SYSTEM_ALERT");
        platformBroadcast.setMessage("Platform alert");

        NotificationEntity historicalBroadcast = new NotificationEntity();
        historicalBroadcast.setNotificationId(3L);
        historicalBroadcast.setProjectId(42L);
        historicalBroadcast.setType("SYSTEM_ALERT");
        historicalBroadcast.setMessage("Legacy flagged broadcast");
        historicalBroadcast.setRead(true);

        NotificationEntity ownerPrivateUnread = new NotificationEntity();
        ownerPrivateUnread.setNotificationId(4L);
        ownerPrivateUnread.setUser(owner);
        ownerPrivateUnread.setType("DEPLOYMENT_SUCCESS");
        ownerPrivateUnread.setMessage("Owner private unread");

        NotificationEntity ownerPrivateAlreadyRead = new NotificationEntity();
        ownerPrivateAlreadyRead.setNotificationId(5L);
        ownerPrivateAlreadyRead.setUser(owner);
        ownerPrivateAlreadyRead.setType("DEPLOYMENT_SUCCESS");
        ownerPrivateAlreadyRead.setMessage("Owner private already read");
        ownerPrivateAlreadyRead.setRead(true);

        NotificationEntity adminPrivateUnread = new NotificationEntity();
        adminPrivateUnread.setNotificationId(6L);
        adminPrivateUnread.setUser(admin);
        adminPrivateUnread.setType("DEPLOYMENT_SUCCESS");
        adminPrivateUnread.setMessage("Admin private unread");

        Map<Long, NotificationEntity> allById = Map.of(
                1L, projectBroadcast,
                2L, platformBroadcast,
                3L, historicalBroadcast,
                4L, ownerPrivateUnread,
                5L, ownerPrivateAlreadyRead,
                6L, adminPrivateUnread
        );
        Map<Long, Set<Long>> receiptStore = new ConcurrentHashMap<>();

        when(projects.findById(42L)).thenReturn(Optional.of(projectA));
        when(repository.findById(anyLong())).thenAnswer(inv -> Optional.ofNullable(allById.get(inv.getArgument(0))));
        when(repository.findVisibleForOwner(10L))
                .thenReturn(List.of(projectBroadcast, platformBroadcast, historicalBroadcast, ownerPrivateUnread, ownerPrivateAlreadyRead));
        when(repository.findVisibleForOwner(20L))
                .thenReturn(List.of(platformBroadcast));
        when(repository.findVisibleForPrivilegedUser(30L))
                .thenReturn(List.of(projectBroadcast, platformBroadcast, historicalBroadcast, adminPrivateUnread));
        when(repository.updateAiAnalysis(anyLong(), anyString(), anyString(), anyString(), anyString()))
                .thenAnswer(inv -> {
                    NotificationEntity target = allById.get(inv.getArgument(0));
                    if (target != null) {
                        target.setSourceType(inv.getArgument(1));
                        target.setTitle(inv.getArgument(2));
                        target.setAiExplanation(inv.getArgument(3));
                        target.setAiRemediation(inv.getArgument(4));
                    }
                    return 1;
                });
        when(queryRepo.markAllAsRead(anyLong(), isNull(), eq(false), any())).thenAnswer(inv -> {
            Long uid = inv.getArgument(0);
            Set<Long> userReads = receiptStore.computeIfAbsent(uid, k -> ConcurrentHashMap.newKeySet());
            long count = 0;
            for (NotificationEntity n : allById.values()) {
                boolean visible = n.getProjectId() == null || (uid.equals(10L) && n.getProjectId().equals(42L));
                if (!visible) continue;
                if (n.getUser() != null && uid.equals(n.getUser().getId()) && !n.isRead()) {
                    n.setRead(true);
                    count++;
                } else if (n.getUser() == null && userReads.add(n.getNotificationId())) {
                    count++;
                }
            }
            return count;
        });

        when(receipts.findReadNotificationIds(anyLong(), anyCollection())).thenAnswer(inv -> {
            Long uid = inv.getArgument(0);
            Collection<Long> ids = inv.getArgument(1);
            Set<Long> userReads = receiptStore.getOrDefault(uid, Set.of());
            return ids.stream().filter(userReads::contains).collect(Collectors.toSet());
        });
        when(receipts.existsByNotificationIdAndUserId(anyLong(), anyLong())).thenAnswer(inv ->
                receiptStore.getOrDefault(inv.getArgument(1), Set.of()).contains(inv.getArgument(0)));
        when(receipts.insertIgnore(anyLong(), anyLong(), any())).thenAnswer(inv -> {
            Long nid = inv.getArgument(0);
            Long uid = inv.getArgument(1);
            NotificationEntity n = allById.get(nid);
            if (n == null || n.getUser() != null) {
                return 0;
            }
            return receiptStore.computeIfAbsent(uid, k -> ConcurrentHashMap.newKeySet()).add(nid) ? 1 : 0;
        });

        List<NotificationResponse> ownerInitial = service.getUserNotifications(owner);
        List<NotificationResponse> adminInitial = service.getUserNotifications(admin);
        assertEquals(4, unreadCount(ownerInitial));
        assertEquals(4, unreadCount(adminInitial));
        assertFalse(readById(ownerInitial).get(3L));
        assertFalse(readById(adminInitial).get(3L));
        assertTrue(readById(ownerInitial).get(5L));

        verify(receipts, times(1)).findReadNotificationIds(eq(10L), anyCollection());
        verify(receipts, times(1)).findReadNotificationIds(eq(30L), anyCollection());

        assertTrue(service.markAsRead(1L, owner).isRead());
        assertTrue(service.markAsRead(1L, owner).isRead());
        assertFalse(projectBroadcast.isRead());
        assertEquals(3, unreadCount(service.getUserNotifications(owner)));
        assertEquals(4, unreadCount(service.getUserNotifications(admin)));
        assertFalse(readById(service.getUserNotifications(admin)).get(1L));

        assertTrue(service.analyzeNotification(1L, owner).isRead());
        assertFalse(service.analyzeNotification(1L, admin).isRead());
        assertFalse(projectBroadcast.isRead());
        assertFalse(service.analyzeNotification(3L, owner).isRead());
        assertTrue(historicalBroadcast.isRead());

        assertTrue(service.markAsRead(5L, owner).isRead());
        verify(repository, never()).markPrivateAsReadByIds(eq(10L), eq(List.of(5L)));

        clearInvocations(repository, receipts, queryRepo);
        assertTrue(service.getUserNotifications(userWithoutId).isEmpty());
        service.markAllAsRead(null);
        service.markAllAsRead(userWithoutId);
        assertThrows(ForbiddenException.class, () -> service.markAsRead(1L, outsider));
        assertThrows(ForbiddenException.class, () -> service.markAsRead(4L, outsider));
        assertThrows(ForbiddenException.class, () -> service.markAsRead(1L, userWithoutId));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(1L, outsider));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(4L, outsider));
        verify(repository, never()).save(any());
        verify(queryRepo, never()).markAllAsRead(anyLong(), any(), anyBoolean(), any());

        service.markAllAsRead(outsider);
        assertEquals(Set.of(2L), receiptStore.get(20L));
        assertEquals(3, unreadCount(service.getUserNotifications(owner)));
        assertEquals(4, unreadCount(service.getUserNotifications(admin)));

        service.markAllAsRead(owner);
        assertEquals(0, unreadCount(service.getUserNotifications(owner)));
        assertTrue(ownerPrivateUnread.isRead());
        assertFalse(adminPrivateUnread.isRead());
        assertFalse(projectBroadcast.isRead());
        assertFalse(platformBroadcast.isRead());
        assertEquals(4, unreadCount(service.getUserNotifications(admin)));
        assertEquals(Map.of(1L, false, 2L, false, 3L, false, 6L, false), readById(service.getUserNotifications(admin)));

        ObjectMapper mapper = new ObjectMapper()
                .registerModule(new JavaTimeModule())
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        NotificationResponse ownerPrivateResponse = service.getUserNotifications(owner).stream()
                .filter(n -> n.getNotificationId().equals(4L))
                .findFirst()
                .orElseThrow();
        JsonNode json = mapper.valueToTree(ownerPrivateResponse);
        assertTrue(json.has("read"));
        assertTrue(json.get("read").asBoolean());
        assertFalse(json.has("isRead"));
        assertFalse(json.get("user").has("passwordHash"));
        assertFalse(json.get("user").has("roles"));
    }

    @Test
    void projectScopedQueriesAndFeedValidationRejectInvalidOrForbiddenScopes() {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var receipts = mock(NotificationReadReceiptRepository.class);
        var queryRepo = mock(NotificationQueryRepository.class);
        var service = createService(repository, receipts, queryRepo, projects, null);

        User owner = new User();
        owner.setId(10L);
        User other = new User();
        other.setId(20L);
        User devops = new User();
        devops.setId(40L);
        devops.setRoles(Set.of(new Role("DEVOPS", "DevOps")));

        Project alpha = new Project();
        alpha.setId(101L);
        alpha.setOwner(owner);
        Project gamma = new Project();
        gamma.setId(103L);
        gamma.setOwner(other);

        when(projects.findById(101L)).thenReturn(Optional.of(alpha));
        when(projects.findById(103L)).thenReturn(Optional.of(gamma));
        when(projects.findById(999L)).thenReturn(Optional.empty());

        // Scoped markAllAsRead delegates atomically to NotificationQueryRepository with projectId.
        service.markAllAsRead(owner, 101L);
        verify(queryRepo).markAllAsRead(eq(10L), eq(101L), eq(false), any());

        // Null user receives empty feed and zeroed summary with all 7 tool keys.
        NotificationFeedResponse emptyFeed = service.getNotificationFeed(null, null, null, 25, false, null, null, false);
        assertTrue(emptyFeed.getItems().isEmpty());
        assertFalse(emptyFeed.isHasMore());
        assertNull(emptyFeed.getNextCursor());

        NotificationSummaryResponse emptySummary = service.getNotificationSummary(null, null);
        assertEquals(0L, emptySummary.getTotalCount());
        assertEquals(NotificationQueryRepository.VALID_TOOLS, emptySummary.getToolCounts().keySet());

        // Invalid limits, tools, searches, incidentIds, and forbidden scopes throw cleanly.
        assertThrows(IllegalArgumentException.class, () -> service.getNotificationFeed(owner, null, null, 0, false, null, null, false));
        assertThrows(IllegalArgumentException.class, () -> service.getNotificationFeed(owner, null, null, 101, false, null, null, false));
        assertThrows(IllegalArgumentException.class, () -> service.getNotificationFeed(owner, null, null, 25, false, "bogus", null, false));
        assertThrows(IllegalArgumentException.class, () -> service.getNotificationFeed(owner, null, null, 25, false, null, "x".repeat(201), false));
        assertThrows(IllegalArgumentException.class, () -> service.getIncidentGroupNotifications(owner, 101L, 0L, null, 25, false, null, null));
        assertThrows(ForbiddenException.class, () -> service.getNotificationFeed(owner, 103L, null, 25, false, null, null, false));
        assertThrows(ForbiddenException.class, () -> service.getNotificationSummary(owner, 103L));
        assertThrows(ForbiddenException.class, () -> service.getIncidentGroupNotifications(owner, 103L, 1L, null, 25, false, null, null));
        assertThrows(ResourceNotFoundException.class, () -> service.getNotificationSummary(owner, 999L));
        assertThrows(IllegalArgumentException.class, () -> service.getNotificationFeed(owner, 0L, null, 25, false, null, null, false));

        // DEVOPS passes privileged=true to query repository.
        when(queryRepo.findFeed(40L, null, true, null, 10, false, null, null, false))
                .thenReturn(new NotificationFeedResponse(List.of(), null, false));
        service.getNotificationFeed(devops, null, null, 10, false, "ALL", "   ", false);
        verify(queryRepo).findFeed(40L, null, true, null, 10, false, null, null, false);
    }
}

package com.opspilot.service;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationItemDto;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.NotificationReadReceipt;
import com.opspilot.entity.Project;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.NotificationQueryRepository;
import com.opspilot.repository.NotificationReadReceiptRepository;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.repository.RoleRepository;
import com.opspilot.repository.UserRepository;
import com.opspilot.security.ProjectScope;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies per-user broadcast read receipts against real JPA repositories and SQL queries
 * (H2 in PostgreSQL mode). Full Flyway V1->V37 and V36->V37 verification runs in
 * NotificationReadStatePostgresTest against disposable PostgreSQL 15.
 */
@DataJpaTest(properties = {
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.flyway.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.jpa.properties.hibernate.generate_statistics=true",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.datasource.url=jdbc:h2:mem:notificationreadstate;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;INIT=CREATE DOMAIN IF NOT EXISTS JSONB AS VARCHAR(100000)"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class NotificationReadStateJpaTest {

    @Autowired private NotificationRepository notificationRepository;
    @Autowired private NotificationReadReceiptRepository receiptRepository;
    @Autowired private ProjectRepository projectRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private RoleRepository roleRepository;
    @Autowired private EntityManagerFactory entityManagerFactory;
    @Autowired private jakarta.persistence.EntityManager entityManager;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbcTemplate;

    private NotificationService buildService() {
        var aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");
        var service = new NotificationService();
        ReflectionTestUtils.setField(service, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(service, "notificationReadReceiptRepository", receiptRepository);
        ReflectionTestUtils.setField(service, "notificationQueryRepository",
                new NotificationQueryRepository(new NamedParameterJdbcTemplate(jdbcTemplate)));
        ReflectionTestUtils.setField(service, "projectScope", new ProjectScope(projectRepository));
        ReflectionTestUtils.setField(service, "errorNotificationAiService", aiService);
        ReflectionTestUtils.setField(service, "entityManager", entityManager);
        return service;
    }

    private User persistUser(String email, Role role) {
        User user = new User();
        user.setName(email);
        user.setEmail(email);
        user.setPasswordHash("hash");
        user.setRoles(role != null ? new HashSet<>(Set.of(role)) : new HashSet<>());
        return userRepository.saveAndFlush(user);
    }

    private NotificationEntity persistNotice(User recipient, Long projectId, String message, boolean isRead) {
        NotificationEntity notice = new NotificationEntity();
        notice.setUser(recipient);
        notice.setProjectId(projectId);
        notice.setType("SYSTEM_ALERT");
        notice.setSourceType("SYSTEM_LOGS");
        notice.setMessage(message);
        notice.setRead(isRead);
        notice.setCreatedAt(LocalDateTime.now());
        return notificationRepository.saveAndFlush(notice);
    }

    private static Map<Long, Boolean> readMap(List<NotificationResponse> responses) {
        return responses.stream().collect(Collectors.toMap(NotificationResponse::getNotificationId, NotificationResponse::isRead));
    }

    private static long unreadCount(List<NotificationResponse> responses) {
        return responses.stream().filter(n -> !n.isRead()).count();
    }

    @Test
    void persistsIndependentBroadcastReceiptsWithoutMutatingSharedRowOrNPlusOne() {
        NotificationService service = buildService();
        Role adminRole = roleRepository.saveAndFlush(new Role("ADMIN", "Admin"));
        User owner = persistUser("owner@example.com", null);
        User admin = persistUser("admin@example.com", adminRole);
        User outsider = persistUser("outsider@example.com", null);
        Project projectA = projectRepository.saveAndFlush(new Project("Alpha", null, null, owner, "Active"));

        NotificationEntity projectBroadcast = persistNotice(null, projectA.getId(), "Project broadcast", false);
        NotificationEntity platformBroadcast = persistNotice(null, null, "Platform broadcast", false);
        NotificationEntity historicalBroadcast = persistNotice(null, projectA.getId(), "Historical flagged", true);
        NotificationEntity ownerPrivateUnread = persistNotice(owner, projectA.getId(), "Owner private unread", false);
        NotificationEntity ownerPrivateRead = persistNotice(owner, projectA.getId(), "Owner private read", true);
        NotificationEntity adminPrivateUnread = persistNotice(admin, projectA.getId(), "Admin private unread", false);

        // No N+1: fetching 6 notices with 3 broadcasts issues only 1 notification query + 1 project scope query + 1 batched receipt query.
        Statistics stats = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        stats.clear();
        List<NotificationResponse> ownerBefore = service.getUserNotifications(owner);
        long queryCount = stats.getPrepareStatementCount();
        assertTrue(queryCount <= 4, "Expected batched read-receipt lookup without N+1 queries, got " + queryCount);
        assertEquals(4, unreadCount(ownerBefore));
        assertFalse(readMap(ownerBefore).get(historicalBroadcast.getNotificationId()));
        assertTrue(readMap(ownerBefore).get(ownerPrivateRead.getNotificationId()));

        // Owner reads project broadcast twice (idempotent); admin must still see it unread.
        assertTrue(service.markAsRead(projectBroadcast.getNotificationId(), owner).isRead());
        assertTrue(service.markAsRead(projectBroadcast.getNotificationId(), owner).isRead());
        assertEquals(1, receiptRepository.count());
        assertFalse(notificationRepository.findById(projectBroadcast.getNotificationId()).orElseThrow().isRead());

        assertEquals(3, unreadCount(service.getUserNotifications(owner)));
        assertEquals(4, unreadCount(service.getUserNotifications(admin)));
        assertFalse(readMap(service.getUserNotifications(admin)).get(projectBroadcast.getNotificationId()));

        // Reanalysis returns viewer-scoped read flag and leaves shared notifications.is_read intact.
        assertTrue(service.analyzeNotification(projectBroadcast.getNotificationId(), owner).isRead());
        assertFalse(service.analyzeNotification(projectBroadcast.getNotificationId(), admin).isRead());
        assertFalse(notificationRepository.findById(projectBroadcast.getNotificationId()).orElseThrow().isRead());
        assertFalse(service.analyzeNotification(historicalBroadcast.getNotificationId(), owner).isRead());
        assertTrue(notificationRepository.findById(historicalBroadcast.getNotificationId()).orElseThrow().isRead());

        // Outsider forbidden actions write nothing.
        long receiptsBeforeForbidden = receiptRepository.count();
        assertThrows(ForbiddenException.class, () -> service.markAsRead(projectBroadcast.getNotificationId(), outsider));
        assertThrows(ForbiddenException.class, () -> service.markAsRead(ownerPrivateUnread.getNotificationId(), outsider));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(projectBroadcast.getNotificationId(), outsider));
        assertEquals(receiptsBeforeForbidden, receiptRepository.count());
        assertFalse(notificationRepository.findById(ownerPrivateUnread.getNotificationId()).orElseThrow().isRead());

        // Owner marks all read: private unread becomes read, owner gets receipts for all 3 broadcasts, admin untouched.
        service.markAllAsRead(owner);
        assertEquals(0, unreadCount(service.getUserNotifications(owner)));
        assertTrue(notificationRepository.findById(ownerPrivateUnread.getNotificationId()).orElseThrow().isRead());
        assertFalse(notificationRepository.findById(projectBroadcast.getNotificationId()).orElseThrow().isRead());
        assertFalse(notificationRepository.findById(platformBroadcast.getNotificationId()).orElseThrow().isRead());
        assertFalse(notificationRepository.findById(adminPrivateUnread.getNotificationId()).orElseThrow().isRead());
        assertEquals(4, unreadCount(service.getUserNotifications(admin)));
        assertEquals(3, receiptRepository.count());

        // Defense-in-depth: direct insertIgnore against a private notification writes no receipt.
        assertEquals(0, receiptRepository.insertIgnore(ownerPrivateUnread.getNotificationId(), owner.getId(), LocalDateTime.now()));
        assertEquals(3, receiptRepository.count());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void concurrentBroadcastReadsAreIdempotentAcrossThreads() throws Exception {
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN")
                    .orElseGet(() -> roleRepository.saveAndFlush(new Role("ADMIN", "Admin")));
            User owner = persistUser("concurrent-owner@example.com", null);
            User admin = persistUser("concurrent-admin@example.com", adminRole);
            Project project = projectRepository.saveAndFlush(new Project("Concurrent", null, null, owner, "Active"));
            NotificationEntity broadcast = persistNotice(null, project.getId(), "Concurrent broadcast", false);
            return Map.of("ownerId", owner.getId(), "adminId", admin.getId(), "projectId", project.getId(), "broadcastId", broadcast.getNotificationId());
        });

        try {
            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            Long broadcastId = ids.get("broadcastId");

            int threads = 8;
            ExecutorService pool = Executors.newFixedThreadPool(threads);
            CountDownLatch ready = new CountDownLatch(threads);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<NotificationResponse>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                User actor = i % 2 == 0 ? owner : admin;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await(5, TimeUnit.SECONDS);
                    return tx.execute(s -> service.markAsRead(broadcastId, actor));
                }));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            go.countDown();
            for (Future<NotificationResponse> future : futures) {
                assertTrue(future.get(10, TimeUnit.SECONDS).isRead());
            }
            pool.shutdownNow();

            List<NotificationReadReceipt> stored = receiptRepository.findAll().stream()
                    .filter(r -> r.getNotificationId().equals(broadcastId))
                    .toList();
            assertEquals(2, stored.size());
            assertFalse(notificationRepository.findById(broadcastId).orElseThrow().isRead());
        } finally {
            tx.executeWithoutResult(s -> {
                receiptRepository.deleteAll();
                notificationRepository.deleteById(ids.get("broadcastId"));
                projectRepository.deleteById(ids.get("projectId"));
                userRepository.deleteById(ids.get("ownerId"));
                userRepository.deleteById(ids.get("adminId"));
            });
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void projectScopedMarkAllAndConcurrentReanalysisPreserveReadState() throws Exception {
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN")
                    .orElseGet(() -> roleRepository.saveAndFlush(new Role("ADMIN", "Admin")));
            User owner = persistUser("scope-owner@example.com", null);
            User admin = persistUser("scope-admin@example.com", adminRole);
            User other = persistUser("scope-other@example.com", null);
            Project alpha = projectRepository.saveAndFlush(new Project("Scope Alpha", null, null, owner, "Active"));
            Project beta = projectRepository.saveAndFlush(new Project("Scope Beta", null, null, owner, "Active"));
            Project gamma = projectRepository.saveAndFlush(new Project("Scope Gamma", null, null, other, "Active"));

            NotificationEntity alphaPrivate = persistNotice(owner, alpha.getId(), "Alpha private", false);
            NotificationEntity alphaBroadcast = persistNotice(null, alpha.getId(), "Alpha broadcast", false);
            NotificationEntity betaPrivate = persistNotice(owner, beta.getId(), "Beta private", false);
            NotificationEntity betaBroadcast = persistNotice(null, beta.getId(), "Beta broadcast", false);
            NotificationEntity globalBroadcast = persistNotice(null, null, "Global broadcast", false);
            NotificationEntity gammaBroadcast = persistNotice(null, gamma.getId(), "Gamma broadcast", false);

            Map<String, Long> created = new HashMap<>();
            created.put("ownerId", owner.getId());
            created.put("adminId", admin.getId());
            created.put("otherId", other.getId());
            created.put("alphaId", alpha.getId());
            created.put("betaId", beta.getId());
            created.put("gammaId", gamma.getId());
            created.put("alphaPrivateId", alphaPrivate.getNotificationId());
            created.put("alphaBroadcastId", alphaBroadcast.getNotificationId());
            created.put("betaPrivateId", betaPrivate.getNotificationId());
            created.put("betaBroadcastId", betaBroadcast.getNotificationId());
            created.put("globalBroadcastId", globalBroadcast.getNotificationId());
            created.put("gammaBroadcastId", gammaBroadcast.getNotificationId());
            return created;
        });

        try {
            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            Long alphaId = ids.get("alphaId");
            Long betaId = ids.get("betaId");
            Long gammaId = ids.get("gammaId");
            Long betaPrivateId = ids.get("betaPrivateId");

            assertEquals(3, service.getUserNotifications(owner, alphaId).size());
            assertEquals(3, service.getUserNotifications(owner, betaId).size());
            assertEquals(5, service.getUserNotifications(owner, null).size());
            assertThrows(ForbiddenException.class, () -> service.getUserNotifications(owner, gammaId));
            assertThrows(IllegalArgumentException.class, () -> service.markAllAsRead(owner, -1L));

            // Mark Alpha + global read; Beta stays unread for owner and all broadcasts stay unread for admin.
            tx.executeWithoutResult(s -> service.markAllAsRead(owner, alphaId));
            assertEquals(0, unreadCount(service.getUserNotifications(owner, alphaId)));
            Map<Long, Boolean> betaReads = readMap(service.getUserNotifications(owner, betaId));
            assertFalse(betaReads.get(betaPrivateId));
            assertFalse(betaReads.get(ids.get("betaBroadcastId")));
            assertTrue(betaReads.get(ids.get("globalBroadcastId")));
            assertEquals(4, unreadCount(service.getUserNotifications(admin, null)));

            // Concurrent AI reanalysis + markAsRead on Beta private notice must preserve BOTH AI fields and read = true.
            ExecutorService pool = Executors.newFixedThreadPool(2);
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            Future<NotificationResponse> analyzeFuture = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return service.analyzeNotification(betaPrivateId, owner);
            });
            Future<NotificationResponse> readFuture = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return tx.execute(s -> service.markAsRead(betaPrivateId, owner));
            });
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            go.countDown();
            NotificationResponse analyzed = analyzeFuture.get(10, TimeUnit.SECONDS);
            NotificationResponse readResp = readFuture.get(10, TimeUnit.SECONDS);
            pool.shutdownNow();

            assertNotNull(analyzed.getAiExplanation());
            assertTrue(readResp.isRead());
            NotificationEntity persistedBetaPrivate = notificationRepository.findById(betaPrivateId).orElseThrow();
            assertTrue(persistedBetaPrivate.isRead(), "Concurrent AI reanalysis must not overwrite is_read back to false");
            assertNotNull(persistedBetaPrivate.getAiExplanation());
        } finally {
            List<Long> noticeIds = List.of(
                    ids.get("alphaPrivateId"),
                    ids.get("alphaBroadcastId"),
                    ids.get("betaPrivateId"),
                    ids.get("betaBroadcastId"),
                    ids.get("globalBroadcastId"),
                    ids.get("gammaBroadcastId")
            );
            tx.executeWithoutResult(s -> {
                receiptRepository.findAll().stream()
                        .filter(r -> noticeIds.contains(r.getNotificationId()))
                        .forEach(receiptRepository::delete);
                notificationRepository.deleteAllById(noticeIds);
                projectRepository.deleteAllById(List.of(ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId")));
                userRepository.deleteAllById(List.of(ids.get("ownerId"), ids.get("adminId"), ids.get("otherId")));
            });
        }
    }

    @Test
    void feedPaginationGroupingSummaryWildcardSearchAndRolesWorkOnDatabase() {
        NotificationService service = buildService();
        Role devopsRole = roleRepository.saveAndFlush(new Role("DEVOPS", "DevOps"));
        User owner = persistUser("feed-owner@example.com", null);
        User noProject = persistUser("feed-noproj@example.com", null);
        User devops = persistUser("feed-devops@example.com", devopsRole);
        Project alpha = projectRepository.saveAndFlush(new Project("Feed Alpha", null, null, owner, "Active"));
        Project beta = projectRepository.saveAndFlush(new Project("Feed Beta", null, null, owner, "Active"));

        LocalDateTime tie = LocalDateTime.of(2026, 12, 28, 10, 0, 0);
        List<Long> expectedIds = new ArrayList<>();
        // 4 identical-timestamp notices spanning pages, with incident #77 split across pages.
        for (int i = 0; i < 4; i++) {
            NotificationEntity n = new NotificationEntity();
            n.setProjectId(alpha.getId());
            n.setIncidentId(i == 0 || i == 3 ? 77L : null);
            n.setSourceType(i == 2 ? "GITLAB_CI" : "KUBERNETES");
            n.setType(i == 1 ? "PIPELINE_AI_DIAGNOSIS" : "SYSTEM_ALERT");
            n.setTitle(i == 3 ? "Literal 100%_match title" : "Tie alert " + i);
            n.setMessage("Message " + i);
            n.setAiExplanation(i == 1 ? "Root cause explanation" : null);
            n.setRead(false);
            n.setCreatedAt(tie);
            n = notificationRepository.saveAndFlush(n);
            expectedIds.add(n.getNotificationId());
        }
        // Global broadcast + Beta private + legacy METRIC_ANOMALY
        NotificationEntity global = persistNotice(null, null, "Global notice", false);
        global.setSourceType("BLACKBOX");
        global.setCreatedAt(tie.minusMinutes(5));
        notificationRepository.saveAndFlush(global);

        NotificationEntity betaOnly = persistNotice(owner, beta.getId(), "Beta docker alert", false);
        betaOnly.setSourceType("DOCKER");
        betaOnly.setCreatedAt(tie.minusMinutes(10));
        notificationRepository.saveAndFlush(betaOnly);

        NotificationEntity legacyMetric = persistNotice(null, alpha.getId(), "CPU spiked", false);
        legacyMetric.setSourceType(null);
        legacyMetric.setType("METRIC_ANOMALY");
        legacyMetric.setCreatedAt(tie.minusMinutes(15));
        notificationRepository.saveAndFlush(legacyMetric);

        // Mark newest row of incident #77 read so groupHasUnread must still be true (older row is unread!).
        service.markAsRead(expectedIds.get(3), owner);

        // Page through owner's workspace feed with limit=2 (ties broken by notification_id DESC).
        List<Long> walked = new ArrayList<>();
        String cursor = null;
        do {
            NotificationFeedResponse page = service.getNotificationFeed(owner, null, cursor, 2, false, null, null, false);
            page.getItems().forEach(i -> walked.add(i.getNotificationId()));
            cursor = page.getNextCursor();
        } while (cursor != null);
        assertEquals(7, walked.size());
        assertEquals(7, new HashSet<>(walked).size());

        // Grouped feed deduplicates incident #77 into 1 row with groupCount=2 and groupHasUnread=true.
        List<NotificationItemDto> groupedItems = new ArrayList<>();
        cursor = null;
        do {
            NotificationFeedResponse page = service.getNotificationFeed(owner, alpha.getId(), cursor, 2, false, null, null, true);
            groupedItems.addAll(page.getItems());
            cursor = page.getNextCursor();
        } while (cursor != null);
        NotificationItemDto incGroup = groupedItems.stream()
                .filter(i -> Long.valueOf(77L).equals(i.getIncidentId()))
                .findFirst().orElseThrow(() -> new AssertionError(
                        "Missing incident 77 in groupedItems=" + groupedItems.stream()
                                .map(i -> i.getNotificationId() + ":proj=" + i.getProjectId() + ":inc=" + i.getIncidentId() + ":cnt=" + i.getGroupCount() + ":ts=" + i.getCreatedAt())
                                .toList() + " expectedIds=" + expectedIds + " alphaId=" + alpha.getId()));
        assertEquals(2L, incGroup.getGroupCount());
        assertTrue(incGroup.isGroupHasUnread());
        assertEquals(1, groupedItems.stream().filter(i -> Long.valueOf(77L).equals(i.getIncidentId())).count());

        // Group detail returns both rows of incident #77.
        NotificationFeedResponse detail = service.getIncidentGroupNotifications(owner, alpha.getId(), 77L, null, 25, false, null, null);
        assertEquals(2, detail.getItems().size());

        // Literal % and _ search escapes wildcards properly.
        NotificationFeedResponse wildcardHit = service.getNotificationFeed(owner, null, null, 25, false, null, "100%_match", false);
        assertEquals(1, wildcardHit.getItems().size());
        assertEquals(expectedIds.get(3), wildcardHit.getItems().get(0).getNotificationId());

        // Summary matches ground truth across full scope.
        NotificationSummaryResponse summary = service.getNotificationSummary(owner, null);
        assertEquals(7L, summary.getTotalCount());
        assertEquals(6L, summary.getUnreadCount());
        assertEquals(1L, summary.getUnreadAiCount());
        assertEquals(expectedIds.get(1), summary.getLatestUnreadAiAlert().getNotificationId());
        assertEquals(3L, summary.getToolCounts().get("kubernetes"));
        assertEquals(1L, summary.getToolCounts().get("cicd"));
        assertEquals(1L, summary.getToolCounts().get("blackbox"));
        assertEquals(1L, summary.getToolCounts().get("docker"));
        assertEquals(1L, summary.getToolCounts().get("metrics"));

        // User with zero projects sees only global broadcast.
        NotificationFeedResponse noProjFeed = service.getNotificationFeed(noProject, null, null, 25, false, null, null, false);
        assertEquals(1, noProjFeed.getItems().size());
        assertEquals(global.getNotificationId(), noProjFeed.getItems().get(0).getNotificationId());

        // DEVOPS sees all broadcasts (alpha + global) plus own private, not owner's private Beta notice.
        NotificationFeedResponse devopsFeed = service.getNotificationFeed(devops, null, null, 25, false, null, null, false);
        assertEquals(6, devopsFeed.getItems().size());
        assertTrue(devopsFeed.getItems().stream().noneMatch(i -> i.getNotificationId().equals(betaOnly.getNotificationId())));
    }
}

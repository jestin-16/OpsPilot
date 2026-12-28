package com.opspilot.service;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationItemDto;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.NotificationEntity;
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
import org.flywaydb.core.Flyway;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Runs against a disposable PostgreSQL 15 database when OPSPILOT_TEST_PG_URL is provided.
 * Uses uniquely generated schema names, unique record identifiers, and strict created-ID-only
 * cleanup (never deleteAll() or fixed-schema drops).
 */
@EnabledIfEnvironmentVariable(named = "OPSPILOT_TEST_PG_URL", matches = ".+")
@DataJpaTest(properties = {
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.locations=classpath:db/migration",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.jpa.properties.hibernate.generate_statistics=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class NotificationReadStatePostgresTest {

    @DynamicPropertySource
    static void registerDataSource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("OPSPILOT_TEST_PG_URL"));
        registry.add("spring.datasource.username", () -> System.getenv().getOrDefault("OPSPILOT_TEST_PG_USER", "postgres"));
        registry.add("spring.datasource.password", () -> System.getenv().getOrDefault("OPSPILOT_TEST_PG_PASSWORD", "postgres"));
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
    }

    @Autowired private NotificationRepository notificationRepository;
    @Autowired private NotificationReadReceiptRepository receiptRepository;
    @Autowired private ProjectRepository projectRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private RoleRepository roleRepository;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private EntityManagerFactory entityManagerFactory;
    @Autowired private PlatformTransactionManager transactionManager;

    private static String uniqueSuffix() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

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
        return service;
    }

    private void deleteCreatedResources(
            TransactionTemplate tx,
            List<Long> notificationIds,
            List<Long> projectIds,
            List<Long> userIds,
            Long createdAdminRoleId) {
        tx.executeWithoutResult(s -> {
            if (!notificationIds.isEmpty()) {
                String placeholders = notificationIds.stream().map(id -> "?").collect(Collectors.joining(","));
                jdbcTemplate.update(
                        "DELETE FROM notification_read_receipts WHERE notification_id IN (" + placeholders + ")",
                        notificationIds.toArray());
                notificationRepository.deleteAllById(notificationIds);
            }
            if (!projectIds.isEmpty()) {
                projectIds.forEach(id -> projectRepository.findById(id).ifPresent(projectRepository::delete));
            }
            if (!userIds.isEmpty()) {
                userIds.forEach(id -> userRepository.findById(id).ifPresent(userRepository::delete));
            }
            if (createdAdminRoleId != null) {
                roleRepository.findById(createdAdminRoleId).ifPresent(roleRepository::delete);
            }
        });
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void upgradeFromV36AndFreshV37PreserveDataEnforceConstraintsAndHandleConcurrency() throws Exception {
        String baseUrl = System.getenv("OPSPILOT_TEST_PG_URL");
        String dbUser = System.getenv().getOrDefault("OPSPILOT_TEST_PG_USER", "postgres");
        String dbPassword = System.getenv().getOrDefault("OPSPILOT_TEST_PG_PASSWORD", "postgres");
        String suffix = uniqueSuffix();

        // 1. Fresh install already migrated V1->V38 and passed Hibernate ddl-auto=validate.
        Integer schemaV38Count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE version = '38' AND success = TRUE",
                Integer.class);
        assertEquals(1, schemaV38Count);
        Integer v38IndexCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM pg_indexes WHERE schemaname = current_schema() " +
                        "AND indexname IN ('idx_notifications_created_id', 'idx_notifications_project_incident_created_id')",
                Integer.class);
        assertEquals(2, v38IndexCount);

        // 2. Test upgrade from V36 to V37 inside a uniquely generated schema (never drops fixed schema names).
        String upgradeSchema = "v36_upgrade_" + suffix;
        jdbcTemplate.execute("CREATE SCHEMA " + upgradeSchema);
        try {
            Flyway v36 = Flyway.configure()
                    .dataSource(baseUrl, dbUser, dbPassword)
                    .schemas(upgradeSchema)
                    .defaultSchema(upgradeSchema)
                    .locations("classpath:db/migration")
                    .target("36")
                    .load();
            v36.migrate();

            String upgradeEmail = "u1-" + suffix + "@example.com";
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".users (name, email, password_hash, is_active, email_verified) VALUES ('Owner', ?, 'h', TRUE, TRUE)",
                    upgradeEmail);
            Long ownerId = jdbcTemplate.queryForObject(
                    "SELECT id FROM " + upgradeSchema + ".users WHERE email = ?", Long.class, upgradeEmail);
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".projects (project_name, slug, environment, owner_id, status) VALUES ('Alpha', ?, 'dev', ?, 'Active')",
                    "alpha-" + suffix, ownerId);
            Long projectId = jdbcTemplate.queryForObject(
                    "SELECT id FROM " + upgradeSchema + ".projects WHERE slug = ?", Long.class, "alpha-" + suffix);
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".notifications (user_id, project_id, message, type, is_read) VALUES " +
                            "(NULL, ?, 'Unread project broadcast', 'SYSTEM_ALERT', FALSE)," +
                            "(NULL, NULL, 'Unread platform broadcast', 'SYSTEM_ALERT', FALSE)," +
                            "(NULL, ?, 'Historical read broadcast', 'SYSTEM_ALERT', TRUE)," +
                            "(?, ?, 'Private read notice', 'DEPLOYMENT_SUCCESS', TRUE)," +
                            "(?, ?, 'Private unread notice', 'DEPLOYMENT_SUCCESS', FALSE)",
                    projectId, projectId, ownerId, projectId, ownerId, projectId);

            Flyway v37 = Flyway.configure()
                    .dataSource(baseUrl, dbUser, dbPassword)
                    .schemas(upgradeSchema)
                    .defaultSchema(upgradeSchema)
                    .locations("classpath:db/migration")
                    .load();
            v37.migrate();

            Integer fabricatedReceipts = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM " + upgradeSchema + ".notification_read_receipts", Integer.class);
            assertEquals(0, fabricatedReceipts, "Upgrade must not fabricate read receipts for unknown historical readers");
            Boolean historicalFlag = jdbcTemplate.queryForObject(
                    "SELECT is_read FROM " + upgradeSchema + ".notifications WHERE message = 'Historical read broadcast'", Boolean.class);
            assertTrue(historicalFlag, "Historical broadcast flag must remain untouched");
            Boolean privateReadFlag = jdbcTemplate.queryForObject(
                    "SELECT is_read FROM " + upgradeSchema + ".notifications WHERE message = 'Private read notice'", Boolean.class);
            assertTrue(privateReadFlag, "Private read history must be preserved");
            Boolean privateUnreadFlag = jdbcTemplate.queryForObject(
                    "SELECT is_read FROM " + upgradeSchema + ".notifications WHERE message = 'Private unread notice'", Boolean.class);
            assertFalse(privateUnreadFlag);

            // PK uniqueness and ON DELETE CASCADE checks on the upgraded schema.
            Long histId = jdbcTemplate.queryForObject(
                    "SELECT notification_id FROM " + upgradeSchema + ".notifications WHERE message = 'Historical read broadcast'", Long.class);
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".notification_read_receipts (notification_id, user_id) VALUES (?, ?)",
                    histId, ownerId);
            assertThrows(Exception.class, () -> jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".notification_read_receipts (notification_id, user_id) VALUES (?, ?)",
                    histId, ownerId));
            jdbcTemplate.update("DELETE FROM " + upgradeSchema + ".notifications WHERE notification_id = ?", histId);
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM " + upgradeSchema + ".notification_read_receipts", Integer.class));
        } finally {
            jdbcTemplate.execute("DROP SCHEMA " + upgradeSchema + " CASCADE");
        }

        // 3. Full NotificationService + concurrent PostgreSQL 15 transactions using only test-owned rows.
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        boolean[] createdRole = {false};
        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN").orElseGet(() -> {
                createdRole[0] = true;
                return roleRepository.saveAndFlush(new Role("ADMIN", "Admin"));
            });
            User owner = userRepository.saveAndFlush(new User("Owner", "pg-owner-" + suffix + "@example.com", "hash", new HashSet<>()));
            User admin = userRepository.saveAndFlush(new User("Admin", "pg-admin-" + suffix + "@example.com", "hash", new HashSet<>(Set.of(adminRole))));
            User outsider = userRepository.saveAndFlush(new User("Outsider", "pg-outsider-" + suffix + "@example.com", "hash", new HashSet<>()));
            Project project = projectRepository.saveAndFlush(new Project("PG Alpha " + suffix, null, null, owner, "Active"));

            NotificationEntity projectBroadcast = new NotificationEntity();
            projectBroadcast.setProjectId(project.getId());
            projectBroadcast.setType("SYSTEM_ALERT");
            projectBroadcast.setSourceType("SYSTEM_LOGS");
            projectBroadcast.setMessage("PG project broadcast " + suffix);
            projectBroadcast = notificationRepository.saveAndFlush(projectBroadcast);

            NotificationEntity platformBroadcast = new NotificationEntity();
            platformBroadcast.setType("SYSTEM_ALERT");
            platformBroadcast.setSourceType("SYSTEM_LOGS");
            platformBroadcast.setMessage("PG platform broadcast " + suffix);
            platformBroadcast = notificationRepository.saveAndFlush(platformBroadcast);

            NotificationEntity historicalBroadcast = new NotificationEntity();
            historicalBroadcast.setProjectId(project.getId());
            historicalBroadcast.setType("SYSTEM_ALERT");
            historicalBroadcast.setSourceType("SYSTEM_LOGS");
            historicalBroadcast.setMessage("PG historical broadcast " + suffix);
            historicalBroadcast.setRead(true);
            historicalBroadcast = notificationRepository.saveAndFlush(historicalBroadcast);

            NotificationEntity ownerPrivate = new NotificationEntity(owner, null, "PG owner private " + suffix, "DEPLOYMENT_SUCCESS");
            ownerPrivate = notificationRepository.saveAndFlush(ownerPrivate);

            Map<String, Long> created = new HashMap<>();
            created.put("ownerId", owner.getId());
            created.put("adminId", admin.getId());
            created.put("outsiderId", outsider.getId());
            created.put("projectId", project.getId());
            created.put("projectBroadcastId", projectBroadcast.getNotificationId());
            created.put("platformBroadcastId", platformBroadcast.getNotificationId());
            created.put("historicalBroadcastId", historicalBroadcast.getNotificationId());
            created.put("ownerPrivateId", ownerPrivate.getNotificationId());
            created.put("adminRoleId", adminRole.getId());
            return created;
        });

        List<Long> noticeIds = List.of(
                ids.get("projectBroadcastId"),
                ids.get("platformBroadcastId"),
                ids.get("historicalBroadcastId"),
                ids.get("ownerPrivateId")
        );

        try {
            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            User outsider = tx.execute(s -> userRepository.findById(ids.get("outsiderId")).orElseThrow());
            Long projectBroadcastId = ids.get("projectBroadcastId");

            // Check no N+1 on PostgreSQL.
            Statistics stats = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
            stats.clear();
            List<NotificationResponse> ownerList = service.getUserNotifications(owner).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()))
                    .toList();
            assertEquals(4, ownerList.stream().filter(n -> !n.isRead()).count());
            assertTrue(stats.getPrepareStatementCount() <= 4);

            // Concurrent repeated reads by owner and admin on PostgreSQL 15.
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
                    return tx.execute(s -> service.markAsRead(projectBroadcastId, actor));
                }));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            go.countDown();
            for (Future<NotificationResponse> f : futures) {
                assertTrue(f.get(10, TimeUnit.SECONDS).isRead());
            }
            pool.shutdownNow();

            Integer broadcastReceiptCount = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM notification_read_receipts WHERE notification_id = ?",
                    Integer.class, projectBroadcastId);
            assertEquals(2, broadcastReceiptCount);
            assertFalse(notificationRepository.findById(projectBroadcastId).orElseThrow().isRead());

            // Original read_at is preserved on repeated reads.
            Timestamp firstReadAt = jdbcTemplate.queryForObject(
                    "SELECT read_at FROM notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Timestamp.class, projectBroadcastId, owner.getId());
            Thread.sleep(20);
            assertTrue(tx.execute(s -> service.markAsRead(projectBroadcastId, owner)).isRead());
            Timestamp afterRepeatReadAt = jdbcTemplate.queryForObject(
                    "SELECT read_at FROM notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Timestamp.class, projectBroadcastId, owner.getId());
            assertEquals(firstReadAt, afterRepeatReadAt);

            // Outsider forbidden actions write nothing.
            assertThrows(ForbiddenException.class, () -> service.markAsRead(projectBroadcastId, outsider));
            assertThrows(ForbiddenException.class, () -> service.analyzeNotification(projectBroadcastId, outsider));
            assertEquals(2, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM notification_read_receipts WHERE notification_id = ?",
                    Integer.class, projectBroadcastId));

            // Reanalysis preserves read state per viewer and leaves shared notifications.is_read intact.
            assertTrue(service.analyzeNotification(projectBroadcastId, owner).isRead());
            assertFalse(service.analyzeNotification(ids.get("historicalBroadcastId"), owner).isRead());
            assertTrue(notificationRepository.findById(ids.get("historicalBroadcastId")).orElseThrow().isRead());

            // Owner markAllAsRead does not affect admin's unread state on platform/historical broadcasts.
            tx.executeWithoutResult(s -> service.markAllAsRead(owner));
            assertEquals(0, service.getUserNotifications(owner).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()) && !n.isRead()).count());
            Map<Long, Boolean> adminRead = service.getUserNotifications(admin).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()))
                    .collect(Collectors.toMap(NotificationResponse::getNotificationId, NotificationResponse::isRead));
            assertTrue(adminRead.get(projectBroadcastId));
            assertFalse(adminRead.get(ids.get("platformBroadcastId")));
            assertFalse(adminRead.get(ids.get("historicalBroadcastId")));
            assertTrue(notificationRepository.findById(ids.get("ownerPrivateId")).orElseThrow().isRead());

            // ON DELETE CASCADE on user removal.
            tx.executeWithoutResult(s -> userRepository.deleteById(ids.get("adminId")));
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Integer.class, projectBroadcastId, ids.get("adminId")));
        } finally {
            deleteCreatedResources(
                    tx,
                    noticeIds,
                    List.of(ids.get("projectId")),
                    List.of(ids.get("ownerId"), ids.get("adminId"), ids.get("outsiderId")),
                    createdRole[0] ? ids.get("adminRoleId") : null);
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void projectScopedMarkAllAndConcurrentReanalysisWorkOnPostgres15() throws Exception {
        String suffix = uniqueSuffix();
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        boolean[] createdRole = {false};

        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN").orElseGet(() -> {
                createdRole[0] = true;
                return roleRepository.saveAndFlush(new Role("ADMIN", "Admin"));
            });
            User owner = userRepository.saveAndFlush(new User("Owner", "pg-scope-owner-" + suffix + "@example.com", "hash", new HashSet<>()));
            User admin = userRepository.saveAndFlush(new User("Admin", "pg-scope-admin-" + suffix + "@example.com", "hash", new HashSet<>(Set.of(adminRole))));
            User other = userRepository.saveAndFlush(new User("Other", "pg-scope-other-" + suffix + "@example.com", "hash", new HashSet<>()));
            Project alpha = projectRepository.saveAndFlush(new Project("PG Alpha " + suffix, null, null, owner, "Active"));
            Project beta = projectRepository.saveAndFlush(new Project("PG Beta " + suffix, null, null, owner, "Active"));
            Project gamma = projectRepository.saveAndFlush(new Project("PG Gamma " + suffix, null, null, other, "Active"));

            NotificationEntity alphaPrivate = new NotificationEntity(owner, null, "Alpha private " + suffix, "DEPLOYMENT_FAILED");
            alphaPrivate.setProjectId(alpha.getId());
            alphaPrivate.setSourceType("DEPLOYMENT");
            alphaPrivate = notificationRepository.saveAndFlush(alphaPrivate);

            NotificationEntity alphaBroadcast = new NotificationEntity();
            alphaBroadcast.setProjectId(alpha.getId());
            alphaBroadcast.setType("SYSTEM_ALERT");
            alphaBroadcast.setSourceType("SYSTEM_LOGS");
            alphaBroadcast.setMessage("Alpha broadcast " + suffix);
            alphaBroadcast = notificationRepository.saveAndFlush(alphaBroadcast);

            NotificationEntity betaPrivate = new NotificationEntity(owner, null, "Beta private " + suffix, "DEPLOYMENT_FAILED");
            betaPrivate.setProjectId(beta.getId());
            betaPrivate.setSourceType("DEPLOYMENT");
            betaPrivate = notificationRepository.saveAndFlush(betaPrivate);

            NotificationEntity betaBroadcast = new NotificationEntity();
            betaBroadcast.setProjectId(beta.getId());
            betaBroadcast.setType("SYSTEM_ALERT");
            betaBroadcast.setSourceType("SYSTEM_LOGS");
            betaBroadcast.setMessage("Beta broadcast " + suffix);
            betaBroadcast = notificationRepository.saveAndFlush(betaBroadcast);

            NotificationEntity globalBroadcast = new NotificationEntity();
            globalBroadcast.setType("SYSTEM_ALERT");
            globalBroadcast.setSourceType("SYSTEM_LOGS");
            globalBroadcast.setMessage("Global broadcast " + suffix);
            globalBroadcast = notificationRepository.saveAndFlush(globalBroadcast);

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
            created.put("adminRoleId", adminRole.getId());
            return created;
        });

        List<Long> noticeIds = List.of(
                ids.get("alphaPrivateId"),
                ids.get("alphaBroadcastId"),
                ids.get("betaPrivateId"),
                ids.get("betaBroadcastId"),
                ids.get("globalBroadcastId")
        );

        try {
            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            Long alphaId = ids.get("alphaId");
            Long betaId = ids.get("betaId");
            Long gammaId = ids.get("gammaId");
            Long betaPrivateId = ids.get("betaPrivateId");

            assertThrows(ForbiddenException.class, () -> service.getUserNotifications(owner, gammaId));
            assertThrows(ForbiddenException.class, () -> service.markAllAsRead(owner, gammaId));
            assertThrows(IllegalArgumentException.class, () -> service.markAllAsRead(owner, 0L));

            // Mark Alpha + global read for owner; Beta stays unread for owner and all broadcasts stay unread for admin.
            tx.executeWithoutResult(s -> service.markAllAsRead(owner, alphaId));
            assertEquals(0, service.getUserNotifications(owner, alphaId).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()) && !n.isRead()).count());

            Map<Long, Boolean> betaReads = service.getUserNotifications(owner, betaId).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()))
                    .collect(Collectors.toMap(NotificationResponse::getNotificationId, NotificationResponse::isRead));
            assertFalse(betaReads.get(betaPrivateId));
            assertFalse(betaReads.get(ids.get("betaBroadcastId")));
            assertTrue(betaReads.get(ids.get("globalBroadcastId")));

            Map<Long, Boolean> adminReads = service.getUserNotifications(admin, null).stream()
                    .filter(n -> noticeIds.contains(n.getNotificationId()))
                    .collect(Collectors.toMap(NotificationResponse::getNotificationId, NotificationResponse::isRead));
            assertFalse(adminReads.get(ids.get("alphaBroadcastId")));
            assertFalse(adminReads.get(ids.get("betaBroadcastId")));
            assertFalse(adminReads.get(ids.get("globalBroadcastId")));

            // Concurrent AI reanalysis + markAsRead on Beta private notice preserves both AI explanation and is_read = true.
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
            NotificationEntity persisted = notificationRepository.findById(betaPrivateId).orElseThrow();
            assertTrue(persisted.isRead());
            assertNotNull(persisted.getAiExplanation());
        } finally {
            deleteCreatedResources(
                    tx,
                    noticeIds,
                    List.of(ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId")),
                    List.of(ids.get("ownerId"), ids.get("adminId"), ids.get("otherId")),
                    createdRole[0] ? ids.get("adminRoleId") : null);
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void feedPaginationSearchGroupingSummaryAndV37ToV38UpgradeWorkOnPostgres15() throws Exception {
        String baseUrl = System.getenv("OPSPILOT_TEST_PG_URL");
        String dbUser = System.getenv().getOrDefault("OPSPILOT_TEST_PG_USER", "postgres");
        String dbPassword = System.getenv().getOrDefault("OPSPILOT_TEST_PG_PASSWORD", "postgres");
        String suffix = uniqueSuffix();

        // 1. Verify V37 -> V38 upgrade inside a uniquely named schema with existing rows & receipts.
        String upgradeSchema = "v37_upgrade_" + suffix;
        jdbcTemplate.execute("CREATE SCHEMA " + upgradeSchema);
        try {
            Flyway.configure()
                    .dataSource(baseUrl, dbUser, dbPassword)
                    .schemas(upgradeSchema)
                    .defaultSchema(upgradeSchema)
                    .locations("classpath:db/migration")
                    .target("37")
                    .load()
                    .migrate();
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".users (name, email, password_hash, is_active, email_verified) VALUES ('U', ?, 'h', TRUE, TRUE)",
                    "v37-" + suffix + "@example.com");
            Long uid = jdbcTemplate.queryForObject(
                    "SELECT id FROM " + upgradeSchema + ".users WHERE email = ?", Long.class, "v37-" + suffix + "@example.com");
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".projects (project_name, slug, environment, owner_id, status) VALUES ('Up', ?, 'dev', ?, 'Active')",
                    "up-" + suffix, uid);
            Long pid = jdbcTemplate.queryForObject(
                    "SELECT id FROM " + upgradeSchema + ".projects WHERE slug = ?", Long.class, "up-" + suffix);
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".notifications (user_id, project_id, message, type, is_read) VALUES (NULL, ?, 'Keep me', 'SYSTEM_ALERT', FALSE)",
                    pid);
            Long nid = jdbcTemplate.queryForObject(
                    "SELECT notification_id FROM " + upgradeSchema + ".notifications WHERE message = 'Keep me'", Long.class);
            jdbcTemplate.update(
                    "INSERT INTO " + upgradeSchema + ".notification_read_receipts (notification_id, user_id) VALUES (?, ?)",
                    nid, uid);

            Flyway.configure()
                    .dataSource(baseUrl, dbUser, dbPassword)
                    .schemas(upgradeSchema)
                    .defaultSchema(upgradeSchema)
                    .locations("classpath:db/migration")
                    .load()
                    .migrate();

            assertEquals(1, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM " + upgradeSchema + ".notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Integer.class, nid, uid));
            assertEquals(2, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM pg_indexes WHERE schemaname = ? " +
                            "AND indexname IN ('idx_notifications_created_id', 'idx_notifications_project_incident_created_id')",
                    Integer.class, upgradeSchema));
        } finally {
            jdbcTemplate.execute("DROP SCHEMA " + upgradeSchema + " CASCADE");
        }

        // 2. Full feed/search/grouping/summary/concurrency tests with strict created-ID cleanup.
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        boolean[] createdDevopsRole = {false};
        boolean[] createdAdminRole = {false};
        List<Long> noticeIds = new ArrayList<>();
        Long[] incidentIdHolder = {null};
        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN").orElseGet(() -> {
                createdAdminRole[0] = true;
                return roleRepository.saveAndFlush(new Role("ADMIN", "Admin"));
            });
            Role devopsRole = roleRepository.findByRoleName("DEVOPS").orElseGet(() -> {
                createdDevopsRole[0] = true;
                return roleRepository.saveAndFlush(new Role("DEVOPS", "DevOps"));
            });
            User owner = userRepository.saveAndFlush(new User("Owner", "pg2a-owner-" + suffix + "@example.com", "h", new HashSet<>()));
            User noProj = userRepository.saveAndFlush(new User("NoProj", "pg2a-noproj-" + suffix + "@example.com", "h", new HashSet<>()));
            User devops = userRepository.saveAndFlush(new User("DevOps", "pg2a-devops-" + suffix + "@example.com", "h", new HashSet<>(Set.of(devopsRole))));
            User admin = userRepository.saveAndFlush(new User("Admin", "pg2a-admin-" + suffix + "@example.com", "h", new HashSet<>(Set.of(adminRole))));
            User other = userRepository.saveAndFlush(new User("Other", "pg2a-other-" + suffix + "@example.com", "h", new HashSet<>()));
            Project alpha = projectRepository.saveAndFlush(new Project("PG2A Alpha " + suffix, null, null, owner, "Active"));
            Project beta = projectRepository.saveAndFlush(new Project("PG2A Beta " + suffix, null, null, other, "Active"));

            Long incidentId = jdbcTemplate.queryForObject(
                    "INSERT INTO incidents (title, severity, status, project_id, created_at) " +
                            "VALUES (?, 'HIGH', 'OPEN', ?, TIMESTAMP '2026-12-28 11:00:00') RETURNING id",
                    Long.class, "PG2A Inc " + suffix, alpha.getId());
            incidentIdHolder[0] = incidentId;

            java.time.LocalDateTime tie = java.time.LocalDateTime.of(2026, 12, 28, 12, 0, 0, 123456000);
            for (int i = 0; i < 6; i++) {
                NotificationEntity n = new NotificationEntity();
                n.setProjectId(alpha.getId());
                n.setIncidentId((i == 0 || i == 4) ? incidentId : null);
                n.setSourceType(i == 2 ? "GITLAB_CI" : "KUBERNETES");
                n.setType(i == 1 ? "PIPELINE_AI_DIAGNOSIS" : "SYSTEM_ALERT");
                n.setTitle(i == 5 ? "Deep title " + suffix : "Tie " + i + " " + suffix);
                n.setMessage(i == 4 ? "Deep 100%_msg " + suffix : "Body " + i + " " + suffix);
                n.setAiExplanation(i == 1 ? "Root explain " + suffix : null);
                n.setAiRemediation(i == 3 ? "Fix remedy " + suffix : null);
                n.setCreatedAt(tie);
                n = notificationRepository.saveAndFlush(n);
                noticeIds.add(n.getNotificationId());
            }
            NotificationEntity otherPrivate = new NotificationEntity(other, null, "Beta private " + suffix, "DEPLOYMENT_FAILED");
            otherPrivate.setProjectId(beta.getId());
            otherPrivate.setSourceType("DEPLOYMENT");
            otherPrivate.setCreatedAt(tie.minusMinutes(1));
            otherPrivate = notificationRepository.saveAndFlush(otherPrivate);
            noticeIds.add(otherPrivate.getNotificationId());

            NotificationEntity globalNotice = new NotificationEntity();
            globalNotice.setSourceType("BLACKBOX");
            globalNotice.setType("SYSTEM_ALERT");
            globalNotice.setMessage("Global " + suffix);
            globalNotice.setCreatedAt(tie.minusMinutes(2));
            globalNotice = notificationRepository.saveAndFlush(globalNotice);
            noticeIds.add(globalNotice.getNotificationId());

            Map<String, Long> out = new HashMap<>();
            out.put("ownerId", owner.getId());
            out.put("noProjId", noProj.getId());
            out.put("devopsId", devops.getId());
            out.put("adminId", admin.getId());
            out.put("otherId", other.getId());
            out.put("alphaId", alpha.getId());
            out.put("betaId", beta.getId());
            out.put("otherPrivateId", otherPrivate.getNotificationId());
            out.put("globalId", globalNotice.getNotificationId());
            out.put("adminRoleId", adminRole.getId());
            out.put("devopsRoleId", devopsRole.getId());
            return out;
        });

        try {
            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User noProj = tx.execute(s -> userRepository.findById(ids.get("noProjId")).orElseThrow());
            User devops = tx.execute(s -> userRepository.findById(ids.get("devopsId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            Long alphaId = ids.get("alphaId");
            Long betaId = ids.get("betaId");
            Long incId = incidentIdHolder[0];

            // Mark newest row of multi-page incident read; older row stays unread -> groupHasUnread must be true.
            tx.executeWithoutResult(s -> service.markAsRead(noticeIds.get(4), owner));

            // Walk all pages of owner's Alpha + global feed with limit=2, inserting a brand-new row mid-pagination.
            List<Long> walked = new ArrayList<>();
            String cursor = null;
            int pageNum = 0;
            Long midInsertedId = null;
            do {
                NotificationFeedResponse page = service.getNotificationFeed(owner, alphaId, cursor, 2, false, null, suffix, false);
                page.getItems().forEach(item -> walked.add(item.getNotificationId()));
                if (pageNum == 0) {
                    midInsertedId = tx.execute(s -> {
                        NotificationEntity newer = new NotificationEntity();
                        newer.setProjectId(alphaId);
                        newer.setSourceType("DOCKER");
                        newer.setType("SYSTEM_ALERT");
                        newer.setMessage("Mid arrival " + suffix);
                        newer.setCreatedAt(java.time.LocalDateTime.of(2026, 12, 28, 12, 5, 0));
                        return notificationRepository.saveAndFlush(newer).getNotificationId();
                    });
                    noticeIds.add(midInsertedId);
                }
                cursor = page.getNextCursor();
                pageNum++;
            } while (cursor != null);
            assertEquals(7, walked.size());
            assertEquals(7, new HashSet<>(walked).size());
            assertFalse(walked.contains(midInsertedId), "Mid-pagination newer arrival must not shift or duplicate later pages");

            // Deep search across all 5 fields + literal % and _ escaping.
            assertEquals(1, service.getNotificationFeed(owner, null, null, 25, false, null, "100%_msg " + suffix, false).getItems().size());
            assertEquals(1, service.getNotificationFeed(owner, null, null, 25, false, null, "Deep title " + suffix, false).getItems().size());
            assertEquals(1, service.getNotificationFeed(owner, null, null, 25, false, null, "Root explain " + suffix, false).getItems().size());
            assertEquals(1, service.getNotificationFeed(owner, null, null, 25, false, null, "Fix remedy " + suffix, false).getItems().size());
            assertEquals(1, service.getNotificationFeed(owner, null, null, 25, false, null, "GITLAB_CI", false).getItems().stream()
                    .filter(i -> noticeIds.contains(i.getNotificationId())).count());

            // Multi-page grouped feed deduplicates incident and preserves groupCount=2 & groupHasUnread=true.
            List<NotificationItemDto> grouped = new ArrayList<>();
            cursor = null;
            do {
                NotificationFeedResponse page = service.getNotificationFeed(owner, alphaId, cursor, 2, false, null, suffix, true);
                grouped.addAll(page.getItems());
                cursor = page.getNextCursor();
            } while (cursor != null);
            List<NotificationItemDto> incEntries = grouped.stream().filter(i -> incId.equals(i.getIncidentId())).toList();
            assertEquals(1, incEntries.size());
            assertEquals(2L, incEntries.get(0).getGroupCount());
            assertTrue(incEntries.get(0).isGroupHasUnread());
            assertEquals(2, service.getIncidentGroupNotifications(owner, alphaId, incId, null, 25, false, null, null).getItems().size());

            // Summary accuracy (for Alpha + global scope, owner has 8 notices: 6 initial + 1 global + 1 mid-arrival).
            NotificationSummaryResponse summary = service.getNotificationSummary(owner, alphaId);
            assertEquals(8L, summary.getTotalCount());
            assertEquals(7L, summary.getUnreadCount());
            assertEquals(2L, summary.getUnreadAiCount());
            assertNotNull(summary.getLatestUnreadAiAlert());
            assertEquals(5L, summary.getToolCounts().get("kubernetes"));
            assertEquals(1L, summary.getToolCounts().get("cicd"));
            assertEquals(1L, summary.getToolCounts().get("docker"));
            assertEquals(1L, summary.getToolCounts().get("blackbox"));

            // Zero-project user sees only global broadcast; DEVOPS and ADMIN see Alpha + global, NOT other's private Beta notice.
            assertEquals(List.of(ids.get("globalId")),
                    service.getNotificationFeed(noProj, null, null, 25, false, null, suffix, false).getItems().stream()
                            .map(NotificationItemDto::getNotificationId).toList());
            assertTrue(service.getNotificationFeed(devops, null, null, 25, false, null, suffix, false).getItems().stream()
                    .noneMatch(i -> i.getNotificationId().equals(ids.get("otherPrivateId"))));
            assertTrue(service.getNotificationFeed(admin, null, null, 25, false, null, suffix, false).getItems().stream()
                    .noneMatch(i -> i.getNotificationId().equals(ids.get("otherPrivateId"))));
            assertThrows(ForbiddenException.class, () -> service.getIncidentGroupNotifications(owner, betaId, incId, null, 25, false, null, null));

            // Concurrent markAllAsRead + post-bulk arrival + AI reanalysis on owner's scope.
            Long latestBeforeBulk = jdbcTemplate.queryForObject(
                    "SELECT COALESCE(MAX(notification_id), 0) FROM notifications", Long.class);
            Long[] arrivalAfterBulk = {null};
            ExecutorService pool = Executors.newFixedThreadPool(2);
            Future<?> bulkFuture = pool.submit(() -> tx.executeWithoutResult(s -> service.markAllAsRead(owner, alphaId)));
            Future<NotificationResponse> analyzeFuture = pool.submit(() -> service.analyzeNotification(noticeIds.get(0), owner));
            bulkFuture.get(10, TimeUnit.SECONDS);
            NotificationResponse analyzed = analyzeFuture.get(10, TimeUnit.SECONDS);
            pool.shutdownNow();
            assertNotNull(analyzed.getAiExplanation());

            arrivalAfterBulk[0] = tx.execute(s -> {
                NotificationEntity fresh = new NotificationEntity();
                fresh.setProjectId(alphaId);
                fresh.setSourceType("SYSTEM_LOGS");
                fresh.setType("SYSTEM_ALERT");
                fresh.setMessage("Post-bulk arrival " + suffix);
                return notificationRepository.saveAndFlush(fresh).getNotificationId();
            });
            noticeIds.add(arrivalAfterBulk[0]);
            assertTrue(arrivalAfterBulk[0] > latestBeforeBulk);
            assertEquals(1L, service.getNotificationSummary(owner, alphaId).getUnreadCount());
            // Admin's unread count is untouched by owner's markAllAsRead.
            assertTrue(service.getNotificationSummary(admin, alphaId).getUnreadCount() >= 8L);

            // Legacy getUserNotifications remains accurate and scoped.
            List<NotificationResponse> legacyAlpha = service.getUserNotifications(owner, alphaId);
            assertEquals(9, legacyAlpha.size());
            assertEquals(1L, legacyAlpha.stream().filter(n -> !n.isRead()).count());
        } finally {
            if (incidentIdHolder[0] != null) {
                jdbcTemplate.update("DELETE FROM incidents WHERE id = ?", incidentIdHolder[0]);
            }
            deleteCreatedResources(
                    tx,
                    noticeIds,
                    List.of(ids.get("alphaId"), ids.get("betaId")),
                    List.of(ids.get("ownerId"), ids.get("noProjId"), ids.get("devopsId"), ids.get("adminId"), ids.get("otherId")),
                    createdAdminRole[0] ? ids.get("adminRoleId") : null);
            if (createdDevopsRole[0]) {
                roleRepository.findById(ids.get("devopsRoleId")).ifPresent(roleRepository::delete);
            }
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void markAllAsReadUsesTrueMvccSnapshotNotMaxIdForPrivateAndBroadcasts() throws Exception {
        String url = System.getenv("OPSPILOT_TEST_PG_URL");
        String dbUser = System.getenv().getOrDefault("OPSPILOT_TEST_PG_USER", "postgres");
        String dbPassword = System.getenv().getOrDefault("OPSPILOT_TEST_PG_PASSWORD", "postgres");
        String suffix = uniqueSuffix();
        NotificationService service = buildService();
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        boolean[] createdRole = {false};
        List<Long> noticeIds = new ArrayList<>();

        Map<String, Long> ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN").orElseGet(() -> {
                createdRole[0] = true;
                return roleRepository.saveAndFlush(new Role("ADMIN", "Admin"));
            });
            User owner = userRepository.saveAndFlush(new User("Owner", "snap-owner-" + suffix + "@example.com", "h", new HashSet<>()));
            User admin = userRepository.saveAndFlush(new User("Admin", "snap-admin-" + suffix + "@example.com", "h", new HashSet<>(Set.of(adminRole))));
            Project alpha = projectRepository.saveAndFlush(new Project("Snap Alpha " + suffix, null, null, owner, "Active"));
            Project beta = projectRepository.saveAndFlush(new Project("Snap Beta " + suffix, null, null, owner, "Active"));
            NotificationEntity anchor = new NotificationEntity(owner, null, "Snap anchor " + suffix, "SYSTEM_ALERT");
            anchor.setProjectId(alpha.getId());
            anchor = notificationRepository.saveAndFlush(anchor);
            NotificationEntity existingBroadcast = new NotificationEntity();
            existingBroadcast.setProjectId(alpha.getId());
            existingBroadcast.setType("SYSTEM_ALERT");
            existingBroadcast.setMessage("Snap existing bc " + suffix);
            existingBroadcast = notificationRepository.saveAndFlush(existingBroadcast);
            NotificationEntity betaPrivate = new NotificationEntity(owner, null, "Snap beta priv " + suffix, "SYSTEM_ALERT");
            betaPrivate.setProjectId(beta.getId());
            betaPrivate = notificationRepository.saveAndFlush(betaPrivate);
            return Map.of(
                    "ownerId", owner.getId(),
                    "adminId", admin.getId(),
                    "alphaId", alpha.getId(),
                    "betaId", beta.getId(),
                    "anchorId", anchor.getNotificationId(),
                    "existingBroadcastId", existingBroadcast.getNotificationId(),
                    "betaPrivateId", betaPrivate.getNotificationId(),
                    "adminRoleId", adminRole.getId()
            );
        });
        noticeIds.add(ids.get("anchorId"));
        noticeIds.add(ids.get("existingBroadcastId"));
        noticeIds.add(ids.get("betaPrivateId"));

        try (java.sql.Connection connLock = java.sql.DriverManager.getConnection(url, dbUser, dbPassword);
             java.sql.Connection connLower = java.sql.DriverManager.getConnection(url, dbUser, dbPassword);
             java.sql.Connection connHigher = java.sql.DriverManager.getConnection(url, dbUser, dbPassword)) {
            connLock.setAutoCommit(false);
            connLower.setAutoCommit(false);
            connHigher.setAutoCommit(true);

            User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
            User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
            Long alphaId = ids.get("alphaId");
            Long anchorId = ids.get("anchorId");

            // 1. Seed an existing broadcast receipt so we verify original read_at is preserved.
            tx.executeWithoutResult(s -> service.markAsRead(ids.get("existingBroadcastId"), admin));
            Timestamp adminOriginalReadAt = jdbcTemplate.queryForObject(
                    "SELECT read_at FROM notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Timestamp.class, ids.get("existingBroadcastId"), admin.getId());

            // 2. Hold a row lock on the private anchor row so markAllAsRead blocks mid-operation.
            try (java.sql.PreparedStatement ps = connLock.prepareStatement(
                    "SELECT notification_id FROM notifications WHERE notification_id = ? FOR UPDATE")) {
                ps.setLong(1, anchorId);
                try (java.sql.ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next());
                }
            }

            // 3. Allocate lower IDs (one private, one broadcast) in an uncommitted transaction.
            long lowerPrivateId;
            long lowerBroadcastId;
            try (java.sql.PreparedStatement ps = connLower.prepareStatement(
                    "INSERT INTO notifications (user_id, project_id, message, type, is_read, created_at) " +
                            "VALUES (?, ?, ?, 'SYSTEM_ALERT', FALSE, NOW()) RETURNING notification_id")) {
                ps.setLong(1, owner.getId());
                ps.setLong(2, alphaId);
                ps.setString(3, "Lower uncommitted private " + suffix);
                try (java.sql.ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next());
                    lowerPrivateId = rs.getLong(1);
                }
            }
            try (java.sql.PreparedStatement ps = connLower.prepareStatement(
                    "INSERT INTO notifications (user_id, project_id, message, type, is_read, created_at) " +
                            "VALUES (NULL, ?, ?, 'SYSTEM_ALERT', FALSE, NOW()) RETURNING notification_id")) {
                ps.setLong(1, alphaId);
                ps.setString(2, "Lower uncommitted broadcast " + suffix);
                try (java.sql.ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next());
                    lowerBroadcastId = rs.getLong(1);
                }
            }
            noticeIds.add(lowerPrivateId);
            noticeIds.add(lowerBroadcastId);

            // 4. Allocate and COMMIT higher IDs (one private, one broadcast) while lower stays uncommitted.
            long higherPrivateId;
            long higherBroadcastId;
            try (java.sql.PreparedStatement ps = connHigher.prepareStatement(
                    "INSERT INTO notifications (user_id, project_id, message, type, is_read, created_at) " +
                            "VALUES (?, ?, ?, 'SYSTEM_ALERT', FALSE, NOW()) RETURNING notification_id")) {
                ps.setLong(1, owner.getId());
                ps.setLong(2, alphaId);
                ps.setString(3, "Higher committed private " + suffix);
                try (java.sql.ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next());
                    higherPrivateId = rs.getLong(1);
                }
            }
            try (java.sql.PreparedStatement ps = connHigher.prepareStatement(
                    "INSERT INTO notifications (user_id, project_id, message, type, is_read, created_at) " +
                            "VALUES (NULL, ?, ?, 'SYSTEM_ALERT', FALSE, NOW()) RETURNING notification_id")) {
                ps.setLong(1, alphaId);
                ps.setString(2, "Higher committed broadcast " + suffix);
                try (java.sql.ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next());
                    higherBroadcastId = rs.getLong(1);
                }
            }
            noticeIds.add(higherPrivateId);
            noticeIds.add(higherBroadcastId);
            assertTrue(lowerPrivateId < higherPrivateId);
            assertTrue(lowerBroadcastId < higherBroadcastId);

            // 5. Start markAllAsRead on a worker thread and wait until PostgreSQL confirms it is blocked on anchor's lock.
            ExecutorService pool = Executors.newFixedThreadPool(4);
            Future<?> bulkFuture = pool.submit(() -> tx.executeWithoutResult(s -> service.markAllAsRead(owner, alphaId)));

            long deadline = System.currentTimeMillis() + 5000;
            boolean waitingOnLock = false;
            while (System.currentTimeMillis() < deadline) {
                Integer waiters = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() " +
                                "AND wait_event_type = 'Lock' AND state = 'active' AND pid <> pg_backend_pid()",
                        Integer.class);
                if (waiters != null && waiters > 0) {
                    waitingOnLock = true;
                    break;
                }
                Thread.sleep(15);
            }
            assertTrue(waitingOnLock, "markAllAsRead must reach its update statement and block on anchor row lock");

            // 6. Commit the lower-ID uncommitted rows STRICTLY DURING markAllAsRead execution, then release the lock.
            connLower.commit();
            connLock.commit();
            bulkFuture.get(10, TimeUnit.SECONDS);

            // 7. Snapshot semantics assertions: anchor and higher committed rows are READ; late-committing lower rows stay UNREAD!
            assertTrue(notificationRepository.findById(anchorId).orElseThrow().isRead());
            assertTrue(notificationRepository.findById(higherPrivateId).orElseThrow().isRead());
            assertTrue(receiptRepository.existsByNotificationIdAndUserId(higherBroadcastId, owner.getId()));
            assertFalse(notificationRepository.findById(ids.get("betaPrivateId")).orElseThrow().isRead(),
                    "Beta must remain untouched by Alpha markAllAsRead");
            assertFalse(notificationRepository.findById(lowerPrivateId).orElseThrow().isRead(),
                    "Late-committing lower-ID private notice MUST remain unread");
            assertFalse(receiptRepository.existsByNotificationIdAndUserId(lowerBroadcastId, owner.getId()),
                    "Late-committing lower-ID broadcast MUST NOT receive a read receipt");

            // 8. Admin's original read_at timestamp is untouched.
            Timestamp adminAfterReadAt = jdbcTemplate.queryForObject(
                    "SELECT read_at FROM notification_read_receipts WHERE notification_id = ? AND user_id = ?",
                    Timestamp.class, ids.get("existingBroadcastId"), admin.getId());
            assertEquals(adminOriginalReadAt, adminAfterReadAt);

            // 9. Concurrent markAllAsRead + markAllAsRead + markAsRead + analyzeNotification produces ZERO transaction errors.
            CountDownLatch ready = new CountDownLatch(4);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<?>> raceFutures = List.of(
                    pool.submit(() -> { ready.countDown(); go.await(); tx.executeWithoutResult(s -> service.markAllAsRead(owner, alphaId)); return null; }),
                    pool.submit(() -> { ready.countDown(); go.await(); tx.executeWithoutResult(s -> service.markAllAsRead(admin, alphaId)); return null; }),
                    pool.submit(() -> { ready.countDown(); go.await(); return tx.execute(s -> service.markAsRead(lowerPrivateId, owner)); }),
                    pool.submit(() -> { ready.countDown(); go.await(); return service.analyzeNotification(lowerPrivateId, owner); })
            );
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            go.countDown();
            for (Future<?> f : raceFutures) {
                f.get(10, TimeUnit.SECONDS);
            }
            pool.shutdownNow();
            NotificationEntity afterRace = notificationRepository.findById(lowerPrivateId).orElseThrow();
            assertTrue(afterRace.isRead());
            assertNotNull(afterRace.getAiExplanation());
        } finally {
            deleteCreatedResources(
                    tx,
                    noticeIds,
                    List.of(ids.get("alphaId"), ids.get("betaId")),
                    List.of(ids.get("ownerId"), ids.get("adminId")),
                    createdRole[0] ? ids.get("adminRoleId") : null);
        }
    }
}

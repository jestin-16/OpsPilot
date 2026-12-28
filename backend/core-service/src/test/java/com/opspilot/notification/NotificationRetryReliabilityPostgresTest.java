package com.opspilot.notification;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.NotificationDeliveryClaimRepository;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Runs against PostgreSQL 15 when OPSPILOT_TEST_PG_URL is set.
 * Every destructive operation, migration, and benchmark executes inside a uniquely
 * generated schema that is unconditionally dropped on exit (even on assertion failure),
 * ensuring unrelated schemas, tables, rows, and indexes can never be affected.
 */
@EnabledIfEnvironmentVariable(named = "OPSPILOT_TEST_PG_URL", matches = ".+")
@DataJpaTest(properties = {
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.locations=classpath:db/migration",
        "spring.flyway.create-schemas=true",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class NotificationRetryReliabilityPostgresTest {

    private static final String TEST_SCHEMA = validateSchemaName("opspilot_retry_ctx_" + uniqueSuffix());
    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-28T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);
    private static final LocalDateTime NOW = LocalDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.UTC);

    @DynamicPropertySource
    static void registerDataSource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("OPSPILOT_TEST_PG_URL"));
        registry.add("spring.datasource.username", NotificationRetryReliabilityPostgresTest::dbUser);
        registry.add("spring.datasource.password", NotificationRetryReliabilityPostgresTest::dbPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.datasource.hikari.data-source-properties.currentSchema", () -> TEST_SCHEMA);
        registry.add("spring.flyway.schemas", () -> TEST_SCHEMA);
        registry.add("spring.flyway.default-schema", () -> TEST_SCHEMA);
        registry.add("spring.jpa.properties.hibernate.default_schema", () -> TEST_SCHEMA);
    }

    @AfterAll
    static void cleanupContextSchema() {
        if (System.getenv("OPSPILOT_TEST_PG_URL") != null && !System.getenv("OPSPILOT_TEST_PG_URL").isBlank()) {
            dropSchemaQuietly(TEST_SCHEMA);
        }
    }

    @Autowired private JdbcTemplate contextJdbc;
    @Autowired private NotificationPolicyRepository policyRepository;
    @Autowired private NotificationDeliveryRepository deliveryRepository;

    private static String baseUrl() {
        return System.getenv("OPSPILOT_TEST_PG_URL");
    }

    private static String dbUser() {
        return System.getenv().getOrDefault("OPSPILOT_TEST_PG_USER", "postgres");
    }

    private static String dbPassword() {
        return System.getenv().getOrDefault("OPSPILOT_TEST_PG_PASSWORD", "postgres");
    }

    private static String uniqueSuffix() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    private static String validateSchemaName(String schema) {
        if (schema == null || !schema.matches("^[a-z0-9_]+$")) {
            throw new IllegalArgumentException("Invalid isolated schema identifier");
        }
        return schema;
    }

    private static Connection openAdminConnection() throws Exception {
        return DriverManager.getConnection(baseUrl(), dbUser(), dbPassword());
    }

    private static void dropSchemaQuietly(String schema) {
        String safe = validateSchemaName(schema);
        try (Connection conn = openAdminConnection(); Statement stmt = conn.createStatement()) {
            stmt.execute("DROP SCHEMA IF EXISTS \"" + safe + "\" CASCADE");
        } catch (Exception e) {
            throw new IllegalStateException("Failed to drop isolated test schema " + safe, e);
        }
    }

    private static boolean schemaExists(String schema) throws Exception {
        try (Connection conn = openAdminConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT 1 FROM pg_namespace WHERE nspname = ?")) {
            ps.setString(1, schema);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        }
    }

    private static JdbcTemplate schemaJdbc(String schema) {
        String safe = validateSchemaName(schema);
        Properties props = new Properties();
        props.setProperty("currentSchema", safe);
        DriverManagerDataSource ds = new DriverManagerDataSource(baseUrl(), dbUser(), dbPassword());
        ds.setDriverClassName("org.postgresql.Driver");
        ds.setConnectionProperties(props);
        return new JdbcTemplate(ds);
    }

    private record IsolatedSchema(
            String name,
            JdbcTemplate jdbc,
            NamedParameterJdbcTemplate namedJdbc,
            NotificationDeliveryClaimRepository claimRepo,
            TransactionTemplate txTemplate) {}

    @FunctionalInterface
    private interface SchemaAction {
        void run(IsolatedSchema schema) throws Exception;
    }

    private void withIsolatedSchema(String prefix, String targetFlywayVersion, SchemaAction action) throws Exception {
        String schema = validateSchemaName(prefix + "_" + uniqueSuffix());
        try (Connection conn = openAdminConnection(); Statement stmt = conn.createStatement()) {
            stmt.execute("CREATE SCHEMA \"" + schema + "\"");
        }
        try {
            Flyway.configure()
                    .dataSource(baseUrl(), dbUser(), dbPassword())
                    .schemas(schema)
                    .defaultSchema(schema)
                    .locations("classpath:db/migration")
                    .target(targetFlywayVersion == null ? "latest" : targetFlywayVersion)
                    .load()
                    .migrate();
            JdbcTemplate jdbc = schemaJdbc(schema);
            DataSourceTransactionManager txManager = new DataSourceTransactionManager(jdbc.getDataSource());
            IsolatedSchema isolated = new IsolatedSchema(
                    schema,
                    jdbc,
                    new NamedParameterJdbcTemplate(jdbc),
                    new NotificationDeliveryClaimRepository(new NamedParameterJdbcTemplate(jdbc)),
                    new TransactionTemplate(txManager));
            action.run(isolated);
        } finally {
            dropSchemaQuietly(schema);
        }
    }

    private static Long insertPolicy(JdbcTemplate jdbc, Long projectId, boolean enabled, String channels,
                                     String eventType, String minimumSeverity, int cooldown) {
        return jdbc.queryForObject("""
                INSERT INTO notification_policies (project_id, enabled, selected_channels, event_type, minimum_severity, cooldown)
                VALUES (?, ?, ?, ?, ?, ?)
                RETURNING id
                """, Long.class, projectId, enabled, channels, eventType, minimumSeverity, cooldown);
    }

    private static Long insertDelivery(JdbcTemplate jdbc, Long policyId, String eventId, String channel,
                                       String status, int retryCount, LocalDateTime lastAttemptAt, String message) {
        return jdbc.queryForObject("""
                INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                RETURNING id
                """, Long.class, policyId, eventId, channel, message, status, retryCount,
                lastAttemptAt == null ? null : Timestamp.valueOf(lastAttemptAt));
    }

    @Test
    void contextSchemaMigrationV38ToV39UpgradeAndFailureCleanupAreIsolated() throws Exception {
        // 1. Fresh install already migrated V1->V39 inside TEST_SCHEMA and passed ddl-auto=validate.
        assertEquals(TEST_SCHEMA, contextJdbc.queryForObject("SELECT current_schema()", String.class));
        assertEquals(1, contextJdbc.queryForObject(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE version = '39' AND success = TRUE",
                Integer.class));

        // 2. Verify V38 -> V39 upgrade inside a uniquely generated schema.
        String upgradeSchemaRef[] = new String[1];
        withIsolatedSchema("opspilot_v38_up", "38", iso -> {
            upgradeSchemaRef[0] = iso.name();
            Long polId = insertPolicy(iso.jdbc(), 1L, true, "IN_APP,EMAIL", null, null, 5);
            insertDelivery(iso.jdbc(), polId, "legacy-1", "EMAIL", "FAILED", 1, null, "Legacy msg");

            Flyway.configure()
                    .dataSource(baseUrl(), dbUser(), dbPassword())
                    .schemas(iso.name())
                    .defaultSchema(iso.name())
                    .locations("classpath:db/migration")
                    .load()
                    .migrate();

            assertEquals(1, iso.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM pg_indexes WHERE schemaname = ? AND indexname = 'idx_notification_deliveries_retry_eligible'",
                    Integer.class, iso.name()));
            assertEquals("FAILED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE event_id = 'legacy-1'", String.class));
        });
        assertFalse(schemaExists(upgradeSchemaRef[0]), "Upgrade schema must be dropped after test");

        // 3. Verify cleanup still runs when an assertion fails inside the isolated schema.
        String failedSchemaRef[] = new String[1];
        assertThrows(AssertionError.class, () ->
                withIsolatedSchema("opspilot_fail_clean", "39", iso -> {
                    failedSchemaRef[0] = iso.name();
                    assertTrue(schemaExists(iso.name()));
                    fail("Intentional failure to verify isolated schema cleanup");
                }));
        assertFalse(schemaExists(failedSchemaRef[0]), "Isolated schema must be dropped even on assertion failure");
    }

    @Test
    void staleWorkerCannotSendDuplicateAfterReclaimOrLeaseExpiryOnPostgres15() throws Exception {
        withIsolatedSchema("opspilot_stale_worker", null, iso -> {
            Long policyId = insertPolicy(iso.jdbc(), 10L, true, "EMAIL", "HIGH_CPU", "HIGH", 5);
            Long firstId = insertDelivery(iso.jdbc(), policyId, "stale-1", "EMAIL", "FAILED", 1,
                    NOW.minusMinutes(15), "First alert");
            Long secondId = insertDelivery(iso.jdbc(), policyId, "stale-2", "EMAIL", "FAILED", 1,
                    NOW.minusMinutes(14), "Second alert");

            // Exact Issue 1 reproduction: Worker A claims both at FIXED_INSTANT (2m lease);
            // during Worker A's first delivery, Worker B runs at FIXED_INSTANT + 11m,
            // reclaims and delivers the second notification, then Worker A resumes.
            List<NotificationDeliveryClaimRepository.ClaimedDelivery> workerAClaimed =
                    iso.claimRepo().claimDueRetryDeliveriesWithPolicySnapshot(NOW, 2, Duration.ofMinutes(2));
            assertEquals(2, workerAClaimed.size());

            List<String> sent = Collections.synchronizedList(new ArrayList<>());
            AtomicInteger activeTxDuringSend = new AtomicInteger();

            NotificationChannel inAppMock = mock(NotificationChannel.class);
            when(inAppMock.getChannelType()).thenReturn(ChannelType.IN_APP);

            NotificationChannel workerBEmail = mock(NotificationChannel.class);
            when(workerBEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
            when(workerBEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
                if (TransactionSynchronizationManager.isActualTransactionActive()) {
                    activeTxDuringSend.incrementAndGet();
                }
                sent.add("B:" + inv.getArgument(0));
                return true;
            });

            Clock clockB = Clock.fixed(FIXED_INSTANT.plus(Duration.ofMinutes(11)), ZoneOffset.UTC);
            NotificationDispatcher workerB = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, workerBEmail), clockB);

            NotificationChannel workerAEmail = mock(NotificationChannel.class);
            when(workerAEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
            when(workerAEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
                if (TransactionSynchronizationManager.isActualTransactionActive()) {
                    activeTxDuringSend.incrementAndGet();
                }
                String msg = inv.getArgument(0);
                sent.add("A:" + msg);
                if ("First alert".equals(msg)) {
                    workerB.retryFailedDeliveries();
                }
                return true;
            });
            NotificationDispatcher workerA = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, workerAEmail), FIXED_CLOCK);

            workerA.dispatchClaimedDeliveries(workerAClaimed);

            assertEquals(0, activeTxDuringSend.get(), "No DB transaction may remain open during external sends");
            assertEquals(1, sent.stream().filter(s -> s.endsWith("Second alert")).count(),
                    "Second notification must be sent exactly once");
            assertTrue(sent.contains("B:Second alert"));
            assertFalse(sent.contains("A:Second alert"));
            assertEquals("DELIVERED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, firstId));
            assertEquals("DELIVERED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, secondId));

            // Expired lease without reclaim still blocks stale pre-dispatch send.
            Long expiredOnlyId = insertDelivery(iso.jdbc(), policyId, "exp-only", "EMAIL", "FAILED", 1,
                    NOW.minusMinutes(15), "Expired only");
            List<NotificationDeliveryClaimRepository.ClaimedDelivery> expClaim =
                    iso.claimRepo().claimDueRetryDeliveriesWithPolicySnapshot(NOW, 1, Duration.ofMinutes(2));
            NotificationChannel neverSend = mock(NotificationChannel.class);
            when(neverSend.getChannelType()).thenReturn(ChannelType.EMAIL);
            NotificationDispatcher expiredWorker = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, neverSend),
                    Clock.fixed(FIXED_INSTANT.plus(Duration.ofMinutes(3)), ZoneOffset.UTC));
            expiredWorker.dispatchClaimedDeliveries(expClaim);
            verify(neverSend, never()).deliver(any(), any(), any());
            assertEquals("RETRYING", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, expiredOnlyId));

            // Just-in-time retryFailedDeliveries() leaves unsent queued rows untouched on worker stall/crash.
            Long q1Id = insertDelivery(iso.jdbc(), policyId, "jit-1", "EMAIL", "FAILED", 0, NOW.minusMinutes(20), "JIT-1");
            Long q2Id = insertDelivery(iso.jdbc(), policyId, "jit-2", "EMAIL", "FAILED", 0, NOW.minusMinutes(19), "JIT-2");
            NotificationChannel crashingEmail = mock(NotificationChannel.class);
            when(crashingEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
            when(crashingEmail.deliver(eq("JIT-1"), any(), isNull())).thenThrow(new Error("Simulated crash"));
            NotificationDispatcher jitWorker = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, crashingEmail), FIXED_CLOCK);
            assertThrows(Error.class, jitWorker::retryFailedDeliveries);

            assertEquals("RETRYING", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, q1Id));
            assertEquals(1, iso.jdbc().queryForObject(
                    "SELECT retry_count FROM notification_deliveries WHERE id = ?", Integer.class, q1Id));
            assertEquals("FAILED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, q2Id));
            assertEquals(0, iso.jdbc().queryForObject(
                    "SELECT retry_count FROM notification_deliveries WHERE id = ?", Integer.class, q2Id));
        });
    }

    @Test
    void policyRevalidationImmediatelyBeforeDispatchOnPostgres15() throws Exception {
        withIsolatedSchema("opspilot_policy_reval", null, iso -> {
            NotificationChannel inAppMock = mock(NotificationChannel.class);
            when(inAppMock.getChannelType()).thenReturn(ChannelType.IN_APP);

            // 1. Exact Issue 2 reproduction: disable policy directly in PG during first email send.
            Long disabledPolicyId = insertPolicy(iso.jdbc(), 10L, true, "EMAIL", "HIGH_CPU", "HIGH", 5);
            Long d1 = insertDelivery(iso.jdbc(), disabledPolicyId, "pol-1", "EMAIL", "FAILED", 1,
                    NOW.minusMinutes(15), "Policy email 1");
            Long d2 = insertDelivery(iso.jdbc(), disabledPolicyId, "pol-2", "EMAIL", "FAILED", 1,
                    NOW.minusMinutes(14), "Policy email 2");

            List<NotificationDeliveryClaimRepository.ClaimedDelivery> claimedTwo =
                    iso.claimRepo().claimDueRetryDeliveriesWithPolicySnapshot(NOW, 2, Duration.ofMinutes(2));
            assertEquals(2, claimedTwo.size());

            List<String> sent = new ArrayList<>();
            NotificationChannel emailMock = mock(NotificationChannel.class);
            when(emailMock.getChannelType()).thenReturn(ChannelType.EMAIL);
            when(emailMock.deliver(any(), any(), isNull())).thenAnswer(inv -> {
                String msg = inv.getArgument(0);
                sent.add(msg);
                if ("Policy email 1".equals(msg)) {
                    iso.jdbc().update("UPDATE notification_policies SET enabled = FALSE WHERE id = ?", disabledPolicyId);
                }
                return true;
            });
            NotificationDispatcher dispatcher = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, emailMock), FIXED_CLOCK);
            dispatcher.dispatchClaimedDeliveries(claimedTwo);

            assertEquals(List.of("Policy email 1"), sent, "Second email must never be sent after policy is disabled");
            assertEquals("DELIVERED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, d1));
            assertEquals("CANCELLED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, d2));

            // 2. Deleted policy, removed channel, reassigned project, changed config, and lost claim + disabled policy.
            Long delPol = insertPolicy(iso.jdbc(), 20L, true, "EMAIL", "ALERT", "WARN", 5);
            Long remPol = insertPolicy(iso.jdbc(), 21L, true, "EMAIL", "ALERT", "WARN", 5);
            Long projPol = insertPolicy(iso.jdbc(), 22L, true, "EMAIL", "ALERT", "WARN", 5);
            Long cfgPol = insertPolicy(iso.jdbc(), 23L, true, "EMAIL", "OLD_EVT", "LOW", 5);
            Long lostPol = insertPolicy(iso.jdbc(), 24L, true, "EMAIL", "ALERT", "WARN", 5);

            Long delId = insertDelivery(iso.jdbc(), delPol, "del-1", "EMAIL", "FAILED", 1, NOW.minusMinutes(15), "del-1");
            Long remId = insertDelivery(iso.jdbc(), remPol, "rem-1", "EMAIL", "FAILED", 1, NOW.minusMinutes(14), "rem-1");
            Long projId = insertDelivery(iso.jdbc(), projPol, "proj-1", "EMAIL", "FAILED", 1, NOW.minusMinutes(13), "proj-1");
            Long cfgId = insertDelivery(iso.jdbc(), cfgPol, "cfg-1", "EMAIL", "FAILED", 1, NOW.minusMinutes(12), "cfg-1");
            Long lostId = insertDelivery(iso.jdbc(), lostPol, "lost-1", "EMAIL", "FAILED", 1, NOW.minusMinutes(11), "lost-1");

            List<NotificationDeliveryClaimRepository.ClaimedDelivery> batch =
                    iso.claimRepo().claimDueRetryDeliveriesWithPolicySnapshot(NOW, 10, Duration.ofMinutes(2));
            assertEquals(5, batch.size());

            iso.jdbc().update("DELETE FROM notification_policies WHERE id = ?", delPol);
            iso.jdbc().update("UPDATE notification_policies SET selected_channels = 'SLACK' WHERE id = ?", remPol);
            iso.jdbc().update("UPDATE notification_policies SET project_id = 999 WHERE id = ?", projPol);
            iso.jdbc().update("UPDATE notification_policies SET event_type = 'NEW_EVT', minimum_severity = 'CRITICAL', cooldown = 15, selected_channels = 'EMAIL,SLACK' WHERE id = ?", cfgPol);
            // Simulate Worker B reclaiming lostId with a new token while policy is also disabled.
            iso.jdbc().update("UPDATE notification_policies SET enabled = FALSE WHERE id = ?", lostPol);
            iso.jdbc().update("UPDATE notification_deliveries SET claim_token = 'worker-b-token', lease_expires_at = ? WHERE id = ?",
                    Timestamp.valueOf(NOW.plusMinutes(5)), lostId);

            List<NotificationPolicy> seenPolicies = new ArrayList<>();
            NotificationChannel checkEmail = mock(NotificationChannel.class);
            when(checkEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
            when(checkEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
                seenPolicies.add(inv.getArgument(1));
                return true;
            });
            NotificationDispatcher checkDispatcher = new NotificationDispatcher(
                    policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, checkEmail), FIXED_CLOCK);
            checkDispatcher.dispatchClaimedDeliveries(batch);

            assertEquals("CANCELLED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, delId));
            assertEquals("CANCELLED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, remId));
            assertEquals("CANCELLED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, projId));
            assertEquals("DELIVERED", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, cfgId));
            assertEquals(1, seenPolicies.size());
            assertEquals("NEW_EVT", seenPolicies.get(0).getEventType());
            assertEquals("CRITICAL", seenPolicies.get(0).getMinimumSeverity());
            assertEquals(15, seenPolicies.get(0).getCooldown());
            assertEquals("EMAIL,SLACK", seenPolicies.get(0).getSelectedChannels());
            // Stale Worker A must NOT have cancelled or cleared Worker B's reclaimed row.
            assertEquals("RETRYING", iso.jdbc().queryForObject(
                    "SELECT status FROM notification_deliveries WHERE id = ?", String.class, lostId));
            assertEquals("worker-b-token", iso.jdbc().queryForObject(
                    "SELECT claim_token FROM notification_deliveries WHERE id = ?", String.class, lostId));
        });
    }

    @Test
    void concurrencyStarvationLeaseRecoveryAnd50kBenchmarkRemainCompletelyIsolated() throws Exception {
        // Create an unrelated sentinel schema with its own tables, rows, and matching index name
        // to prove benchmark DELETE/DROP INDEX operations never affect unrelated objects.
        withIsolatedSchema("opspilot_sentinel", "39", sentinel -> {
            Long sentinelPol = insertPolicy(sentinel.jdbc(), 777L, true, "EMAIL", "SENTINEL", "INFO", 5);
            insertDelivery(sentinel.jdbc(), sentinelPol, "keep-me", "EMAIL", "FAILED", 0, NOW.minusHours(1), "untouched");
            int sentinelPoliciesBefore = sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_policies", Integer.class);
            int sentinelDeliveriesBefore = sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_deliveries", Integer.class);

            // 1. Concurrency + starvation + lease fencing inside its own isolated schema.
            withIsolatedSchema("opspilot_conc_bench", null, iso -> {
                Long activeId = insertPolicy(iso.jdbc(), 10L, true, "IN_APP,EMAIL,SLACK", null, null, 5);
                for (int i = 0; i < 100; i++) {
                    insertDelivery(iso.jdbc(), activeId, "inapp-" + i, "IN_APP", "FAILED", 1,
                            NOW.minusHours(5).plusSeconds(i), "inapp");
                }
                for (int i = 0; i < 120; i++) {
                    insertDelivery(iso.jdbc(), activeId, "email-" + i, "EMAIL", "FAILED", 1,
                            NOW.minusMinutes(10).plusSeconds(i), "msg-" + i);
                }

                NotificationChannel inAppMock = mock(NotificationChannel.class);
                when(inAppMock.getChannelType()).thenReturn(ChannelType.IN_APP);
                Set<String> delivered = ConcurrentHashMap.newKeySet();
                AtomicInteger duplicateAttempts = new AtomicInteger();
                AtomicInteger activeTxDuringChannel = new AtomicInteger();

                DeliveryAwareNotificationChannel emailMock = mock(DeliveryAwareNotificationChannel.class);
                when(emailMock.getChannelType()).thenReturn(ChannelType.EMAIL);
                when(emailMock.deliverAttempt(any(), any(), isNull())).thenAnswer(inv -> {
                    NotificationDelivery d = inv.getArgument(0);
                    if (TransactionSynchronizationManager.isActualTransactionActive()) {
                        activeTxDuringChannel.incrementAndGet();
                    }
                    Thread.sleep(10);
                    if (!delivered.add(d.getEventId())) {
                        duplicateAttempts.incrementAndGet();
                    }
                    return ChannelDeliveryResult.ok();
                });

                NotificationDispatcher dispatcher = new NotificationDispatcher(
                        policyRepository, deliveryRepository, iso.claimRepo(), List.of(inAppMock, emailMock), FIXED_CLOCK);

                ExecutorService pool = Executors.newFixedThreadPool(4);
                CountDownLatch ready = new CountDownLatch(4);
                CountDownLatch go = new CountDownLatch(1);
                List<Future<?>> futures = new ArrayList<>();
                for (int i = 0; i < 4; i++) {
                    futures.add(pool.submit(() -> {
                        ready.countDown();
                        go.await(5, TimeUnit.SECONDS);
                        dispatcher.retryFailedDeliveries();
                        return null;
                    }));
                }
                assertTrue(ready.await(5, TimeUnit.SECONDS));
                go.countDown();
                for (Future<?> f : futures) {
                    f.get(30, TimeUnit.SECONDS);
                }
                pool.shutdownNow();

                verify(inAppMock, never()).deliver(any(), any(), any());
                assertEquals(0, duplicateAttempts.get(), "No delivery may be claimed/delivered by two concurrent workers");
                assertEquals(0, activeTxDuringChannel.get(), "No DB transaction may remain open during external HTTP/SMTP calls");
                assertEquals(120, delivered.size());

                // Lease recovery and fenced finalization check.
                Long expId = insertDelivery(iso.jdbc(), activeId, "pg-lease-exp", "EMAIL", "RETRYING", 1,
                        NOW.minusMinutes(5), "lease recovery");
                iso.jdbc().update("UPDATE notification_deliveries SET claim_token = 'stale-pg-token', lease_expires_at = ? WHERE id = ?",
                        Timestamp.valueOf(NOW.minusSeconds(1)), expId);
                List<NotificationDelivery> reclaimed = iso.claimRepo().claimDueRetryDeliveries(NOW, 10, Duration.ofMinutes(2));
                assertEquals(1, reclaimed.size());
                assertEquals(expId, reclaimed.get(0).getId());
                assertFalse(iso.claimRepo().finalizeClaimedDelivery(expId, "stale-pg-token", "FAILED", "stale overwrite"));
                assertTrue(iso.claimRepo().finalizeClaimedDelivery(expId, reclaimed.get(0).getClaimToken(), "DELIVERED", null));
                // Once DELIVERED, a duplicate finalize call with even the old token must fail (status = 'RETRYING' guard).
                assertFalse(iso.claimRepo().finalizeClaimedDelivery(expId, reclaimed.get(0).getClaimToken(), "FAILED", "late overwrite"));
            });

            // 2. 50,000-ineligible-row benchmark + index comparison in a separate disposable schema.
            withIsolatedSchema("opspilot_bench50k", null, iso -> {
                Long activeId = insertPolicy(iso.jdbc(), 10L, true, "IN_APP,EMAIL,SLACK", null, null, 5);
                Long disabledId = insertPolicy(iso.jdbc(), 11L, false, "EMAIL,SLACK", null, null, 5);
                Long slackOnlyId = insertPolicy(iso.jdbc(), 12L, true, "SLACK", null, null, 5);

                Timestamp oldTs = Timestamp.valueOf(NOW.minusDays(2));
                Timestamp recentTs = Timestamp.valueOf(NOW.minusSeconds(30));
                Timestamp dueTs = Timestamp.valueOf(NOW.minusMinutes(15));

                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'inapp-bg-' || g, 'IN_APP', 'bg', 'FAILED', 1, '%s'::timestamp - (g || ' seconds')::interval
                        FROM generate_series(1, 35000) g
                        """.formatted(activeId, oldTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'exhausted-bg-' || g, 'EMAIL', 'bg', 'FAILED', 3, '%s'::timestamp - (g || ' seconds')::interval
                        FROM generate_series(1, 5000) g
                        """.formatted(activeId, oldTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'disabled-bg-' || g, 'EMAIL', 'bg', 'FAILED', 1, '%s'::timestamp - (g || ' seconds')::interval
                        FROM generate_series(1, 4000) g
                        """.formatted(disabledId, oldTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'removed-bg-' || g, 'EMAIL', 'bg', 'FAILED', 1, '%s'::timestamp - (g || ' seconds')::interval
                        FROM generate_series(1, 3000) g
                        """.formatted(slackOnlyId, oldTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT 99999999, 'deleted-pol-' || g, 'EMAIL', 'bg', 'FAILED', 1, '%s'::timestamp - (g || ' seconds')::interval
                        FROM generate_series(1, 1500) g
                        """.formatted(oldTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'backoff-bg-' || g, 'SLACK', 'bg', 'FAILED', 1, '%s'::timestamp
                        FROM generate_series(1, 1500) g
                        """.formatted(activeId, recentTs.toLocalDateTime()));
                iso.jdbc().execute("""
                        INSERT INTO notification_deliveries (policy_id, event_id, channel, message, status, retry_count, last_attempt_at)
                        SELECT %d, 'elig-' || g, 'EMAIL', 'due-' || g, 'FAILED', 1, '%s'::timestamp + (g || ' seconds')::interval
                        FROM generate_series(1, 250) g
                        """.formatted(activeId, dueTs.toLocalDateTime()));
                iso.jdbc().execute("ANALYZE notification_deliveries");
                iso.jdbc().execute("ANALYZE notification_policies");

                String explainSql = """
                        EXPLAIN (ANALYZE, BUFFERS)
                        SELECT d.id, d.last_attempt_at
                        FROM notification_deliveries d
                        INNER JOIN notification_policies p ON p.id = d.policy_id
                        WHERE (
                                (d.status = 'FAILED' AND COALESCE(d.retry_count, 0) < 3)
                             OR (d.status = 'RETRYING' AND COALESCE(d.retry_count, 0) < 3
                                 AND (d.lease_expires_at IS NULL OR d.lease_expires_at <= '%s'::timestamp))
                              )
                          AND d.channel <> 'IN_APP'
                          AND p.enabled = TRUE
                          AND CONCAT(',', UPPER(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.selected_channels, ''), ' ', ''), CHR(9), ''), CHR(10), ''), CHR(13), '')), ',')
                              LIKE CONCAT('%%,', UPPER(d.channel), ',%%')
                          AND (
                                d.last_attempt_at IS NULL
                             OR (COALESCE(d.retry_count, 0) <= 1 AND d.last_attempt_at <= '%s'::timestamp)
                             OR (COALESCE(d.retry_count, 0) = 2 AND d.last_attempt_at <= '%s'::timestamp)
                              )
                        ORDER BY d.last_attempt_at ASC NULLS FIRST, d.id ASC
                        LIMIT 100
                        FOR UPDATE OF d SKIP LOCKED
                        """.formatted(NOW, NOW.minusMinutes(2), NOW.minusMinutes(10));

                List<String> planLines = iso.jdbc().query(explainSql, (rs, i) -> rs.getString(1));
                System.out.println("=== PG15 EXPLAIN ANALYZE (V39 INDEX, 50,000 INELIGIBLE + 250 ELIGIBLE) ===");
                planLines.forEach(System.out::println);

                // Drop index strictly inside the disposable benchmark schema.
                iso.jdbc().execute("DROP INDEX idx_notification_deliveries_retry_eligible");
                iso.jdbc().execute("ANALYZE notification_deliveries");
                List<String> v38PlanLines = iso.jdbc().query(explainSql, (rs, i) -> rs.getString(1));
                System.out.println("=== PG15 EXPLAIN ANALYZE (V38 NO PARTIAL INDEX, 50,000 INELIGIBLE + 250 ELIGIBLE) ===");
                v38PlanLines.forEach(System.out::println);
                iso.jdbc().execute("""
                        CREATE INDEX idx_notification_deliveries_retry_eligible
                            ON notification_deliveries (last_attempt_at ASC NULLS FIRST, id ASC)
                            WHERE status IN ('FAILED', 'RETRYING')
                              AND COALESCE(retry_count, 0) < 3
                              AND channel <> 'IN_APP'
                        """);
                iso.jdbc().execute("ANALYZE notification_deliveries");

                // Measure 3 successive bounded sweeps draining all 250 eligible deliveries (100, 100, 50).
                List<Long> sweepTimingsMs = Collections.synchronizedList(new ArrayList<>());
                Set<String> delivered = ConcurrentHashMap.newKeySet();
                for (int s = 0; s < 3; s++) {
                    long t0 = System.nanoTime();
                    List<NotificationDelivery> batch = iso.claimRepo().claimDueRetryDeliveries(NOW, 100, Duration.ofMinutes(2));
                    sweepTimingsMs.add((System.nanoTime() - t0) / 1_000_000L);
                    for (NotificationDelivery d : batch) {
                        assertTrue(iso.claimRepo().finalizeClaimedDelivery(d.getId(), d.getClaimToken(), "DELIVERED", null));
                        delivered.add(d.getEventId());
                    }
                    if (s < 2) assertEquals(100, batch.size());
                    else assertEquals(50, batch.size());
                }
                assertEquals(250, delivered.size());
                assertEquals(0, iso.claimRepo().claimDueRetryDeliveries(NOW, 100, Duration.ofMinutes(2)).size());
                System.out.println("=== PG15 CLAIM SWEEP LATENCIES (ms) === " + sweepTimingsMs);
            });

            // Assert the unrelated sentinel schema's rows and index are completely intact.
            assertEquals(sentinelPoliciesBefore, sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_policies", Integer.class));
            assertEquals(1, sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_policies WHERE id = ? AND project_id = 777 AND event_type = 'SENTINEL'",
                    Integer.class, sentinelPol));
            assertEquals(sentinelDeliveriesBefore, sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_deliveries", Integer.class));
            assertEquals(1, sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM notification_deliveries WHERE event_id = 'keep-me'", Integer.class));
            assertEquals(1, sentinel.jdbc().queryForObject(
                    "SELECT COUNT(*) FROM pg_indexes WHERE schemaname = ? AND indexname = 'idx_notification_deliveries_retry_eligible'",
                    Integer.class, sentinel.name()));
        });
    }
}

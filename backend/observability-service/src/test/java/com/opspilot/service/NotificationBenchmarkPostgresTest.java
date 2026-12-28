package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationResponse;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.entity.Project;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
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
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Reproducible 12,000-row PostgreSQL 15 notification benchmark (baseline + post-optimization).
 * Enabled only when OPSPILOT_BENCH_PG_URL points at a disposable PostgreSQL 15 database.
 */
@EnabledIfEnvironmentVariable(named = "OPSPILOT_BENCH_PG_URL", matches = ".+")
@DataJpaTest(showSql = false, properties = {
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.locations=classpath:db/migration",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.jpa.properties.hibernate.generate_statistics=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class NotificationBenchmarkPostgresTest {

    @DynamicPropertySource
    static void registerDataSource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("OPSPILOT_BENCH_PG_URL"));
        registry.add("spring.datasource.username", () -> System.getenv().getOrDefault("OPSPILOT_BENCH_PG_USER", "postgres"));
        registry.add("spring.datasource.password", () -> System.getenv().getOrDefault("OPSPILOT_BENCH_PG_PASSWORD", "postgres"));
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

    private record BenchStats(int queries, int rows, long payloadBytes, double p50Ms, double p95Ms) {}

    private static double percentile(List<Double> samples, double p) {
        List<Double> sorted = new ArrayList<>(samples);
        Collections.sort(sorted);
        int idx = (int) Math.ceil((p / 100.0) * sorted.size()) - 1;
        return sorted.get(Math.max(0, Math.min(sorted.size() - 1, idx)));
    }

    private Map<String, Long> ensureSeeded(TransactionTemplate tx) {
        Map<String, Long> ids;
        Integer ownerExists = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM users WHERE email = 'bench-owner@example.com'", Integer.class);
        if (ownerExists != null && ownerExists > 0) {
            ids = Map.of(
                    "ownerId", jdbcTemplate.queryForObject("SELECT id FROM users WHERE email = 'bench-owner@example.com'", Long.class),
                    "otherId", jdbcTemplate.queryForObject("SELECT id FROM users WHERE email = 'bench-other@example.com'", Long.class),
                    "noProjId", jdbcTemplate.queryForObject("SELECT id FROM users WHERE email = 'bench-noproj@example.com'", Long.class),
                    "adminId", jdbcTemplate.queryForObject("SELECT id FROM users WHERE email = 'bench-admin@example.com'", Long.class),
                    "devopsId", jdbcTemplate.queryForObject("SELECT id FROM users WHERE email = 'bench-devops@example.com'", Long.class),
                    "alphaId", jdbcTemplate.queryForObject("SELECT id FROM projects WHERE slug = 'bench-alpha'", Long.class),
                    "betaId", jdbcTemplate.queryForObject("SELECT id FROM projects WHERE slug = 'bench-beta'", Long.class),
                    "gammaId", jdbcTemplate.queryForObject("SELECT id FROM projects WHERE slug = 'bench-gamma'", Long.class),
                    "deltaId", jdbcTemplate.queryForObject("SELECT id FROM projects WHERE slug = 'bench-delta'", Long.class),
                    "epsilonId", jdbcTemplate.queryForObject("SELECT id FROM projects WHERE slug = 'bench-epsilon'", Long.class)
            );
            Integer existing = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM notifications", Integer.class);
            if (existing != null && existing >= 12000) {
                return ids;
            }
        } else {
            ids = tx.execute(status -> {
            Role adminRole = roleRepository.findByRoleName("ADMIN")
                    .orElseGet(() -> roleRepository.saveAndFlush(new Role("ADMIN", "Admin")));
            Role devopsRole = roleRepository.findByRoleName("DEVOPS")
                    .orElseGet(() -> roleRepository.saveAndFlush(new Role("DEVOPS", "DevOps")));
            User owner = userRepository.saveAndFlush(new User("Owner", "bench-owner@example.com", "h", new HashSet<>()));
            User other = userRepository.saveAndFlush(new User("Other", "bench-other@example.com", "h", new HashSet<>()));
            User noProj = userRepository.saveAndFlush(new User("NoProj", "bench-noproj@example.com", "h", new HashSet<>()));
            User admin = userRepository.saveAndFlush(new User("Admin", "bench-admin@example.com", "h", new HashSet<>(Set.of(adminRole))));
            User devops = userRepository.saveAndFlush(new User("DevOps", "bench-devops@example.com", "h", new HashSet<>(Set.of(devopsRole))));

            Project alpha = projectRepository.saveAndFlush(new Project("Bench Alpha", "Alpha", null, owner, "Active"));
            Project beta = projectRepository.saveAndFlush(new Project("Bench Beta", "Beta", null, owner, "Active"));
            Project gamma = projectRepository.saveAndFlush(new Project("Bench Gamma", "Gamma", null, owner, "Active"));
            Project delta = projectRepository.saveAndFlush(new Project("Bench Delta", "Delta", null, other, "Active"));
            Project epsilon = projectRepository.saveAndFlush(new Project("Bench Epsilon", "Epsilon", null, other, "Active"));

            return Map.of(
                    "ownerId", owner.getId(),
                    "otherId", other.getId(),
                    "noProjId", noProj.getId(),
                    "adminId", admin.getId(),
                    "devopsId", devops.getId(),
                    "alphaId", alpha.getId(),
                    "betaId", beta.getId(),
                    "gammaId", gamma.getId(),
                    "deltaId", delta.getId(),
                    "epsilonId", epsilon.getId()
            );
            });
        }

        // Seed real incident rows referenced by notifications.incident_id FK.
        jdbcTemplate.update("""
                INSERT INTO incidents (id, title, severity, status, project_id, created_at)
                VALUES (500, 'Alpha Multi-Page Incident', 'HIGH', 'OPEN', ?, TIMESTAMP '2026-12-28 11:30:00')
                ON CONFLICT (id) DO NOTHING
                """, ids.get("alphaId"));
        jdbcTemplate.update("""
                INSERT INTO incidents (id, title, severity, status, project_id, created_at)
                VALUES (600, 'Beta Multi-Page Incident', 'HIGH', 'OPEN', ?, TIMESTAMP '2026-12-28 11:00:00')
                ON CONFLICT (id) DO NOTHING
                """, ids.get("betaId"));
        jdbcTemplate.update("""
                INSERT INTO incidents (id, title, severity, status, project_id, created_at)
                SELECT
                    1000 + g,
                    'Synthetic Incident #' || g,
                    'MEDIUM',
                    'OPEN',
                    (ARRAY[?, ?, ?, ?, ?]::bigint[])[(g % 5) + 1],
                    TIMESTAMP '2026-12-28 10:00:00' - (g * INTERVAL '1 hour')
                FROM generate_series(0, 59) AS g
                ON CONFLICT (id) DO NOTHING
                """, ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId"), ids.get("deltaId"), ids.get("epsilonId"));
        jdbcTemplate.execute("SELECT setval('incidents_id_seq', GREATEST((SELECT COALESCE(MAX(id), 1) FROM incidents), 1))");

        // Deterministic 12,000-row dataset using modular arithmetic (zero randomness).
        jdbcTemplate.update("""
                INSERT INTO notifications (
                    user_id, project_id, incident_id, pipeline_run_id, source_type, type, title,
                    message, ai_explanation, ai_remediation, is_read, created_at
                )
                SELECT
                    CASE
                        WHEN gs % 2 = 0 THEN NULL
                        WHEN (gs / 2) % 10 IN (0, 1, 2, 3) THEN ?
                        WHEN (gs / 2) % 10 IN (4, 5, 6) THEN ?
                        WHEN (gs / 2) % 10 = 7 THEN ?
                        WHEN (gs / 2) % 10 = 8 THEN ?
                        ELSE ?
                    END AS user_id,
                    CASE
                        WHEN gs BETWEEN 100 AND 144 THEN ?
                        WHEN gs BETWEEN 300 AND 334 THEN ?
                        WHEN gs % 2 = 0 AND gs % 10 = 0 THEN NULL
                        WHEN gs % 2 = 0 THEN (ARRAY[?, ?, ?, ?, ?]::bigint[])[((gs / 2) % 5) + 1]
                        WHEN (gs / 2) % 10 IN (0, 1, 2, 3) THEN (ARRAY[?, ?, ?]::bigint[])[(gs % 3) + 1]
                        WHEN (gs / 2) % 10 IN (4, 5, 6) THEN (ARRAY[?, ?]::bigint[])[(gs % 2) + 1]
                        WHEN (gs / 2) % 10 = 7 THEN NULL
                        ELSE (ARRAY[?, ?, ?]::bigint[])[(gs % 3) + 1]
                    END AS project_id,
                    CASE
                        WHEN gs BETWEEN 100 AND 144 THEN 500
                        WHEN gs BETWEEN 300 AND 334 THEN 600
                        WHEN gs % 15 = 0 THEN 1000 + (gs % 60)
                        ELSE NULL
                    END AS incident_id,
                    CASE WHEN gs % 7 = 0 THEN 2000 + gs ELSE NULL END AS pipeline_run_id,
                    (ARRAY[
                        'GITHUB_ACTIONS', 'GITLAB_CI', 'JENKINS', 'PULL_REQUEST',
                        'KUBERNETES', 'DOCKER', 'BLACKBOX', 'PROMETHEUS',
                        'ANOMALY', 'SLO', 'CAPACITY_COST', 'DEPLOYMENT',
                        'SYSTEM_LOGS', 'INCIDENT', NULL
                    ])[(gs % 15) + 1] AS source_type,
                    CASE
                        WHEN gs % 15 = 14 AND gs % 30 = 14 THEN 'METRIC_ANOMALY'
                        WHEN gs % 3 = 0 THEN 'PIPELINE_AI_DIAGNOSIS'
                        WHEN gs % 5 = 0 THEN 'SLO_BREACH'
                        ELSE 'SYSTEM_ALERT'
                    END AS type,
                    CASE
                        WHEN gs = 9000 THEN 'Alert NEEDLE_TITLE_9000 detected'
                        ELSE 'Alert #' || gs || ' on service-' || (gs % 12)
                    END AS title,
                    CASE
                        WHEN gs = 8000 THEN 'Repeated error burst NEEDLE_MSG_8000 observed on cluster'
                        WHEN gs % 15 = 14 THEN 'Container exited 137 during rollout on node-' || (gs % 8)
                        ELSE 'Operational signal #' || gs || ' exceeded threshold on pod api-' || (gs % 10) || ' in prod environment.'
                    END AS message,
                    CASE
                        WHEN gs = 7000 THEN 'Root cause trace NEEDLE_EXPLAIN_7000 found in upstream dependency'
                        WHEN gs % 3 = 0 THEN 'Automated root-cause analysis for event #' || gs || ': elevated error latency coincided with upstream connection pool saturation and repeated retry backoffs across service-' || (gs % 12) || '.'
                        ELSE NULL
                    END AS ai_explanation,
                    CASE
                        WHEN gs = 6000 THEN 'Run approved playbook NEEDLE_REMEDY_6000 after verifying metrics'
                        WHEN gs % 3 = 0 THEN '1. Inspect recent deployment diff and pod logs. 2. Verify upstream database pool saturation. 3. Request human-approved remediation if error rate persists for event #' || gs || '.'
                        ELSE NULL
                    END AS ai_remediation,
                    CASE
                        WHEN gs % 2 = 0 AND gs % 50 = 0 THEN TRUE
                        WHEN gs % 2 = 1 AND (gs % 5 = 0 OR gs % 5 = 2) THEN TRUE
                        ELSE FALSE
                    END AS is_read,
                    TIMESTAMP '2026-12-28 12:00:00' - ((gs / 6) * INTERVAL '1 minute') AS created_at
                FROM generate_series(1, 12000) AS gs
                """,
                ids.get("ownerId"), ids.get("otherId"), ids.get("noProjId"), ids.get("adminId"), ids.get("devopsId"),
                ids.get("alphaId"), ids.get("betaId"),
                ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId"), ids.get("deltaId"), ids.get("epsilonId"),
                ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId"),
                ids.get("deltaId"), ids.get("epsilonId"),
                ids.get("alphaId"), ids.get("deltaId"), ids.get("epsilonId"));

        // Per-user read receipts for ~35% of broadcasts visible to owner.
        jdbcTemplate.update("""
                INSERT INTO notification_read_receipts (notification_id, user_id, read_at)
                SELECT notification_id, ?, created_at + INTERVAL '5 minutes'
                FROM notifications
                WHERE user_id IS NULL
                  AND (project_id IS NULL OR project_id IN (?, ?, ?))
                  AND notification_id % 3 = 0
                ON CONFLICT DO NOTHING
                """, ids.get("ownerId"), ids.get("alphaId"), ids.get("betaId"), ids.get("gammaId"));

        jdbcTemplate.execute("ANALYZE notifications");
        jdbcTemplate.execute("ANALYZE notification_read_receipts");
        jdbcTemplate.execute("ANALYZE projects");
        return ids;
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void runBaselineBenchmark() throws Exception {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        Map<String, Long> ids = ensureSeeded(tx);
        User owner = tx.execute(s -> userRepository.findById(ids.get("ownerId")).orElseThrow());
        User admin = tx.execute(s -> userRepository.findById(ids.get("adminId")).orElseThrow());
        Long alphaId = ids.get("alphaId");

        DataSource realDataSource = Objects.requireNonNull(jdbcTemplate.getDataSource());
        AtomicInteger jdbcSqlCount = new AtomicInteger();
        DataSource countingDataSource = new DelegatingDataSource(realDataSource) {
            @Override
            public Connection getConnection() throws java.sql.SQLException {
                Connection real = org.springframework.jdbc.datasource.DataSourceUtils.getConnection(realDataSource);
                return wrap(real, realDataSource);
            }

            @Override
            public Connection getConnection(String username, String password) throws java.sql.SQLException {
                return wrap(super.getConnection(username, password), null);
            }

            private Connection wrap(Connection real, DataSource txDs) {
                return (Connection) Proxy.newProxyInstance(
                        Connection.class.getClassLoader(),
                        new Class<?>[]{Connection.class},
                        (proxy, method, args) -> {
                            String name = method.getName();
                            if ("close".equals(name)) {
                                if (txDs != null) {
                                    org.springframework.jdbc.datasource.DataSourceUtils.releaseConnection(real, txDs);
                                } else {
                                    real.close();
                                }
                                return null;
                            }
                            if ("prepareStatement".equals(name) || "createStatement".equals(name)) {
                                jdbcSqlCount.incrementAndGet();
                            }
                            return method.invoke(real, args);
                        });
            }
        };
        NotificationQueryRepository queryRepo = new NotificationQueryRepository(new NamedParameterJdbcTemplate(countingDataSource));
        NotificationService service = new NotificationService();
        ReflectionTestUtils.setField(service, "notificationRepository", notificationRepository);
        ReflectionTestUtils.setField(service, "notificationReadReceiptRepository", receiptRepository);
        ReflectionTestUtils.setField(service, "notificationQueryRepository", queryRepo);
        ReflectionTestUtils.setField(service, "projectScope", new ProjectScope(projectRepository));

        jdbcTemplate.execute("ANALYZE notifications");
        ObjectMapper mapper = new ObjectMapper()
                .registerModule(new JavaTimeModule())
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        Statistics stats = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        String phase = System.getenv().getOrDefault("OPSPILOT_BENCH_LABEL", "V38_INDEXED");

        System.out.println("=== " + phase + " BENCHMARK (12,000 rows) ===");
        measure("legacy_getUserNotifications_workspace_owner", stats, jdbcSqlCount, () ->
                tx.execute(s -> {
                    List<NotificationResponse> res = service.getUserNotifications(owner, null);
                    try {
                        return new AbstractMap.SimpleEntry<>(res.size(), mapper.writeValueAsBytes(res).length);
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                }));
        measure("legacy_getUserNotifications_project_alpha_owner", stats, jdbcSqlCount, () ->
                tx.execute(s -> {
                    List<NotificationResponse> res = service.getUserNotifications(owner, alphaId);
                    try {
                        return new AbstractMap.SimpleEntry<>(res.size(), mapper.writeValueAsBytes(res).length);
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                }));
        measure("legacy_getUserNotifications_workspace_admin", stats, jdbcSqlCount, () ->
                tx.execute(s -> {
                    List<NotificationResponse> res = service.getUserNotifications(admin, null);
                    try {
                        return new AbstractMap.SimpleEntry<>(res.size(), mapper.writeValueAsBytes(res).length);
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                }));
        measure("feed_25_workspace_owner", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getNotificationFeed(owner, null, null, 25, false, null, null, false);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("feed_10_live_ops_workspace_owner", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getNotificationFeed(owner, null, null, 10, false, null, null, false);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("feed_25_project_alpha_owner", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getNotificationFeed(owner, alphaId, null, 25, false, null, null, false);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("feed_25_grouped_workspace_owner", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getNotificationFeed(owner, null, null, 25, false, null, null, true);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("feed_25_search_deep_owner", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getNotificationFeed(owner, null, null, 25, false, null, "NEEDLE_REMEDY_6000", false);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("group_detail_alpha_500_limit_25", stats, jdbcSqlCount, () -> {
            NotificationFeedResponse res = service.getIncidentGroupNotifications(owner, alphaId, 500L, null, 25, false, null, null);
            return new AbstractMap.SimpleEntry<>(res.getItems().size(), mapper.writeValueAsBytes(res).length);
        });
        measure("summary_workspace_owner", stats, jdbcSqlCount, () -> {
            NotificationSummaryResponse res = service.getNotificationSummary(owner, null);
            return new AbstractMap.SimpleEntry<>(1, mapper.writeValueAsBytes(res).length);
        });
        measure("summary_project_alpha_owner", stats, jdbcSqlCount, () -> {
            NotificationSummaryResponse res = service.getNotificationSummary(owner, alphaId);
            return new AbstractMap.SimpleEntry<>(1, mapper.writeValueAsBytes(res).length);
        });
        measure("markAllAsRead_project_alpha_owner_rollback", stats, jdbcSqlCount, () ->
                tx.execute(status -> {
                    status.setRollbackOnly();
                    service.markAllAsRead(owner, alphaId);
                    return new AbstractMap.SimpleEntry<>(0, 0);
                }));
        measure("markAllAsRead_workspace_owner_rollback", stats, jdbcSqlCount, () ->
                tx.execute(status -> {
                    status.setRollbackOnly();
                    service.markAllAsRead(owner, null);
                    return new AbstractMap.SimpleEntry<>(0, 0);
                }));

        NamedParameterJdbcTemplate npJdbc = new NamedParameterJdbcTemplate(jdbcTemplate);
        printPlan(npJdbc, "feed_10_workspace_owner",
                queryRepo.buildFeedQuery(owner.getId(), null, false, null, 10, false, null, null, false));
        printPlan(npJdbc, "feed_25_project_alpha_owner",
                queryRepo.buildFeedQuery(owner.getId(), alphaId, false, null, 25, false, null, null, false));
        printPlan(npJdbc, "feed_25_grouped_workspace_owner",
                queryRepo.buildFeedQuery(owner.getId(), null, false, null, 25, false, null, null, true));
        printPlan(npJdbc, "feed_25_search_deep_owner",
                queryRepo.buildFeedQuery(owner.getId(), null, false, null, 25, false, null, "NEEDLE_REMEDY_6000", false));
        printPlan(npJdbc, "group_detail_alpha_500",
                queryRepo.buildGroupFeedQuery(owner.getId(), alphaId, 500L, null, 25, false, null, null));
        printPlan(npJdbc, "summary_aggregate_workspace_owner",
                queryRepo.buildSummaryAggregateQuery(owner.getId(), null, false));
        printPlan(npJdbc, "summary_latest_ai_workspace_owner",
                queryRepo.buildLatestUnreadAiQuery(owner.getId(), null, false));

        // Verify full pagination completeness on 12,000-row dataset (0 duplicates, 0 omissions).
        Set<Long> expectedOwnerIds = service.getUserNotifications(owner, null).stream()
                .map(NotificationResponse::getNotificationId)
                .collect(java.util.stream.Collectors.toSet());
        List<Long> pagedOwnerIds = new ArrayList<>();
        String cur = null;
        do {
            NotificationFeedResponse page = service.getNotificationFeed(owner, null, cur, 100, false, null, null, false);
            page.getItems().forEach(item -> pagedOwnerIds.add(item.getNotificationId()));
            cur = page.getNextCursor();
        } while (cur != null);
        org.junit.jupiter.api.Assertions.assertEquals(expectedOwnerIds.size(), pagedOwnerIds.size());
        org.junit.jupiter.api.Assertions.assertEquals(expectedOwnerIds, new HashSet<>(pagedOwnerIds));

        // Verify summary counts match exact ground truth computed across legacy list.
        NotificationSummaryResponse summary = service.getNotificationSummary(owner, null);
        org.junit.jupiter.api.Assertions.assertEquals(expectedOwnerIds.size(), summary.getTotalCount());
        long expectedUnread = service.getUserNotifications(owner, null).stream().filter(n -> !n.isRead()).count();
        org.junit.jupiter.api.Assertions.assertEquals(expectedUnread, summary.getUnreadCount());
        System.out.printf("VERIFY 12k pagination: total=%d unread=%d unreadAi=%d duplicates=0%n",
                summary.getTotalCount(), summary.getUnreadCount(), summary.getUnreadAiCount());
    }

    private static void printPlan(NamedParameterJdbcTemplate npJdbc, String label, NotificationQueryRepository.SqlQuery q) {
        System.out.println("--- EXPLAIN ANALYZE " + label + " ---");
        List<String> lines = npJdbc.queryForList("EXPLAIN (ANALYZE, BUFFERS) " + q.sql(), q.params(), String.class);
        lines.forEach(System.out::println);
    }

    @FunctionalInterface
    interface MeasuredCall {
        Map.Entry<Integer, Integer> run() throws Exception;
    }

    private void measure(String name, Statistics stats, AtomicInteger jdbcSqlCount, MeasuredCall call) throws Exception {
        for (int i = 0; i < 5; i++) call.run();
        List<Double> times = new ArrayList<>();
        int rows = 0;
        long bytes = 0;
        int queries = 0;
        for (int i = 0; i < 20; i++) {
            stats.clear();
            jdbcSqlCount.set(0);
            long t0 = System.nanoTime();
            Map.Entry<Integer, Integer> result = call.run();
            long t1 = System.nanoTime();
            times.add((t1 - t0) / 1_000_000.0);
            rows = result.getKey();
            bytes = result.getValue();
            queries = (int) stats.getPrepareStatementCount() + jdbcSqlCount.get();
        }
        System.out.printf("BENCH %-48s queries=%d rows=%d bytes=%d p50=%.2fms p95=%.2fms%n",
                name, queries, rows, bytes, percentile(times, 50), percentile(times, 95));
    }
}

package com.opspilot.repository;

import com.opspilot.dto.NotificationFeedResponse;
import com.opspilot.dto.NotificationItemDto;
import com.opspilot.dto.NotificationSummaryResponse;
import com.opspilot.util.NotificationCursor;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.*;

/**
 * Bounded, database-filtered notification feed, summary, and incident-group queries.
 * Uses NamedParameterJdbcTemplate so projections bypass Hibernate entity tracking and L1 cache overhead.
 */
@Repository
public class NotificationQueryRepository {

    public static final List<String> TOOL_TABS = List.of(
            "cicd", "kubernetes", "docker", "blackbox", "logs", "deployments", "metrics"
    );

    public static final Set<String> VALID_TOOLS = Set.copyOf(TOOL_TABS);

    private static final String SOURCE_NORM = "UPPER(TRIM(COALESCE(n.source_type, '')))";
    private static final String TYPE_NORM = "UPPER(TRIM(COALESCE(n.type, '')))";
    private static final String RAW_COMBINED =
            "UPPER(COALESCE(n.source_type, '') || ' ' || COALESCE(n.type, '') || ' ' || COALESCE(n.title, '') || ' ' || COALESCE(n.message, ''))";

    /**
     * Exact SQL mirror of frontend/src/lib/notificationRouting.ts classifyTool(n).tab.
     */
    public static final String TOOL_CLASSIFICATION_SQL =
            "CASE " +
            "WHEN " + SOURCE_NORM + " IN ('PROMETHEUS', 'ANOMALY', 'SLO', 'CAPACITY_COST') THEN 'metrics' " +
            "WHEN " + SOURCE_NORM + " IN ('GITHUB_ACTIONS', 'GITHUB', 'GITLAB', 'GITLAB_CI', 'JENKINS', 'PULL_REQUEST') THEN 'cicd' " +
            "WHEN " + SOURCE_NORM + " = 'KUBERNETES' THEN 'kubernetes' " +
            "WHEN " + SOURCE_NORM + " = 'DOCKER' THEN 'docker' " +
            "WHEN " + SOURCE_NORM + " = 'BLACKBOX' THEN 'blackbox' " +
            "WHEN " + SOURCE_NORM + " = 'DEPLOYMENT' THEN 'deployments' " +
            "WHEN " + SOURCE_NORM + " IN ('SYSTEM_LOGS', 'INCIDENT') THEN 'logs' " +
            "WHEN " + TYPE_NORM + " = 'METRIC_ANOMALY' THEN 'metrics' " +
            "WHEN n.pipeline_run_id IS NOT NULL " +
            "  OR " + RAW_COMBINED + " LIKE '%GITHUB%' " +
            "  OR " + RAW_COMBINED + " LIKE '%PIPELINE%' " +
            "  OR " + RAW_COMBINED + " LIKE '%JENKINS%' " +
            "  OR " + RAW_COMBINED + " LIKE '%GITLAB%' " +
            "  OR " + RAW_COMBINED + " LIKE '%PULL_REQUEST%' THEN 'cicd' " +
            "WHEN " + RAW_COMBINED + " LIKE '%KUBE%' " +
            "  OR " + RAW_COMBINED + " LIKE '%POD%' " +
            "  OR " + RAW_COMBINED + " LIKE '%CRASHLOOP%' " +
            "  OR " + RAW_COMBINED + " LIKE '%K8S%' THEN 'kubernetes' " +
            "WHEN " + RAW_COMBINED + " LIKE '%DOCKER%' " +
            "  OR " + RAW_COMBINED + " LIKE '%CONTAINER%' THEN 'docker' " +
            "WHEN " + RAW_COMBINED + " LIKE '%BLACKBOX%' " +
            "  OR " + RAW_COMBINED + " LIKE '%PROBE%' " +
            "  OR " + RAW_COMBINED + " LIKE '%TLS%' " +
            "  OR " + RAW_COMBINED + " LIKE '%HTTP 5%' THEN 'blackbox' " +
            "WHEN " + RAW_COMBINED + " LIKE '%DEPLOY%' THEN 'deployments' " +
            "ELSE 'logs' END";

    /**
     * Exact SQL mirror of frontend/src/lib/notificationRouting.ts isAiAlertNotification(n).
     */
    public static final String IS_AI_ALERT_SQL =
            "(n.type = 'PIPELINE_AI_DIAGNOSIS' " +
            "OR (n.ai_explanation IS NOT NULL AND n.ai_explanation <> '') " +
            "OR (n.ai_remediation IS NOT NULL AND n.ai_remediation <> ''))";

    public static final String EFFECTIVE_READ_SQL =
            "CASE WHEN n.user_id IS NOT NULL THEN n.is_read ELSE (r.notification_id IS NOT NULL) END";

    public static final String UNREAD_PREDICATE_SQL =
            "((n.user_id IS NOT NULL AND n.is_read = FALSE) OR (n.user_id IS NULL AND r.notification_id IS NULL))";

    private static final String SEARCH_PREDICATE_SQL =
            "(LOWER(COALESCE(n.title, '')) LIKE :search ESCAPE '\\' " +
            "OR LOWER(COALESCE(n.message, '')) LIKE :search ESCAPE '\\' " +
            "OR LOWER(COALESCE(n.source_type, '')) LIKE :search ESCAPE '\\' " +
            "OR LOWER(COALESCE(n.ai_explanation, '')) LIKE :search ESCAPE '\\' " +
            "OR LOWER(COALESCE(n.ai_remediation, '')) LIKE :search ESCAPE '\\')";

    private static final RowMapper<NotificationItemDto> ITEM_MAPPER = (rs, rowNum) -> {
        Timestamp createdTs = rs.getTimestamp("created_at");
        Timestamp groupLatestTs = rs.getTimestamp("group_latest_created_at");
        long projectIdVal = rs.getLong("project_id");
        Long projectId = rs.wasNull() ? null : projectIdVal;
        long incidentIdVal = rs.getLong("incident_id");
        Long incidentId = rs.wasNull() ? null : incidentIdVal;
        long pipelineRunIdVal = rs.getLong("pipeline_run_id");
        Long pipelineRunId = rs.wasNull() ? null : pipelineRunIdVal;
        return new NotificationItemDto(
                rs.getLong("notification_id"),
                projectId,
                incidentId,
                pipelineRunId,
                rs.getString("title"),
                rs.getString("message"),
                rs.getString("source_type"),
                rs.getString("type"),
                rs.getString("tool_tab"),
                rs.getString("ai_explanation"),
                rs.getString("ai_remediation"),
                rs.getBoolean("effective_read"),
                createdTs != null ? createdTs.toLocalDateTime() : null,
                rs.getLong("group_count"),
                rs.getInt("group_has_unread") > 0,
                groupLatestTs != null ? groupLatestTs.toLocalDateTime() : null
        );
    };

    private final NamedParameterJdbcTemplate jdbc;
    private volatile Boolean isPostgreSql;

    public NotificationQueryRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private boolean isPostgreSql() {
        Boolean cached = isPostgreSql;
        if (cached != null) {
            return cached;
        }
        boolean detected = false;
        DataSource ds = jdbc.getJdbcTemplate().getDataSource();
        if (ds != null) {
            try (Connection conn = ds.getConnection()) {
                String product = conn.getMetaData().getDatabaseProductName();
                detected = product != null && product.toLowerCase(Locale.ROOT).contains("postgresql");
            } catch (Exception ignored) {
                detected = false;
            }
        }
        isPostgreSql = detected;
        return detected;
    }

    /**
     * Marks all unread private notifications and inserts broadcast read receipts for the
     * authorized scope. On PostgreSQL, executes a single data-modifying CTE so both private
     * updates and broadcast receipt inserts share one exact MVCC snapshot without MAX(id)
     * sequence-gap races or REPEATABLE READ 40001 serialization failures.
     */
    public long markAllAsRead(long userId, Long projectId, boolean privileged, LocalDateTime readAt) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        params.addValue("userId", userId);
        params.addValue("readAt", Timestamp.valueOf(readAt));
        String projectPredicate = "";
        if (projectId != null) {
            params.addValue("projectId", projectId);
            projectPredicate = " AND (n.project_id IS NULL OR n.project_id = :projectId)";
        } else if (!privileged) {
            projectPredicate = " AND (n.project_id IS NULL OR n.project_id IN (SELECT p.id FROM projects p WHERE p.owner_id = :userId))";
        }

        if (isPostgreSql()) {
            String cteSql =
                    "WITH updated_private AS (" +
                    "  UPDATE notifications n " +
                    "  SET is_read = TRUE " +
                    "  WHERE n.user_id = :userId " +
                    "    AND n.is_read = FALSE" +
                    projectPredicate +
                    "  RETURNING n.notification_id" +
                    "), inserted_broadcasts AS (" +
                    "  INSERT INTO notification_read_receipts (notification_id, user_id, read_at) " +
                    "  SELECT n.notification_id, :userId, :readAt " +
                    "  FROM notifications n " +
                    "  WHERE n.user_id IS NULL" +
                    projectPredicate +
                    "    AND NOT EXISTS (" +
                    "      SELECT 1 FROM notification_read_receipts r " +
                    "      WHERE r.notification_id = n.notification_id AND r.user_id = :userId" +
                    "    ) " +
                    "  ON CONFLICT DO NOTHING " +
                    "  RETURNING notification_id" +
                    ") " +
                    "SELECT (SELECT COUNT(*) FROM updated_private) + (SELECT COUNT(*) FROM inserted_broadcasts)";
            Long total = jdbc.queryForObject(cteSql, params, Long.class);
            return total != null ? total : 0L;
        }

        // H2 fallback (H2 does not support PostgreSQL data-modifying CTEs).
        int privateUpdated = jdbc.update(
                "UPDATE notifications n SET is_read = TRUE WHERE n.user_id = :userId AND n.is_read = FALSE" + projectPredicate,
                params);
        int broadcastsInserted = jdbc.update(
                "INSERT INTO notification_read_receipts (notification_id, user_id, read_at) " +
                "SELECT n.notification_id, :userId, :readAt FROM notifications n " +
                "WHERE n.user_id IS NULL" + projectPredicate +
                " AND NOT EXISTS (SELECT 1 FROM notification_read_receipts r WHERE r.notification_id = n.notification_id AND r.user_id = :userId) " +
                "ON CONFLICT DO NOTHING",
                params);
        return privateUpdated + broadcastsInserted;
    }

    public record SqlQuery(String sql, MapSqlParameterSource params) {}

    public NotificationFeedResponse findFeed(
            long userId,
            Long projectId,
            boolean privileged,
            NotificationCursor.Parsed cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search,
            boolean groupByIncident) {
        SqlQuery query = buildFeedQuery(userId, projectId, privileged, cursor, limit, unreadOnly, tool, search, groupByIncident);
        return executePaged(query, limit, groupByIncident);
    }

    public NotificationFeedResponse findGroupFeed(
            long userId,
            long projectId,
            long incidentId,
            NotificationCursor.Parsed cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search) {
        SqlQuery query = buildGroupFeedQuery(userId, projectId, incidentId, cursor, limit, unreadOnly, tool, search);
        return executePaged(query, limit, false);
    }

    public NotificationSummaryResponse getSummary(long userId, Long projectId, boolean privileged) {
        SqlQuery aggQuery = buildSummaryAggregateQuery(userId, projectId, privileged);
        Map<String, Long> toolCounts = new LinkedHashMap<>();
        for (String t : TOOL_TABS) {
            toolCounts.put(t, 0L);
        }
        long[] totals = new long[3]; // total, unread, unreadAi
        jdbc.query(aggQuery.sql(), aggQuery.params(), rs -> {
            String tab = rs.getString("tool_tab");
            long total = rs.getLong("total_count");
            long unread = rs.getLong("unread_count");
            long unreadAi = rs.getLong("unread_ai_count");
            if (tab != null && toolCounts.containsKey(tab)) {
                toolCounts.put(tab, toolCounts.get(tab) + total);
            }
            totals[0] += total;
            totals[1] += unread;
            totals[2] += unreadAi;
        });

        NotificationItemDto latestAi = null;
        if (totals[2] > 0) {
            SqlQuery latestQuery = buildLatestUnreadAiQuery(userId, projectId, privileged);
            List<NotificationItemDto> found = jdbc.query(latestQuery.sql(), latestQuery.params(), ITEM_MAPPER);
            if (!found.isEmpty()) {
                latestAi = found.get(0);
            }
        }
        return new NotificationSummaryResponse(totals[0], totals[1], totals[2], latestAi, toolCounts);
    }

    public SqlQuery buildFeedQuery(
            long userId,
            Long projectId,
            boolean privileged,
            NotificationCursor.Parsed cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search,
            boolean groupByIncident) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        params.addValue("userId", userId);
        params.addValue("limitPlusOne", limit + 1);

        StringBuilder where = new StringBuilder();
        appendScopePredicate(where, params, userId, projectId, privileged);
        appendFilterPredicates(where, params, unreadOnly, tool, search);

        if (!groupByIncident) {
            if (cursor != null) {
                params.addValue("cursorCreatedAt", Timestamp.valueOf(cursor.createdAt()));
                params.addValue("cursorId", cursor.notificationId());
                where.append(" AND (n.created_at < :cursorCreatedAt ")
                        .append("OR (n.created_at = :cursorCreatedAt AND n.notification_id < :cursorId))");
            }
            String sql = "SELECT n.notification_id, n.project_id, n.incident_id, n.pipeline_run_id, " +
                    "n.title, n.message, n.source_type, n.type, " +
                    TOOL_CLASSIFICATION_SQL + " AS tool_tab, " +
                    "n.ai_explanation, n.ai_remediation, " +
                    EFFECTIVE_READ_SQL + " AS effective_read, " +
                    "n.created_at, " +
                    "1 AS group_count, " +
                    "CASE WHEN " + UNREAD_PREDICATE_SQL + " THEN 1 ELSE 0 END AS group_has_unread, " +
                    "n.created_at AS group_latest_created_at " +
                    "FROM notifications n " +
                    "LEFT JOIN notification_read_receipts r " +
                    "  ON r.notification_id = n.notification_id AND r.user_id = :userId " +
                    "WHERE " + where + " " +
                    "ORDER BY n.created_at DESC, n.notification_id DESC " +
                    "LIMIT :limitPlusOne";
            return new SqlQuery(sql, params);
        }

        StringBuilder outerWhere = new StringBuilder("rn = 1");
        if (cursor != null) {
            params.addValue("cursorCreatedAt", Timestamp.valueOf(cursor.createdAt()));
            params.addValue("cursorId", cursor.notificationId());
            outerWhere.append(" AND (created_at < :cursorCreatedAt ")
                    .append("OR (created_at = :cursorCreatedAt AND notification_id < :cursorId))");
        }

        // Group over the full authorized filtered dataset before keyset slicing so incidents spanning
        // multiple pages never duplicate and always report accurate groupCount and groupHasUnread.
        // Uses numeric partition columns (no string CONCAT/CAST) for portability and lower allocation.
        String sql = "SELECT notification_id, project_id, incident_id, pipeline_run_id, title, message, " +
                "       source_type, type, tool_tab, ai_explanation, ai_remediation, effective_read, " +
                "       created_at, group_count, group_has_unread, group_latest_created_at " +
                "FROM (" +
                "  SELECT f.notification_id, f.project_id, f.incident_id, f.pipeline_run_id, " +
                "         f.title, f.message, f.source_type, f.type, f.tool_tab, " +
                "         f.ai_explanation, f.ai_remediation, f.effective_read, f.created_at, " +
                "         COUNT(*) OVER (PARTITION BY f.grp_kind, f.grp_project_id, f.grp_target_id) AS group_count, " +
                "         MAX(CASE WHEN f.effective_read = FALSE THEN 1 ELSE 0 END) " +
                "           OVER (PARTITION BY f.grp_kind, f.grp_project_id, f.grp_target_id) AS group_has_unread, " +
                "         MAX(f.created_at) " +
                "           OVER (PARTITION BY f.grp_kind, f.grp_project_id, f.grp_target_id) AS group_latest_created_at, " +
                "         ROW_NUMBER() OVER (PARTITION BY f.grp_kind, f.grp_project_id, f.grp_target_id " +
                "           ORDER BY f.created_at DESC, f.notification_id DESC) AS rn " +
                "  FROM (" +
                "    SELECT n.notification_id, n.project_id, n.incident_id, n.pipeline_run_id, " +
                "           n.title, n.message, n.source_type, n.type, n.ai_explanation, n.ai_remediation, " +
                "           n.created_at, " +
                "           " + TOOL_CLASSIFICATION_SQL + " AS tool_tab, " +
                "           " + EFFECTIVE_READ_SQL + " AS effective_read, " +
                "           CASE WHEN n.project_id IS NOT NULL AND n.incident_id IS NOT NULL THEN 1 ELSE 0 END AS grp_kind, " +
                "           CASE WHEN n.project_id IS NOT NULL AND n.incident_id IS NOT NULL THEN n.project_id ELSE 0 END AS grp_project_id, " +
                "           CASE WHEN n.project_id IS NOT NULL AND n.incident_id IS NOT NULL THEN n.incident_id ELSE n.notification_id END AS grp_target_id " +
                "    FROM notifications n " +
                "    LEFT JOIN notification_read_receipts r " +
                "      ON r.notification_id = n.notification_id AND r.user_id = :userId " +
                "    WHERE " + where +
                "  ) f" +
                ") ranked " +
                "WHERE " + outerWhere + " " +
                "ORDER BY created_at DESC, notification_id DESC " +
                "LIMIT :limitPlusOne";
        return new SqlQuery(sql, params);
    }

    public SqlQuery buildGroupFeedQuery(
            long userId,
            long projectId,
            long incidentId,
            NotificationCursor.Parsed cursor,
            int limit,
            boolean unreadOnly,
            String tool,
            String search) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        params.addValue("userId", userId);
        params.addValue("projectId", projectId);
        params.addValue("incidentId", incidentId);
        params.addValue("limitPlusOne", limit + 1);

        StringBuilder where = new StringBuilder(
                "(n.user_id = :userId OR n.user_id IS NULL) " +
                "AND n.project_id = :projectId " +
                "AND n.incident_id = :incidentId");
        appendFilterPredicates(where, params, unreadOnly, tool, search);
        if (cursor != null) {
            params.addValue("cursorCreatedAt", Timestamp.valueOf(cursor.createdAt()));
            params.addValue("cursorId", cursor.notificationId());
            where.append(" AND (n.created_at < :cursorCreatedAt ")
                    .append("OR (n.created_at = :cursorCreatedAt AND n.notification_id < :cursorId))");
        }
        String sql = "SELECT n.notification_id, n.project_id, n.incident_id, n.pipeline_run_id, " +
                "n.title, n.message, n.source_type, n.type, " +
                TOOL_CLASSIFICATION_SQL + " AS tool_tab, " +
                "n.ai_explanation, n.ai_remediation, " +
                EFFECTIVE_READ_SQL + " AS effective_read, " +
                "n.created_at, " +
                "1 AS group_count, " +
                "CASE WHEN " + UNREAD_PREDICATE_SQL + " THEN 1 ELSE 0 END AS group_has_unread, " +
                "n.created_at AS group_latest_created_at " +
                "FROM notifications n " +
                "LEFT JOIN notification_read_receipts r " +
                "  ON r.notification_id = n.notification_id AND r.user_id = :userId " +
                "WHERE " + where + " " +
                "ORDER BY n.created_at DESC, n.notification_id DESC " +
                "LIMIT :limitPlusOne";
        return new SqlQuery(sql, params);
    }

    public SqlQuery buildSummaryAggregateQuery(long userId, Long projectId, boolean privileged) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        params.addValue("userId", userId);
        StringBuilder where = new StringBuilder();
        appendScopePredicate(where, params, userId, projectId, privileged);
        String sql = "SELECT tool_tab, " +
                "COUNT(*) AS total_count, " +
                "SUM(CASE WHEN is_unread THEN 1 ELSE 0 END) AS unread_count, " +
                "SUM(CASE WHEN is_unread AND is_ai THEN 1 ELSE 0 END) AS unread_ai_count " +
                "FROM (" +
                "  SELECT " + TOOL_CLASSIFICATION_SQL + " AS tool_tab, " +
                "         " + UNREAD_PREDICATE_SQL + " AS is_unread, " +
                "         " + IS_AI_ALERT_SQL + " AS is_ai " +
                "  FROM notifications n " +
                "  LEFT JOIN notification_read_receipts r " +
                "    ON r.notification_id = n.notification_id AND r.user_id = :userId " +
                "  WHERE " + where +
                ") s " +
                "GROUP BY tool_tab";
        return new SqlQuery(sql, params);
    }

    public SqlQuery buildLatestUnreadAiQuery(long userId, Long projectId, boolean privileged) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        params.addValue("userId", userId);
        StringBuilder where = new StringBuilder();
        appendScopePredicate(where, params, userId, projectId, privileged);
        String sql = "SELECT n.notification_id, n.project_id, n.incident_id, n.pipeline_run_id, " +
                "n.title, n.message, n.source_type, n.type, " +
                TOOL_CLASSIFICATION_SQL + " AS tool_tab, " +
                "n.ai_explanation, n.ai_remediation, " +
                "FALSE AS effective_read, " +
                "n.created_at, " +
                "1 AS group_count, " +
                "1 AS group_has_unread, " +
                "n.created_at AS group_latest_created_at " +
                "FROM notifications n " +
                "LEFT JOIN notification_read_receipts r " +
                "  ON r.notification_id = n.notification_id AND r.user_id = :userId " +
                "WHERE " + where +
                "  AND " + UNREAD_PREDICATE_SQL +
                "  AND " + IS_AI_ALERT_SQL + " " +
                "ORDER BY n.created_at DESC, n.notification_id DESC " +
                "LIMIT 1";
        return new SqlQuery(sql, params);
    }

    private NotificationFeedResponse executePaged(SqlQuery query, int limit, boolean grouped) {
        List<NotificationItemDto> rows = jdbc.query(query.sql(), query.params(), ITEM_MAPPER);
        boolean hasMore = rows.size() > limit;
        List<NotificationItemDto> page = hasMore ? rows.subList(0, limit) : rows;
        String nextCursor = null;
        if (hasMore && !page.isEmpty()) {
            NotificationItemDto last = page.get(page.size() - 1);
            nextCursor = NotificationCursor.encode(last.getCreatedAt(), last.getNotificationId(), grouped);
        }
        return new NotificationFeedResponse(List.copyOf(page), nextCursor, hasMore);
    }

    private static void appendScopePredicate(
            StringBuilder where,
            MapSqlParameterSource params,
            long userId,
            Long projectId,
            boolean privileged) {
        where.append("(n.user_id = :userId OR n.user_id IS NULL)");
        if (projectId != null) {
            params.addValue("projectId", projectId);
            where.append(" AND (n.project_id IS NULL OR n.project_id = :projectId)");
        } else if (!privileged) {
            where.append(" AND (n.project_id IS NULL OR n.project_id IN (SELECT p.id FROM projects p WHERE p.owner_id = :userId))");
        }
    }

    private static void appendFilterPredicates(
            StringBuilder where,
            MapSqlParameterSource params,
            boolean unreadOnly,
            String tool,
            String search) {
        if (unreadOnly) {
            where.append(" AND ").append(UNREAD_PREDICATE_SQL);
        }
        if (tool != null) {
            params.addValue("tool", tool);
            where.append(" AND (").append(TOOL_CLASSIFICATION_SQL).append(") = :tool");
        }
        if (search != null) {
            params.addValue("search", "%" + escapeLike(search.toLowerCase(Locale.ROOT)) + "%");
            where.append(" AND ").append(SEARCH_PREDICATE_SQL);
        }
    }

    static String escapeLike(String literal) {
        return literal
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }
}

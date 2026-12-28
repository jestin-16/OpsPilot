package com.opspilot.repository;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.notification.ChannelDeliveryResult;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

/**
 * Executes short-transaction, database-filtered retry claims with bounded leases and
 * fencing tokens so overlapping schedulers never hold DB locks during network calls
 * or claim the same delivery simultaneously.
 */
@Repository
public class NotificationDeliveryClaimRepository {

    public static final int MAX_BATCH_SIZE = 100;
    public static final String STATUS_FAILED = "FAILED";
    public static final String STATUS_RETRYING = "RETRYING";
    public static final String STATUS_DELIVERED = "DELIVERED";
    public static final String STATUS_FAILED_PERMANENT = "FAILED_PERMANENT";
    public static final String STATUS_CANCELLED = "CANCELLED";

    private static final String CHANNEL_SELECTED_SQL = """
            CONCAT(',', UPPER(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.selected_channels, ''), ' ', ''), CHR(9), ''), CHR(10), ''), CHR(13), '')), ',')
                LIKE CONCAT('%,', UPPER(d.channel), ',%')
            """;

    private static final String ELIGIBILITY_WHERE = """
            WHERE (
                    (d.status = 'FAILED' AND COALESCE(d.retry_count, 0) < 3)
                 OR (d.status = 'RETRYING' AND COALESCE(d.retry_count, 0) < 3
                     AND (d.lease_expires_at IS NULL OR d.lease_expires_at <= :now))
                  )
              AND d.channel <> 'IN_APP'
              AND p.enabled = TRUE
              AND\s""" + CHANNEL_SELECTED_SQL + """
              AND (
                    d.last_attempt_at IS NULL
                 OR (COALESCE(d.retry_count, 0) <= 1 AND d.last_attempt_at <= :cutoff2m)
                 OR (COALESCE(d.retry_count, 0) = 2 AND d.last_attempt_at <= :cutoff10m)
                  )
            """;

    private static final String POSTGRES_CLAIM_SQL = """
            WITH candidates AS (
                SELECT d.id, d.last_attempt_at AS orig_last_attempt_at, p.project_id AS policy_project_id
                FROM notification_deliveries d
                INNER JOIN notification_policies p ON p.id = d.policy_id
            """ + ELIGIBILITY_WHERE + """
                ORDER BY d.last_attempt_at ASC NULLS FIRST, d.id ASC
                LIMIT :limit
                FOR UPDATE OF d SKIP LOCKED
            ),
            claimed AS (
                UPDATE notification_deliveries d
                SET status = 'RETRYING',
                    retry_count = COALESCE(d.retry_count, 0) + 1,
                    last_attempt_at = :now,
                    claimed_at = :now,
                    claim_token = :claimToken,
                    lease_expires_at = :leaseExpiresAt
                FROM candidates c
                WHERE d.id = c.id
                RETURNING d.id, d.policy_id, d.event_id, d.channel, d.message, d.status,
                          d.retry_count, d.last_attempt_at, d.error_message,
                          d.claimed_at, d.claim_token, d.lease_expires_at,
                          c.orig_last_attempt_at, c.policy_project_id
            )
            SELECT * FROM claimed
            ORDER BY orig_last_attempt_at ASC NULLS FIRST, id ASC
            """;

    private static final String GENERIC_SELECT_SQL = """
            SELECT d.id, d.policy_id, d.event_id, d.channel, d.message, d.status,
                   d.retry_count, d.last_attempt_at, d.error_message,
                   d.claimed_at, d.claim_token, d.lease_expires_at,
                   d.last_attempt_at AS orig_last_attempt_at,
                   p.project_id AS policy_project_id
            FROM notification_deliveries d
            INNER JOIN notification_policies p ON p.id = d.policy_id
            """ + ELIGIBILITY_WHERE + """
            ORDER BY d.last_attempt_at ASC NULLS FIRST, d.id ASC
            LIMIT :limit
            FOR UPDATE
            """;

    private static final String GENERIC_UPDATE_CLAIM_SQL = """
            UPDATE notification_deliveries
            SET status = 'RETRYING',
                retry_count = COALESCE(retry_count, 0) + 1,
                last_attempt_at = :now,
                claimed_at = :now,
                claim_token = :claimToken,
                lease_expires_at = :leaseExpiresAt
            WHERE id = :id
            """;

    private static final String POSTGRES_PREPARE_DISPATCH_SQL = """
            UPDATE notification_deliveries d
            SET lease_expires_at = GREATEST(d.lease_expires_at, :renewedLeaseExpiresAt)
            FROM notification_policies p
            WHERE d.id = :id
              AND d.policy_id = p.id
              AND d.status = 'RETRYING'
              AND d.claim_token = :claimToken
              AND d.lease_expires_at > :now
              AND d.channel <> 'IN_APP'
              AND UPPER(d.channel) = UPPER(:expectedChannel)
              AND p.enabled = TRUE
              AND\s""" + CHANNEL_SELECTED_SQL + """
              AND (:verifyProjectId = FALSE OR p.project_id IS NOT DISTINCT FROM CAST(:expectedProjectId AS BIGINT))
            RETURNING d.id, d.policy_id, d.event_id, d.channel, d.message, d.status,
                      d.retry_count, d.last_attempt_at, d.error_message,
                      d.claimed_at, d.claim_token, d.lease_expires_at,
                      p.id AS p_id, p.project_id AS p_project_id, p.event_type AS p_event_type,
                      p.minimum_severity AS p_minimum_severity, p.enabled AS p_enabled,
                      p.selected_channels AS p_selected_channels, p.cooldown AS p_cooldown
            """;

    private static final String GENERIC_LOCK_DELIVERY_SQL = """
            SELECT d.id, d.policy_id, d.event_id, d.channel, d.message, d.status,
                   d.retry_count, d.last_attempt_at, d.error_message,
                   d.claimed_at, d.claim_token, d.lease_expires_at
            FROM notification_deliveries d
            WHERE d.id = :id
            FOR UPDATE
            """;

    private static final String GENERIC_LOAD_POLICY_SQL = """
            SELECT p.id AS p_id, p.project_id AS p_project_id, p.event_type AS p_event_type,
                   p.minimum_severity AS p_minimum_severity, p.enabled AS p_enabled,
                   p.selected_channels AS p_selected_channels, p.cooldown AS p_cooldown
            FROM notification_policies p
            WHERE p.id = :policyId
            """;

    private static final String GENERIC_RENEW_LEASE_SQL = """
            UPDATE notification_deliveries
            SET lease_expires_at = :renewedLeaseExpiresAt
            WHERE id = :id
              AND status = 'RETRYING'
              AND claim_token = :claimToken
              AND lease_expires_at > :now
            """;

    private static final String CANCEL_IF_STILL_OWNED_SQL = """
            UPDATE notification_deliveries
            SET status = 'CANCELLED',
                error_message = :errorMessage,
                claim_token = NULL,
                lease_expires_at = NULL
            WHERE id = :id
              AND status = 'RETRYING'
              AND claim_token = :claimToken
              AND lease_expires_at > :now
            """;

    private static final String FINALIZE_EXPIRED_EXHAUSTED_SQL = """
            UPDATE notification_deliveries
            SET status = 'FAILED',
                claim_token = NULL,
                lease_expires_at = NULL,
                error_message = 'Delivery attempt interrupted (lease expired)'
            WHERE id IN (
                SELECT id FROM notification_deliveries
                WHERE status = 'RETRYING'
                  AND COALESCE(retry_count, 0) >= 3
                  AND (lease_expires_at IS NULL OR lease_expires_at <= :now)
                ORDER BY lease_expires_at ASC NULLS FIRST, id ASC
                LIMIT :limit
            )
            """;

    private static final String FINALIZE_CLAIM_SQL = """
            UPDATE notification_deliveries
            SET status = :status,
                error_message = :errorMessage,
                claim_token = NULL,
                lease_expires_at = NULL
            WHERE id = :id
              AND status = 'RETRYING'
              AND claim_token = :claimToken
            """;

    public record ClaimedDelivery(NotificationDelivery delivery, Long policyProjectId) {}

    public enum PreDispatchOutcome {
        AUTHORIZED,
        POLICY_INVALID,
        CLAIM_LOST
    }

    public record PreDispatchResult(
            PreDispatchOutcome outcome,
            NotificationDelivery delivery,
            NotificationPolicy policy) {

        public static PreDispatchResult authorized(NotificationDelivery delivery, NotificationPolicy policy) {
            return new PreDispatchResult(PreDispatchOutcome.AUTHORIZED, delivery, policy);
        }

        public static PreDispatchResult policyInvalid() {
            return new PreDispatchResult(PreDispatchOutcome.POLICY_INVALID, null, null);
        }

        public static PreDispatchResult claimLost() {
            return new PreDispatchResult(PreDispatchOutcome.CLAIM_LOST, null, null);
        }
    }

    private final NamedParameterJdbcTemplate jdbc;
    private final boolean postgresql;

    public NotificationDeliveryClaimRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.postgresql = detectPostgreSql(jdbc);
    }

    public boolean isPostgreSql() {
        return postgresql;
    }

    private static boolean detectPostgreSql(NamedParameterJdbcTemplate jdbc) {
        DataSource ds = jdbc.getJdbcTemplate().getDataSource();
        if (ds == null) return false;
        try (Connection conn = ds.getConnection()) {
            String product = conn.getMetaData().getDatabaseProductName();
            return product != null && product.toLowerCase().contains("postgresql");
        } catch (SQLException e) {
            return false;
        }
    }

    /**
     * Finalizes crashed final-attempt rows (retry_count >= 3) whose lease has expired so they
     * do not stay stuck in RETRYING indefinitely. Bounded to MAX_BATCH_SIZE rows per sweep.
     */
    @Transactional
    public int finalizeExpiredExhaustedRetries(LocalDateTime now, int limit) {
        int boundedLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, limit));
        return jdbc.update(FINALIZE_EXPIRED_EXHAUSTED_SQL, new MapSqlParameterSource()
                .addValue("now", Timestamp.valueOf(now))
                .addValue("limit", boundedLimit));
    }

    /**
     * Claims up to {@code limit} (capped at 100) retry-eligible external deliveries inside a
     * single short transaction using FOR UPDATE SKIP LOCKED on PostgreSQL and a bounded lease.
     */
    @Transactional
    public List<NotificationDelivery> claimDueRetryDeliveries(
            LocalDateTime now,
            int limit,
            Duration leaseDuration) {
        return claimDueRetryDeliveriesWithPolicySnapshot(now, limit, leaseDuration).stream()
                .map(ClaimedDelivery::delivery)
                .toList();
    }

    /**
     * Claims up to {@code limit} (capped at 100) retry-eligible external deliveries and captures
     * each policy's {@code project_id} in the same query so pre-dispatch validation can reject
     * cross-project policy reassignment without additional entity reads.
     */
    @Transactional
    public List<ClaimedDelivery> claimDueRetryDeliveriesWithPolicySnapshot(
            LocalDateTime now,
            int limit,
            Duration leaseDuration) {
        int boundedLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, limit));
        String claimToken = UUID.randomUUID().toString();
        LocalDateTime leaseExpiresAt = now.plus(leaseDuration);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("now", Timestamp.valueOf(now))
                .addValue("cutoff2m", Timestamp.valueOf(now.minusMinutes(2)))
                .addValue("cutoff10m", Timestamp.valueOf(now.minusMinutes(10)))
                .addValue("limit", boundedLimit)
                .addValue("claimToken", claimToken)
                .addValue("leaseExpiresAt", Timestamp.valueOf(leaseExpiresAt));

        if (postgresql) {
            return jdbc.query(POSTGRES_CLAIM_SQL, params, (rs, rowNum) -> {
                long projectId = rs.getLong("policy_project_id");
                Long policyProjectId = rs.wasNull() ? null : projectId;
                return new ClaimedDelivery(mapDelivery(rs), policyProjectId);
            });
        }

        List<ClaimCandidate> candidates = jdbc.query(GENERIC_SELECT_SQL, params, (rs, rowNum) -> {
            long projectId = rs.getLong("policy_project_id");
            Long policyProjectId = rs.wasNull() ? null : projectId;
            return new ClaimCandidate(
                    mapDelivery(rs),
                    toLocalDateTime(rs.getTimestamp("orig_last_attempt_at")),
                    policyProjectId);
        });
        for (ClaimCandidate candidate : candidates) {
            NotificationDelivery d = candidate.delivery();
            int nextRetry = (d.getRetryCount() == null ? 0 : d.getRetryCount()) + 1;
            jdbc.update(GENERIC_UPDATE_CLAIM_SQL, new MapSqlParameterSource()
                    .addValue("id", d.getId())
                    .addValue("now", Timestamp.valueOf(now))
                    .addValue("claimToken", claimToken)
                    .addValue("leaseExpiresAt", Timestamp.valueOf(leaseExpiresAt)));
            d.setStatus(STATUS_RETRYING);
            d.setRetryCount(nextRetry);
            d.setLastAttemptAt(now);
            d.setClaimedAt(now);
            d.setClaimToken(claimToken);
            d.setLeaseExpiresAt(leaseExpiresAt);
        }
        return candidates.stream()
                .sorted(Comparator
                        .comparing(ClaimCandidate::origLastAttemptAt, Comparator.nullsFirst(Comparator.naturalOrder()))
                        .thenComparing(c -> c.delivery().getId(), Comparator.nullsLast(Comparator.naturalOrder())))
                .map(c -> new ClaimedDelivery(c.delivery(), c.policyProjectId()))
                .toList();
    }

    /**
     * Atomically verifies claim ownership ({@code status = 'RETRYING'}, exact {@code claim_token},
     * unexpired {@code lease_expires_at > now}) and current policy validity immediately before
     * external dispatch, renewing the bounded lease and returning the freshly loaded policy
     * configuration in a single short transaction. No locks remain open during network calls.
     */
    @Transactional
    public PreDispatchResult prepareForExternalDispatch(
            Long id,
            String claimToken,
            String expectedChannel,
            boolean verifyProjectId,
            Long expectedProjectId,
            LocalDateTime now,
            Duration leaseDuration) {
        if (id == null || claimToken == null || claimToken.isBlank()
                || expectedChannel == null || expectedChannel.isBlank()
                || now == null || leaseDuration == null) {
            return PreDispatchResult.claimLost();
        }
        LocalDateTime renewedLeaseExpiresAt = now.plus(leaseDuration);

        if (postgresql) {
            MapSqlParameterSource params = new MapSqlParameterSource()
                    .addValue("id", id)
                    .addValue("claimToken", claimToken)
                    .addValue("expectedChannel", expectedChannel)
                    .addValue("verifyProjectId", verifyProjectId)
                    .addValue("expectedProjectId", expectedProjectId, Types.BIGINT)
                    .addValue("now", Timestamp.valueOf(now))
                    .addValue("renewedLeaseExpiresAt", Timestamp.valueOf(renewedLeaseExpiresAt));

            List<PreDispatchResult> authorized = jdbc.query(
                    POSTGRES_PREPARE_DISPATCH_SQL,
                    params,
                    (rs, rowNum) -> PreDispatchResult.authorized(mapDelivery(rs), mapPolicy(rs)));
            if (!authorized.isEmpty()) {
                return authorized.get(0);
            }
            boolean cancelled = cancelIfStillOwned(
                    id,
                    claimToken,
                    now,
                    "Skipped: policy disabled, missing, project changed, or channel removed");
            return cancelled ? PreDispatchResult.policyInvalid() : PreDispatchResult.claimLost();
        }

        List<NotificationDelivery> locked = jdbc.query(
                GENERIC_LOCK_DELIVERY_SQL,
                new MapSqlParameterSource().addValue("id", id),
                (rs, rowNum) -> mapDelivery(rs));
        if (locked.isEmpty()) {
            return PreDispatchResult.claimLost();
        }
        NotificationDelivery delivery = locked.get(0);
        if (!STATUS_RETRYING.equals(delivery.getStatus())
                || !claimToken.equals(delivery.getClaimToken())
                || delivery.getLeaseExpiresAt() == null
                || !delivery.getLeaseExpiresAt().isAfter(now)) {
            return PreDispatchResult.claimLost();
        }

        boolean channelValid = delivery.getChannel() != null
                && !"IN_APP".equalsIgnoreCase(delivery.getChannel())
                && delivery.getChannel().equalsIgnoreCase(expectedChannel);
        NotificationPolicy policy = null;
        if (channelValid && delivery.getPolicyId() != null) {
            List<NotificationPolicy> policies = jdbc.query(
                    GENERIC_LOAD_POLICY_SQL,
                    new MapSqlParameterSource().addValue("policyId", delivery.getPolicyId()),
                    (rs, rowNum) -> mapPolicy(rs));
            if (!policies.isEmpty()) {
                policy = policies.get(0);
            }
        }

        boolean policyValid = channelValid
                && policy != null
                && Boolean.TRUE.equals(policy.getEnabled())
                && isChannelSelected(policy, delivery.getChannel())
                && (!verifyProjectId || Objects.equals(expectedProjectId, policy.getProjectId()));
        if (!policyValid) {
            boolean cancelled = cancelIfStillOwned(
                    id,
                    claimToken,
                    now,
                    "Skipped: policy disabled, missing, project changed, or channel removed");
            return cancelled ? PreDispatchResult.policyInvalid() : PreDispatchResult.claimLost();
        }

        LocalDateTime effectiveLease = delivery.getLeaseExpiresAt().isAfter(renewedLeaseExpiresAt)
                ? delivery.getLeaseExpiresAt()
                : renewedLeaseExpiresAt;
        int renewed = jdbc.update(GENERIC_RENEW_LEASE_SQL, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("claimToken", claimToken)
                .addValue("now", Timestamp.valueOf(now))
                .addValue("renewedLeaseExpiresAt", Timestamp.valueOf(effectiveLease)));
        if (renewed != 1) {
            return PreDispatchResult.claimLost();
        }
        delivery.setLeaseExpiresAt(effectiveLease);
        return PreDispatchResult.authorized(delivery, policy);
    }

    /**
     * Cancels a delivery only if the caller still owns the active RETRYING claim with an
     * unexpired lease, preventing stale workers from overwriting reclaimed or finalized rows.
     */
    @Transactional
    public boolean cancelIfStillOwned(Long id, String claimToken, LocalDateTime now, String errorMessage) {
        if (id == null || claimToken == null || claimToken.isBlank() || now == null) {
            return false;
        }
        String safeError = ChannelDeliveryResult.sanitize(errorMessage, "Cancelled before dispatch");
        int updated = jdbc.update(CANCEL_IF_STILL_OWNED_SQL, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("claimToken", claimToken)
                .addValue("now", Timestamp.valueOf(now))
                .addValue("errorMessage", safeError));
        return updated == 1;
    }

    /**
     * Fenced finalization after external delivery completes. Returns false if another worker
     * already reclaimed or finalized the row after lease expiration.
     */
    @Transactional
    public boolean finalizeClaimedDelivery(Long id, String claimToken, String status, String errorMessage) {
        String safeError = errorMessage == null ? null : ChannelDeliveryResult.sanitize(errorMessage, "Delivery failed");
        int updated = jdbc.update(FINALIZE_CLAIM_SQL, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("claimToken", claimToken)
                .addValue("status", status)
                .addValue("errorMessage", safeError));
        return updated == 1;
    }

    private record ClaimCandidate(NotificationDelivery delivery, LocalDateTime origLastAttemptAt, Long policyProjectId) {}

    private static boolean isChannelSelected(NotificationPolicy policy, String channelName) {
        if (policy == null || policy.getSelectedChannels() == null || channelName == null) {
            return false;
        }
        String target = channelName.trim().toUpperCase(Locale.ROOT);
        if (target.isEmpty()) {
            return false;
        }
        for (String token : policy.getSelectedChannels().split(",")) {
            if (token.trim().toUpperCase(Locale.ROOT).equals(target)) {
                return true;
            }
        }
        return false;
    }

    private static NotificationPolicy mapPolicy(ResultSet rs) throws SQLException {
        NotificationPolicy p = new NotificationPolicy();
        p.setId(rs.getLong("p_id"));
        long projectId = rs.getLong("p_project_id");
        p.setProjectId(rs.wasNull() ? null : projectId);
        p.setEventType(rs.getString("p_event_type"));
        p.setMinimumSeverity(rs.getString("p_minimum_severity"));
        p.setEnabled(rs.getBoolean("p_enabled"));
        p.setSelectedChannels(rs.getString("p_selected_channels"));
        int cooldown = rs.getInt("p_cooldown");
        p.setCooldown(rs.wasNull() ? 0 : cooldown);
        return p;
    }

    private static NotificationDelivery mapDelivery(ResultSet rs) throws SQLException {
        NotificationDelivery d = new NotificationDelivery();
        d.setId(rs.getLong("id"));
        long policyId = rs.getLong("policy_id");
        d.setPolicyId(rs.wasNull() ? null : policyId);
        d.setEventId(rs.getString("event_id"));
        d.setChannel(rs.getString("channel"));
        d.setMessage(rs.getString("message"));
        d.setStatus(rs.getString("status"));
        int retryCount = rs.getInt("retry_count");
        d.setRetryCount(rs.wasNull() ? 0 : retryCount);
        d.setLastAttemptAt(toLocalDateTime(rs.getTimestamp("last_attempt_at")));
        d.setErrorMessage(rs.getString("error_message"));
        d.setClaimedAt(toLocalDateTime(rs.getTimestamp("claimed_at")));
        d.setClaimToken(rs.getString("claim_token"));
        d.setLeaseExpiresAt(toLocalDateTime(rs.getTimestamp("lease_expires_at")));
        return d;
    }

    private static LocalDateTime toLocalDateTime(Timestamp ts) {
        return ts == null ? null : ts.toLocalDateTime();
    }
}

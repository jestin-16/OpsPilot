package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.security.ProjectScope;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.validation.FormChecks;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class SloService {

    public record SloRequest(
            String name,
            String service,
            String environment,
            UUID sourceId,
            String probeUrl,
            BigDecimal availabilityTarget,
            Integer latencyTargetMs,
            BigDecimal errorRateMaxPct,
            Integer windowHours
    ) {}

    public record ProbeSample(int success, double latencyMs) {}

    public record BreachAttribution(
            Long id,
            Long sloId,
            String breachType,
            BigDecimal observedValue,
            BigDecimal targetValue,
            BigDecimal burnRate,
            Long attributedDeploymentId,
            Long attributedIncidentId,
            String attributionSummary,
            LocalDateTime detectedAt
    ) {}

    public record SloStatus(
            Long id,
            Long projectId,
            String name,
            String service,
            String environment,
            UUID sourceId,
            String probeUrl,
            BigDecimal availabilityTarget,
            int latencyTargetMs,
            BigDecimal errorRateMaxPct,
            int windowHours,
            boolean telemetryAvailable,
            Double currentAvailabilityPct,
            Double currentErrorRatePct,
            Double currentLatencyMs,
            Double burnRate,
            boolean breaching,
            List<BreachAttribution> recentBreaches
    ) {}

    private static final Logger log = LoggerFactory.getLogger(SloService.class);

    private final JdbcTemplate db;
    private final ProjectScope scope;
    private final ProjectMetrics metrics;
    private final ErrorNotificationAiService errorNotificationAiService;
    private Clock clock = Clock.systemDefaultZone();

    public SloService(JdbcTemplate db, ProjectScope scope, ProjectMetrics metrics) {
        this(db, scope, metrics, null);
    }

    @Autowired
    public SloService(JdbcTemplate db, ProjectScope scope, ProjectMetrics metrics,
                      @Autowired(required = false) ErrorNotificationAiService errorNotificationAiService) {
        this.db = db;
        this.scope = scope;
        this.metrics = metrics;
        this.errorNotificationAiService = errorNotificationAiService;
    }

    void setClock(Clock clock) {
        this.clock = clock != null ? clock : Clock.systemDefaultZone();
    }

    @Transactional
    public List<SloStatus> listAndEvaluate(long projectId, User user) {
        scope.require(projectId, user);
        List<SloRow> rows = loadObjectives(projectId);
        List<SloStatus> result = new ArrayList<>();
        for (SloRow row : rows) {
            String sourceName = row.sourceId() == null ? row.service() : resolveSourceName(projectId, row.sourceId(), row.service());
            ProjectMetrics.SloSnapshot snap = metrics.sloSnapshot(projectId, sourceName, row.environment(), row.windowHours());
            Double burnRate = null;
            boolean breaching = false;
            if (snap.telemetryAvailable()) {
                if (snap.availabilityPct() != null) {
                    double allowedErr = Math.max(0.001, 100.0 - row.availabilityTarget().doubleValue());
                    double actualErr = 100.0 - snap.availabilityPct();
                    burnRate = actualErr / allowedErr;
                    if (snap.availabilityPct() < row.availabilityTarget().doubleValue()) {
                        breaching = true;
                        recordAttributedBreach(row, "AVAILABILITY", snap.availabilityPct(),
                                row.availabilityTarget().doubleValue(), burnRate);
                    }
                }
                if (snap.avgLatencyMs() != null && snap.avgLatencyMs() > row.latencyTargetMs()) {
                    breaching = true;
                    double latBurn = snap.avgLatencyMs() / Math.max(1.0, row.latencyTargetMs());
                    burnRate = burnRate == null ? latBurn : Math.max(burnRate, latBurn);
                    recordAttributedBreach(row, "LATENCY", snap.avgLatencyMs(), row.latencyTargetMs(), latBurn);
                }
                if (snap.errorRatePct() != null && snap.errorRatePct() > row.errorRateMaxPct().doubleValue()) {
                    breaching = true;
                    double errBurn = snap.errorRatePct() / Math.max(0.001, row.errorRateMaxPct().doubleValue());
                    burnRate = burnRate == null ? errBurn : Math.max(burnRate, errBurn);
                    recordAttributedBreach(row, "ERROR_BUDGET", snap.errorRatePct(),
                            row.errorRateMaxPct().doubleValue(), errBurn);
                }
            }
            List<BreachAttribution> breaches = loadBreaches(row.id());
            result.add(new SloStatus(
                    row.id(), row.projectId(), row.name(), row.service(), row.environment(),
                    row.sourceId(), row.probeUrl(), row.availabilityTarget(), row.latencyTargetMs(),
                    row.errorRateMaxPct(), row.windowHours(), snap.telemetryAvailable(),
                    snap.availabilityPct(), snap.errorRatePct(), snap.avgLatencyMs(),
                    burnRate, breaching, breaches
            ));
        }
        return result;
    }

    @Transactional
    public SloStatus create(long projectId, SloRequest request, User user) {
        scope.require(projectId, user);
        Validated validated = validate(projectId, request);
        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        Timestamp ts = Timestamp.valueOf(now);
        var keyHolder = new GeneratedKeyHolder();
        db.update(connection -> {
            PreparedStatement ps = connection.prepareStatement("""
                    INSERT INTO slo_objectives (
                        project_id, name, service, environment, source_id, probe_url,
                        availability_target, latency_target_ms, error_rate_max_pct, window_hours, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, new String[]{"id"});
            ps.setLong(1, projectId);
            ps.setString(2, validated.name());
            ps.setString(3, validated.service());
            ps.setString(4, validated.environment());
            if (validated.sourceId() != null) ps.setObject(5, validated.sourceId());
            else ps.setNull(5, Types.OTHER);
            if (validated.probeUrl() != null) ps.setString(6, validated.probeUrl());
            else ps.setNull(6, Types.VARCHAR);
            ps.setBigDecimal(7, validated.availabilityTarget());
            ps.setInt(8, validated.latencyTargetMs());
            ps.setBigDecimal(9, validated.errorRateMaxPct());
            ps.setInt(10, validated.windowHours());
            ps.setTimestamp(11, ts);
            ps.setTimestamp(12, ts);
            return ps;
        }, keyHolder);
        long createdId = keyHolder.getKey() != null ? keyHolder.getKey().longValue() : -1L;
        return listAndEvaluate(projectId, user).stream()
                .filter(s -> createdId <= 0 || s.id() == createdId)
                .reduce((first, second) -> second)
                .orElseThrow();
    }

    @Transactional
    public SloStatus update(long projectId, long sloId, SloRequest request, User user) {
        scope.require(projectId, user);
        Validated validated = validate(projectId, request);
        int updated = db.update("""
                UPDATE slo_objectives
                SET name = ?, service = ?, environment = ?, source_id = ?, probe_url = ?,
                    availability_target = ?, latency_target_ms = ?, error_rate_max_pct = ?,
                    window_hours = ?, updated_at = ?
                WHERE id = ? AND project_id = ?
                """,
                validated.name(), validated.service(), validated.environment(),
                validated.sourceId(), validated.probeUrl(),
                validated.availabilityTarget(), validated.latencyTargetMs(),
                validated.errorRateMaxPct(), validated.windowHours(),
                Timestamp.valueOf(LocalDateTime.now().truncatedTo(ChronoUnit.MICROS)),
                sloId, projectId);
        if (updated == 0) {
            throw new ResourceNotFoundException("SLO objective not found");
        }
        return listAndEvaluate(projectId, user).stream()
                .filter(s -> s.id() == sloId)
                .findFirst()
                .orElseThrow();
    }

    @Transactional
    public void delete(long projectId, long sloId, User user) {
        scope.require(projectId, user);
        int deleted = db.update("DELETE FROM slo_objectives WHERE id = ? AND project_id = ?", sloId, projectId);
        if (deleted == 0) {
            throw new ResourceNotFoundException("SLO objective not found");
        }
    }

    @Transactional
    public SloStatus evaluateProbeSamples(long projectId, long sloId, List<ProbeSample> samples, User user) {
        scope.require(projectId, user);
        return evaluateProbeSamplesInternal(projectId, sloId, samples);
    }

    /** Internal scheduler path for automated Blackbox SLO checks (no user principal). */
    @Transactional
    public SloStatus evaluateScheduledProbeSamples(long projectId, long sloId, List<ProbeSample> samples) {
        return evaluateProbeSamplesInternal(projectId, sloId, samples);
    }

    private SloStatus evaluateProbeSamplesInternal(long projectId, long sloId, List<ProbeSample> samples) {
        if (samples == null || samples.isEmpty()) {
            throw new IllegalArgumentException("At least one probe sample is required");
        }
        SloRow row = loadObjectives(projectId).stream()
                .filter(s -> s.id() == sloId)
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("SLO objective not found"));

        int total = samples.size();
        long okWithinLimit = samples.stream()
                .filter(s -> s.success() == 1 && s.latencyMs() > 0 && s.latencyMs() <= row.latencyTargetMs())
                .count();
        long failedCount = samples.stream().filter(s -> s.success() != 1).count();
        OptionalDouble avgLatencyOpt = samples.stream()
                .mapToDouble(ProbeSample::latencyMs)
                .filter(ms -> ms > 0)
                .average();
        Double avgLatency = avgLatencyOpt.isPresent() ? avgLatencyOpt.getAsDouble() : null;
        double metPct = 100.0 * okWithinLimit / total;
        double errPct = 100.0 * failedCount / total;
        double allowedErr = Math.max(0.001, 100.0 - row.availabilityTarget().doubleValue());
        double burnRate = (100.0 - metPct) / allowedErr;
        boolean latencyBreach = avgLatency != null && avgLatency > row.latencyTargetMs();
        boolean breaching = metPct < row.availabilityTarget().doubleValue() || latencyBreach;

        if (breaching) {
            String breachType = latencyBreach && failedCount == 0 ? "LATENCY" : "AVAILABILITY";
            double observed = "LATENCY".equals(breachType) ? avgLatency : metPct;
            double target = "LATENCY".equals(breachType) ? row.latencyTargetMs() : row.availabilityTarget().doubleValue();
            recordAttributedBreach(row, breachType, observed, target, burnRate);
        }

        return new SloStatus(
                row.id(), row.projectId(), row.name(), row.service(), row.environment(),
                row.sourceId(), row.probeUrl(), row.availabilityTarget(), row.latencyTargetMs(),
                row.errorRateMaxPct(), row.windowHours(), true,
                metPct, errPct, avgLatency, burnRate, breaching, loadBreaches(row.id())
        );
    }

    private void recordAttributedBreach(SloRow row, String breachType, double observed, double target, double burnRate) {
        LocalDateTime now = LocalDateTime.now(clock).truncatedTo(ChronoUnit.MICROS);
        Integer recent = db.queryForObject("""
                SELECT COUNT(*) FROM slo_breach_attributions
                WHERE slo_id = ? AND breach_type = ? AND detected_at >= ?
                """, Integer.class, row.id(), breachType, Timestamp.valueOf(now.minusMinutes(15)));
        if (recent != null && recent > 0) return;

        LocalDateTime changeWindowStart = now.minusHours(2);
        List<Map<String, Object>> recentDeployments = db.queryForList("""
                SELECT id, version, environment, service, status, deployed_at
                FROM deployments
                WHERE project_id = ? AND source <> 'SIMULATED' AND deployed_at >= ?
                ORDER BY CASE WHEN LOWER(COALESCE(service,'')) = LOWER(?) THEN 0 ELSE 1 END,
                         CASE WHEN LOWER(environment) = LOWER(?) THEN 0 ELSE 1 END,
                         deployed_at DESC, id DESC
                LIMIT 1
                """, row.projectId(), Timestamp.valueOf(changeWindowStart), row.service(), row.environment());

        List<Map<String, Object>> recentIncidents = db.queryForList("""
                SELECT id, title, severity, status, affected_service
                FROM incidents
                WHERE project_id = ? AND (status IN ('OPEN','INVESTIGATING','MITIGATED') OR created_at >= ?)
                ORDER BY CASE WHEN LOWER(COALESCE(affected_service,'')) = LOWER(?) THEN 0 ELSE 1 END,
                         id DESC
                LIMIT 1
                """, row.projectId(), Timestamp.valueOf(changeWindowStart), row.service());

        List<Map<String, Object>> recentCommits = db.queryForList("""
                SELECT commit_sha, author, timestamp
                FROM commit_logs
                WHERE project_id = ? AND timestamp >= ?
                ORDER BY timestamp DESC
                LIMIT 1
                """, row.projectId(), Timestamp.valueOf(changeWindowStart));

        Long depId = recentDeployments.isEmpty() ? null : ((Number) recentDeployments.get(0).get("id")).longValue();
        Long incId = recentIncidents.isEmpty() ? null : ((Number) recentIncidents.get(0).get("id")).longValue();

        List<String> causes = new ArrayList<>();
        if (!recentDeployments.isEmpty()) {
            var d = recentDeployments.get(0);
            causes.add("Deployment #" + d.get("id") + " (" + d.get("version") + " in " + d.get("environment") + ", " + d.get("status") + ")");
        }
        if (!recentIncidents.isEmpty()) {
            var inc = recentIncidents.get(0);
            causes.add("Incident #" + inc.get("id") + " (" + inc.get("title") + ")");
        }
        if (!recentCommits.isEmpty()) {
            var c = recentCommits.get(0);
            causes.add("Commit " + c.get("commit_sha") + " by " + c.get("author"));
        }

        String summary = causes.isEmpty()
                ? "Breach detected for " + row.service() + " (" + row.environment() + "); no deployments, incidents, or commits recorded in the preceding 2 hours."
                : "Attributed to recent change(s): " + String.join("; ", causes) + ".";

        BigDecimal observedScaled = BigDecimal.valueOf(observed).setScale(3, RoundingMode.HALF_UP);
        BigDecimal targetScaled = BigDecimal.valueOf(target).setScale(3, RoundingMode.HALF_UP);
        BigDecimal burnScaled = BigDecimal.valueOf(Math.max(0, burnRate)).setScale(3, RoundingMode.HALF_UP);

        int inserted = db.update("""
                INSERT INTO slo_breach_attributions (
                    slo_id, project_id, breach_type, observed_value, target_value, burn_rate,
                    attributed_deployment_id, attributed_incident_id, attribution_summary, detected_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                row.id(), row.projectId(), breachType,
                observedScaled, targetScaled, burnScaled,
                depId, incId, summary, Timestamp.valueOf(now));

        if (inserted > 0) {
            emitBreachNotification(row, breachType, observedScaled, targetScaled, burnScaled, incId, summary, now);
        }
    }

    private void emitBreachNotification(SloRow row, String breachType, BigDecimal observed, BigDecimal target,
                                        BigDecimal burnRate, Long incidentId, String summary, LocalDateTime detectedAt) {
        if (errorNotificationAiService == null) {
            return;
        }
        String sourceType = row.probeUrl() != null && !row.probeUrl().isBlank() ? "BLACKBOX" : "PROMETHEUS";
        String units = "LATENCY".equals(breachType) ? "ms" : "%";
        String message = String.format(
                "SLO '%s' (%s/%s) breached %s at %s: observed %s %s vs target %s %s (burn rate %sx). %s",
                row.name(), row.service(), row.environment(), breachType, detectedAt,
                observed.toPlainString(), units, target.toPlainString(), units, burnRate.toPlainString(), summary);

        NotificationEntity notification = new NotificationEntity();
        notification.setType("SLO_BREACH");
        notification.setSourceType(sourceType);
        notification.setProjectId(row.projectId());
        notification.setIncidentId(incidentId);
        notification.setTitle("SLO Breach · " + row.name() + " (" + breachType + ")");
        notification.setMessage(CredentialMasker.mask(message));
        notification.setRead(false);
        try {
            errorNotificationAiService.enrichAndSaveNotification(notification, null, row.service(), notification.getMessage());
        } catch (Exception ex) {
            // Keep the breach attribution row durable when AI enrichment or notification write fails.
            log.warn("Failed to emit SLO_BREACH notification for SLO {} in project {} ({})",
                    row.id(), row.projectId(), ex.getClass().getSimpleName());
        }
    }

    private List<SloRow> loadObjectives(long projectId) {
        return db.query("""
                SELECT id, project_id, name, service, environment, source_id, probe_url,
                       availability_target, latency_target_ms, error_rate_max_pct, window_hours
                FROM slo_objectives
                WHERE project_id = ?
                ORDER BY id ASC
                """, (rs, n) -> new SloRow(
                rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5),
                rs.getObject(6, UUID.class), rs.getString(7),
                rs.getBigDecimal(8), rs.getInt(9), rs.getBigDecimal(10), rs.getInt(11)
        ), projectId);
    }

    private List<BreachAttribution> loadBreaches(long sloId) {
        return db.query("""
                SELECT id, slo_id, breach_type, observed_value, target_value, burn_rate,
                       attributed_deployment_id, attributed_incident_id, attribution_summary, detected_at
                FROM slo_breach_attributions
                WHERE slo_id = ?
                ORDER BY id DESC
                LIMIT 10
                """, (rs, n) -> new BreachAttribution(
                rs.getLong(1), rs.getLong(2), rs.getString(3),
                rs.getBigDecimal(4), rs.getBigDecimal(5), rs.getBigDecimal(6),
                rs.getObject(7) != null ? rs.getLong(7) : null,
                rs.getObject(8) != null ? rs.getLong(8) : null,
                rs.getString(9),
                rs.getTimestamp(10).toLocalDateTime()
        ), sloId);
    }

    private String resolveSourceName(long projectId, UUID sourceId, String fallback) {
        var names = db.queryForList(
                "SELECT name FROM docker_log_sources WHERE project_id = ? AND id = ?",
                String.class, projectId, sourceId);
        return names.isEmpty() ? fallback : names.get(0);
    }

    private Validated validate(long projectId, SloRequest req) {
        if (req == null) throw new IllegalArgumentException("SLO definition is required");
        String name = req.name() == null ? "" : req.name().trim();
        if (name.isBlank()) throw new IllegalArgumentException("SLO name is required");
        FormChecks.text(name, "SLO name", 120);
        String service = FormChecks.resourceName(req.service(), "Service");
        String env = req.environment() == null || req.environment().isBlank() ? "Production" : req.environment().trim();
        FormChecks.text(env, "Environment", 50);
        BigDecimal avail = req.availabilityTarget();
        if (avail == null || avail.scale() > 3 || avail.signum() <= 0 || avail.compareTo(BigDecimal.valueOf(100)) >= 0) {
            throw new IllegalArgumentException("Availability target must be between 0 and 100 (exclusive) with up to 3 decimal places");
        }
        int lat = req.latencyTargetMs() == null ? 500 : req.latencyTargetMs();
        if (lat < 1 || lat > 120000) {
            throw new IllegalArgumentException("Latency target must be between 1 and 120000 ms");
        }
        BigDecimal errMax = req.errorRateMaxPct() == null
                ? BigDecimal.valueOf(100).subtract(avail)
                : req.errorRateMaxPct();
        if (errMax.scale() > 3 || errMax.signum() <= 0 || errMax.compareTo(BigDecimal.valueOf(100)) >= 0) {
            throw new IllegalArgumentException("Max error rate must be between 0 and 100 (exclusive)");
        }
        int window = req.windowHours() == null ? 168 : req.windowHours();
        if (window < 1 || window > 720) {
            throw new IllegalArgumentException("SLO window must be between 1 and 720 hours");
        }
        UUID sourceId = req.sourceId();
        if (sourceId != null) {
            Integer count = db.queryForObject("SELECT COUNT(*) FROM docker_log_sources WHERE project_id = ? AND id = ?",
                    Integer.class, projectId, sourceId);
            if (count == null || count == 0) {
                throw new IllegalArgumentException("Monitoring source does not belong to this project");
            }
        }
        String probeUrl = req.probeUrl() == null || req.probeUrl().isBlank() ? null : req.probeUrl().trim();
        FormChecks.endpoint(probeUrl, "Probe URL", false);
        return new Validated(name, service, env, sourceId, probeUrl, avail, lat, errMax, window);
    }

    private record SloRow(Long id, Long projectId, String name, String service, String environment,
                          UUID sourceId, String probeUrl, BigDecimal availabilityTarget,
                          int latencyTargetMs, BigDecimal errorRateMaxPct, int windowHours) {}

    private record Validated(String name, String service, String environment, UUID sourceId, String probeUrl,
                             BigDecimal availabilityTarget, int latencyTargetMs, BigDecimal errorRateMaxPct, int windowHours) {}
}

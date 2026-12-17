package com.opspilot.service;

import com.opspilot.entity.Deployment;
import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import com.opspilot.validation.ValidationRules;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Types;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

@Service
public class DeploymentRiskService {
    private static final Pattern VERSION_PATTERN = Pattern.compile(ValidationRules.DEPLOYMENT_VERSION);
    private static final Pattern ENVIRONMENT_PATTERN = Pattern.compile(ValidationRules.DEPLOYMENT_ENVIRONMENT);
    private static final Pattern SERVICE_PATTERN = Pattern.compile(ValidationRules.RESOURCE_NAME);

    private final NamedParameterJdbcTemplate db;
    private final ProjectScope scope;
    private final ProjectMetrics metrics;

    public DeploymentRiskService(NamedParameterJdbcTemplate db, ProjectScope scope, ProjectMetrics metrics) {
        this.db = db;
        this.scope = scope;
        this.metrics = metrics;
    }

    public record LevelCalibration(String level, int completed, int failed) {}

    public record RiskFactor(String factor, int points, String detail) {}

    public record CalibrationSummary(int totalLinked, int totalFailed, Double observedFailureRatePct,
                                     Double calibratedFailureRatePct, boolean calibrated, String guidance) {}

    public record Assessment(int score, String level, String strategy, int completed, int failed,
                             int alerts, int severe, int resources, int unhealthy, Map<String,Double> utilization,
                             List<LevelCalibration> calibration, List<RiskFactor> factors,
                             CalibrationSummary calibrationSummary) {}

    public record SavedCheck(Long id, long projectId, String version, String environment, String service,
                             int score, String level, String strategy, int completed, int failed,
                             int alerts, int severe, int resources, int unhealthy, LocalDateTime checkedAt) {}

    @Transactional(readOnly = true)
    public Assessment assess(long id, String environment, User user) {
        return assess(id, environment, "", user);
    }

    @Transactional(readOnly = true)
    public Assessment assess(long id, String environment, String service, User user) {
        scope.require(id,user);
        String env = environment == null ? "" : environment.trim();
        String svc = service == null ? "" : service.trim();
        if (env.length() > 50 || env.chars().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid environment");
        if (svc.length() > 100 || svc.chars().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid service");
        var args = Map.of("id", id, "env", env, "svc", svc);
        var releases = db.queryForObject("""
                SELECT COUNT(*), COUNT(CASE WHEN UPPER(status) IN ('FAILED','FAILURE','ERROR') THEN 1 END)
                FROM deployments WHERE project_id=:id AND source <> 'SIMULATED'
                  AND (:env='' OR environment=:env)
                  AND (:svc='' OR service=:svc)
                  AND UPPER(status) IN ('SUCCEEDED','SUCCESS','FAILED','FAILURE','ERROR')
                """, args, (rs,n) -> new int[]{rs.getInt(1),rs.getInt(2)});
        var alerts = db.queryForObject("""
                SELECT COUNT(*), COUNT(CASE WHEN UPPER(severity) IN ('CRITICAL','HIGH') THEN 1 END)
                FROM alerts WHERE project_id=:id AND UPPER(status) NOT IN ('CLOSED','RESOLVED')
                """, args, (rs,n) -> new int[]{rs.getInt(1),rs.getInt(2)});
        var health = db.queryForObject("""
                SELECT COUNT(*), COUNT(CASE WHEN UPPER(status) NOT IN ('HEALTHY','RUNNING','ACTIVE','READY','UP') THEN 1 END)
                FROM resources WHERE project_id=:id AND (:env='' OR environment=:env)
                """, args, (rs,n) -> new int[]{rs.getInt(1),rs.getInt(2)});
        var utilization = metrics.current(id,env);
        List<RiskFactor> factors = new java.util.ArrayList<>();
        int releasePoints = releases[0] == 0 ? 0 : (int)Math.round(50.0 * releases[1]/releases[0]);
        if (releasePoints > 0) {
            factors.add(new RiskFactor("Historical release failures", releasePoints,
                    releases[1] + " of " + releases[0] + " completed releases failed"));
        }
        int alertPoints = alerts[1] > 0 ? 60 : alerts[0] > 0 ? 25 : 0;
        if (alertPoints > 0) {
            factors.add(new RiskFactor("Active project alerts", alertPoints,
                    alerts[1] > 0 ? alerts[1] + " high/critical alert(s) open" : alerts[0] + " open alert(s)"));
        }
        int resourcePoints = health[1] > 0 ? 35 : 0;
        if (resourcePoints > 0) {
            factors.add(new RiskFactor("Unhealthy resources", resourcePoints,
                    health[1] + " of " + health[0] + " tracked resources unhealthy"));
        }
        int utilPoints = utilization.values().stream().anyMatch(value -> value >= 90) ? 30 : 0;
        if (utilPoints > 0) {
            factors.add(new RiskFactor("Saturation pressure", utilPoints,
                    "At least one live metric is >= 90% utilization"));
        }
        int score = releasePoints + alertPoints + resourcePoints + utilPoints;
        boolean incomplete = releases[0] == 0 || health[0] == 0 ||
                !utilization.keySet().containsAll(java.util.List.of("cpu","memory","egress"));
        if (incomplete) {
            factors.add(new RiskFactor("Incomplete telemetry", 0,
                    "Missing full release, resource or CPU/memory/egress coverage"));
        }
        String level = score >= 60 ? "High" : score >= 25 ? "Medium" : incomplete ? "Incomplete" : "Low";
        String strategy = switch (level) {
            case "High" -> "Delay rollout and review failures and active alerts.";
            case "Medium" -> "Use a canary and monitor the affected resources.";
            case "Low" -> "Use a rolling release with health checks.";
            default -> "Verify release history, resource health and missing metrics before rollout.";
        };
        var calibration = db.query("""
                SELECT c.level,
                       COUNT(*) AS completed,
                       COUNT(CASE WHEN UPPER(d.status) IN ('FAILED','FAILURE','ERROR') THEN 1 END) AS failed
                FROM deployment_risk_checks c
                JOIN deployments d ON d.id = c.deployment_id
                WHERE c.project_id = :id
                  AND d.project_id = :id
                  AND d.source <> 'SIMULATED'
                  AND (:env = '' OR (c.environment = :env AND d.environment = :env))
                  AND (:svc = '' OR (c.service = :svc AND d.service = :svc))
                  AND UPPER(d.status) IN ('SUCCEEDED','SUCCESS','FAILED','FAILURE','ERROR')
                GROUP BY c.level
                ORDER BY CASE c.level
                    WHEN 'Low' THEN 1
                    WHEN 'Medium' THEN 2
                    WHEN 'High' THEN 3
                    WHEN 'Incomplete' THEN 4
                    ELSE 5
                END
                """, args, (rs, n) -> new LevelCalibration(rs.getString(1), rs.getInt(2), rs.getInt(3)));
        CalibrationSummary calibrationSummary = summarizeCalibration(calibration, level);
        return new Assessment(Math.min(score,100),level,strategy,releases[0],releases[1],alerts[0],alerts[1],
                health[0],health[1],utilization,calibration,List.copyOf(factors),calibrationSummary);
    }

    private static CalibrationSummary summarizeCalibration(List<LevelCalibration> calibration, String currentLevel) {
        int totalCompleted = calibration.stream().mapToInt(LevelCalibration::completed).sum();
        int totalFailed = calibration.stream().mapToInt(LevelCalibration::failed).sum();
        if (totalCompleted == 0) {
            return new CalibrationSummary(0, 0, null, null, false,
                    "No linked pre-deploy checks yet; save checks before manual deployments to calibrate thresholds.");
        }
        LevelCalibration levelBucket = calibration.stream()
                .filter(c -> currentLevel.equals(c.level()))
                .findFirst()
                .orElse(null);
        int scopedCompleted = levelBucket != null ? levelBucket.completed() : totalCompleted;
        int scopedFailed = levelBucket != null ? levelBucket.failed() : totalFailed;
        double rawRate = Math.round(1000.0 * totalFailed / totalCompleted) / 10.0;
        double smoothedScopedRate = Math.round(1000.0 * (scopedFailed + 1.0) / (scopedCompleted + 2.0)) / 10.0;
        boolean calibrated = totalCompleted >= 10;
        String guidance;
        if (!calibrated) {
            guidance = "Sample size below 10 linked checks; heuristic points remain authoritative.";
        } else if (levelBucket != null && "Low".equals(currentLevel) && smoothedScopedRate >= 25.0) {
            guidance = "Empirical failures in Low tier exceed 25% smoothed rate; tighten canary guardrails.";
        } else {
            guidance = String.format(java.util.Locale.ROOT,
                    "Calibrated on %d linked checks (%.1f%% empirical failure rate in %s tier).",
                    totalCompleted, smoothedScopedRate, currentLevel);
        }
        return new CalibrationSummary(totalCompleted, totalFailed, rawRate, smoothedScopedRate, calibrated, guidance);
    }

    /** Explicitly saves a pre-deploy risk snapshot and supersedes earlier unconsumed checks for the same target. */
    @Transactional
    public SavedCheck saveCheck(long id, String version, String environment, String service, User user) {
        scope.require(id, user);
        String ver = normalizeVersion(version);
        String env = normalizeEnvironment(environment);
        String svc = normalizeService(service);
        Assessment snapshot = assess(id, env, svc == null ? "" : svc, user);
        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        var params = new MapSqlParameterSource()
                .addValue("projectId", id)
                .addValue("checkedById", user != null ? user.getId() : null, Types.BIGINT)
                .addValue("version", ver)
                .addValue("environment", env)
                .addValue("service", svc, Types.VARCHAR)
                .addValue("score", snapshot.score())
                .addValue("level", snapshot.level())
                .addValue("strategy", snapshot.strategy())
                .addValue("completed", snapshot.completed())
                .addValue("failed", snapshot.failed())
                .addValue("alerts", snapshot.alerts())
                .addValue("severe", snapshot.severe())
                .addValue("resources", snapshot.resources())
                .addValue("unhealthy", snapshot.unhealthy())
                .addValue("now", now);

        String serviceClause = svc == null ? "service IS NULL" : "service = :service";
        db.update("""
                UPDATE deployment_risk_checks
                SET superseded_at = :now
                WHERE project_id = :projectId
                  AND version = :version
                  AND environment = :environment
                  AND %s
                  AND deployment_id IS NULL
                  AND consumed_at IS NULL
                  AND superseded_at IS NULL
                """.formatted(serviceClause), params);

        var keyHolder = new GeneratedKeyHolder();
        db.update("""
                INSERT INTO deployment_risk_checks (
                    project_id, checked_by_id, version, environment, service,
                    score, level, strategy, completed_count, failed_count,
                    alert_count, severe_alert_count, resource_count, unhealthy_resource_count, checked_at
                ) VALUES (
                    :projectId, :checkedById, :version, :environment, :service,
                    :score, :level, :strategy, :completed, :failed,
                    :alerts, :severe, :resources, :unhealthy, :now
                )
                """, params, keyHolder, new String[]{"id"});
        Long checkId = keyHolder.getKey() != null ? keyHolder.getKey().longValue() : null;
        return new SavedCheck(checkId, id, ver, env, svc, snapshot.score(), snapshot.level(), snapshot.strategy(),
                snapshot.completed(), snapshot.failed(), snapshot.alerts(), snapshot.severe(),
                snapshot.resources(), snapshot.unhealthy(), now);
    }

    /**
     * Links a completed manual deployment to at most one latest matching prior unconsumed check.
     * Never falls back to an older superseded check once the latest check has been consumed.
     */
    @Transactional
    public boolean linkLatestCheck(Deployment deployment) {
        if (deployment == null || deployment.getId() == null || deployment.getProject() == null
                || deployment.getProject().getId() == null) {
            return false;
        }
        if (!Deployment.SOURCE_MANUAL.equals(deployment.getSource())) {
            return false;
        }
        if (!Deployment.SUCCEEDED.equals(deployment.getStatus()) && !Deployment.FAILED.equals(deployment.getStatus())) {
            return false;
        }
        String version = deployment.getVersion() == null ? "" : deployment.getVersion().trim();
        String environment = deployment.getEnvironment() == null ? "" : deployment.getEnvironment().trim();
        if (version.isEmpty() || environment.isEmpty()) {
            return false;
        }
        String service = deployment.getService() == null || deployment.getService().isBlank()
                ? null : deployment.getService().trim();
        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        LocalDateTime deployedAt = deployment.getDeployedAt() != null
                ? deployment.getDeployedAt().truncatedTo(ChronoUnit.MICROS) : now;
        String serviceClause = service == null ? "service IS NULL" : "service = :service";
        var params = new MapSqlParameterSource()
                .addValue("projectId", deployment.getProject().getId())
                .addValue("version", version)
                .addValue("environment", environment)
                .addValue("service", service, Types.VARCHAR)
                .addValue("deployedAt", deployedAt)
                .addValue("deploymentId", deployment.getId())
                .addValue("now", now);

        var latest = db.query("""
                SELECT id, deployment_id, consumed_at, superseded_at
                FROM deployment_risk_checks
                WHERE project_id = :projectId
                  AND version = :version
                  AND environment = :environment
                  AND %s
                  AND checked_at <= :deployedAt
                ORDER BY checked_at DESC, id DESC
                LIMIT 1
                """.formatted(serviceClause), params, (rs, n) -> new Object[]{
                    rs.getLong(1),
                    rs.getObject(2),
                    rs.getTimestamp(3),
                    rs.getTimestamp(4)
                });
        if (latest.isEmpty()) {
            return false;
        }
        Object[] row = latest.get(0);
        if (row[1] != null || row[2] != null || row[3] != null) {
            return false;
        }
        long checkId = (Long) row[0];
        params.addValue("checkId", checkId);
        int updated = db.update("""
                UPDATE deployment_risk_checks
                SET deployment_id = :deploymentId,
                    consumed_at = :now
                WHERE id = :checkId
                  AND deployment_id IS NULL
                  AND consumed_at IS NULL
                  AND superseded_at IS NULL
                """, params);
        if (updated == 1) {
            db.update("""
                    UPDATE deployment_risk_checks
                    SET superseded_at = :now
                    WHERE project_id = :projectId
                      AND version = :version
                      AND environment = :environment
                      AND %s
                      AND id <> :checkId
                      AND checked_at <= :deployedAt
                      AND deployment_id IS NULL
                      AND consumed_at IS NULL
                      AND superseded_at IS NULL
                    """.formatted(serviceClause), params);
            return true;
        }
        return false;
    }

    private static String normalizeVersion(String version) {
        String trimmed = version == null ? "" : version.trim();
        if (trimmed.isEmpty() || trimmed.length() > 100 || !VERSION_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Use a valid version tag, build number or commit hash");
        }
        return trimmed;
    }

    private static String normalizeEnvironment(String environment) {
        String trimmed = environment == null ? "" : environment.trim();
        if (trimmed.isEmpty() || trimmed.length() > 50 || trimmed.chars().anyMatch(Character::isISOControl)
                || !ENVIRONMENT_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Choose a valid deployment environment");
        }
        return trimmed;
    }

    private static String normalizeService(String service) {
        if (service == null || service.isBlank()) {
            return null;
        }
        String trimmed = service.trim();
        if (trimmed.length() > 100 || trimmed.chars().anyMatch(Character::isISOControl)
                || !SERVICE_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Service name contains invalid characters");
        }
        return trimmed;
    }
}

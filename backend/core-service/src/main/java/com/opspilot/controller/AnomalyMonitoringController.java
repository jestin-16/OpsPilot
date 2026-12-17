package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.MetricDetector;
import com.opspilot.service.ProjectMetrics;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;

/**
 * Exposes project-scoped Prometheus baseline statistics, short-horizon saturation forecasts,
 * and persisted active anomaly signals from {@code incident_anomaly_signals}.
 */
@RestController
@RequestMapping({"/api/v1/projects/{projectId}/anomalies", "/api/projects/{projectId}/anomalies"})
public class AnomalyMonitoringController {

    private final JdbcTemplate db;
    private final ProjectScope scope;
    private final ProjectMetrics metrics;

    public AnomalyMonitoringController(JdbcTemplate db, ProjectScope scope, ProjectMetrics metrics) {
        this.db = db;
        this.scope = scope;
        this.metrics = metrics;
    }

    public record PersistedSignal(long incidentId, String incidentTitle, String incidentStatus,
                                  String signal, String condition, String detail, LocalDateTime updatedAt) {}

    public record PredictiveOverview(long projectId, boolean telemetryAvailable,
                                     List<MetricDetector.SignalSnapshot> signals,
                                     List<PersistedSignal> activeSignals) {}

    @GetMapping
    public PredictiveOverview overview(@PathVariable long projectId, @AuthenticationPrincipal User user) {
        scope.require(projectId, user);
        ProjectMetrics.PredictiveSeries series = metrics.projectAnomalies(projectId);
        List<PersistedSignal> persisted = db.query("""
                SELECT s.incident_id, i.title, i.status, s.signal, s.condition, COALESCE(i.description, ''), s.recorded_at
                FROM incident_anomaly_signals s
                JOIN incidents i ON i.id = s.incident_id
                WHERE s.project_id = ?
                  AND i.project_id = ?
                  AND UPPER(i.status) IN ('OPEN', 'INVESTIGATING', 'MITIGATED')
                ORDER BY s.recorded_at DESC, s.id DESC
                LIMIT 25
                """, (rs, n) -> {
            Timestamp ts = rs.getTimestamp(7);
            return new PersistedSignal(
                    rs.getLong(1),
                    rs.getString(2),
                    rs.getString(3),
                    rs.getString(4),
                    rs.getString(5),
                    rs.getString(6),
                    ts != null ? ts.toLocalDateTime() : null
            );
        }, projectId, projectId);
        return new PredictiveOverview(projectId, series.telemetryAvailable(), series.signals(), persisted);
    }
}

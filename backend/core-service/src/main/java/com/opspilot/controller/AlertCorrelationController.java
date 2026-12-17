package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/alert-correlation", "/api/projects/{projectId}/alert-correlation"})
public class AlertCorrelationController {

    private final JdbcTemplate db;
    private final ProjectScope scope;

    public AlertCorrelationController(JdbcTemplate db, ProjectScope scope) {
        this.db = db;
        this.scope = scope;
    }

    public record ConfigDto(int windowMinutes, int blastRadiusWeight, List<String> criticalServices) {}
    public record ClusterDto(long incidentId, String title, String severity, String status, String environment,
                             String affectedService, String affectedResources, String blastRadius,
                             int blastRadiusScore, int alertCount, LocalDateTime startedAt) {}
    public record RecurrenceDto(String environment, String target, String eventType,
                                long occurrenceCount, long incidentCount, LocalDateTime lastSeenAt) {}
    public record SummaryDto(ConfigDto config, List<ClusterDto> activeClusters, List<RecurrenceDto> recurrenceStats) {}

    @GetMapping
    public SummaryDto summary(@PathVariable long projectId, @AuthenticationPrincipal User user) {
        scope.require(projectId, user);
        ConfigDto config = loadConfig(projectId);
        List<ClusterDto> clusters = db.query("""
                SELECT id, title, severity, status, environment, affected_service, affected_resources,
                       blast_radius, blast_radius_score, alert_count, COALESCE(started_at, created_at)
                FROM incidents
                WHERE project_id = ? AND status IN ('OPEN', 'INVESTIGATING', 'MITIGATED')
                ORDER BY blast_radius_score DESC, alert_count DESC, id DESC
                LIMIT 50
                """, (rs, n) -> new ClusterDto(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8),
                rs.getInt(9), rs.getInt(10),
                rs.getTimestamp(11) != null ? rs.getTimestamp(11).toLocalDateTime() : null
        ), projectId);

        List<RecurrenceDto> recurrence = db.query("""
                SELECT environment, service_or_resource, event_type, occurrence_count, incident_count, last_seen_at
                FROM alert_recurrence_stats
                WHERE project_id = ?
                ORDER BY occurrence_count DESC, last_seen_at DESC
                LIMIT 20
                """, (rs, n) -> new RecurrenceDto(
                rs.getString(1), rs.getString(2), rs.getString(3),
                rs.getLong(4), rs.getLong(5),
                rs.getTimestamp(6) != null ? rs.getTimestamp(6).toLocalDateTime() : null
        ), projectId);

        return new SummaryDto(config, clusters, recurrence);
    }

    @PutMapping("/config")
    public ConfigDto updateConfig(@PathVariable long projectId, @RequestBody ConfigDto request,
                                  @AuthenticationPrincipal User user) {
        scope.require(projectId, user);
        if (request.windowMinutes() < 1 || request.windowMinutes() > 120) {
            throw new IllegalArgumentException("Correlation window must be between 1 and 120 minutes");
        }
        if (request.blastRadiusWeight() < 1 || request.blastRadiusWeight() > 10) {
            throw new IllegalArgumentException("Blast radius weight must be between 1 and 10");
        }
        List<String> critical = request.criticalServices() == null ? List.of() :
                request.criticalServices().stream()
                        .filter(s -> s != null && !s.isBlank())
                        .map(String::trim)
                        .peek(s -> {
                            if (s.length() > 100 || s.chars().anyMatch(Character::isISOControl)) {
                                throw new IllegalArgumentException("Invalid critical service name");
                            }
                        })
                        .distinct()
                        .limit(50)
                        .collect(Collectors.toList());
        String joined = String.join(",", critical);
        Timestamp now = Timestamp.valueOf(LocalDateTime.now());
        int updated = db.update("""
                UPDATE alert_correlation_configs
                SET correlation_window_minutes = ?, blast_radius_weight = ?, critical_services = ?, updated_at = ?
                WHERE project_id = ?
                """, request.windowMinutes(), request.blastRadiusWeight(), joined, now, projectId);
        if (updated == 0) {
            db.update("""
                    INSERT INTO alert_correlation_configs (
                        project_id, correlation_window_minutes, blast_radius_weight, critical_services, updated_at
                    ) VALUES (?, ?, ?, ?, ?)
                    """, projectId, request.windowMinutes(), request.blastRadiusWeight(), joined, now);
        }
        return new ConfigDto(request.windowMinutes(), request.blastRadiusWeight(), critical);
    }

    private ConfigDto loadConfig(long projectId) {
        var rows = db.query("""
                SELECT correlation_window_minutes, blast_radius_weight, critical_services
                FROM alert_correlation_configs WHERE project_id = ?
                """, (rs, n) -> {
            String raw = rs.getString(3);
            List<String> critical = raw == null || raw.isBlank() ? List.of() :
                    Arrays.stream(raw.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            return new ConfigDto(rs.getInt(1), rs.getInt(2), critical);
        }, projectId);
        return rows.isEmpty() ? new ConfigDto(15, 2, List.of()) : rows.get(0);
    }
}

package com.opspilot.service;

import com.opspilot.entity.Incident;
import com.opspilot.entity.User;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.security.ProjectScope;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Service
public class InvestigationService {
    public record Report(LocalDateTime recordedAt, String finding, List<String> evidence) {
        public Report {
            // Match PostgreSQL TIMESTAMP precision on both create and history responses.
            recordedAt = recordedAt.truncatedTo(ChronoUnit.MICROS);
        }
    }

    private final IncidentRepository incidents;
    private final ProjectScope scope;
    private final NamedParameterJdbcTemplate db;

    private final ProjectMetrics metrics;

    public InvestigationService(IncidentRepository incidents, ProjectScope scope, NamedParameterJdbcTemplate db, ProjectMetrics metrics) {
        this.incidents = incidents;
        this.scope = scope;
        this.db = db;
        this.metrics = metrics;
    }

    private Incident authorized(Long id, User user) {
        Incident incident = incidents.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Incident not found"));
        if (incident.getProject() == null) throw new IllegalArgumentException("Investigation requires a project");
        scope.requireAccess(incident.getProject(), user);
        return incident;
    }

    @Transactional(readOnly = true)
    public List<Report> history(Long id, User user) {
        Incident incident = authorized(id, user);
        return db.query("""
                SELECT recorded_at, finding, evidence FROM incident_investigations
                WHERE incident_id = :id AND project_id = :project ORDER BY id DESC LIMIT 20
                """, Map.of("id", id, "project", incident.getProject().getId()),
                (rs, n) -> new Report(rs.getTimestamp(1).toLocalDateTime(), rs.getString(2),
                        rs.getString(3).lines().toList()));
    }

    @Transactional
    public Report investigate(Long id, User user) {
        return save(authorized(id, user));
    }

    @Transactional
    public Report verifyRecovery(Long id, User user, boolean approved) {
        Incident incident = authorized(id,user);
        if (!approved) throw new IllegalArgumentException("Explicit approval is required");
        var now = LocalDateTime.now();
        String service = incident.getAffectedService();
        if (service == null || service.isBlank()) service = incident.getAffectedResources();
        boolean scoped = service != null && !service.isBlank();
        var args = new MapSqlParameterSource("project",incident.getProject().getId())
                .addValue("start",now.minusMinutes(10)).addValue("split",now.minusMinutes(5))
                .addValue("now",now).addValue("service",service).addValue("id",id).addValue("actor",user.getId());
        long[] counts = db.queryForObject("""
                SELECT COUNT(CASE WHEN timestamp < :split THEN 1 END),
                       COUNT(CASE WHEN timestamp >= :split THEN 1 END),
                       COUNT(CASE WHEN timestamp < :split AND UPPER(log_level) IN ('ERROR','FATAL','CRITICAL') THEN 1 END),
                       COUNT(CASE WHEN timestamp >= :split AND UPPER(log_level) IN ('ERROR','FATAL','CRITICAL') THEN 1 END)
                FROM logs l WHERE (l.project_id=:project OR (l.project_id IS NULL AND EXISTS
                    (SELECT 1 FROM deployments d WHERE d.id=l.deployment_id AND d.project_id=:project)))
                  AND timestamp BETWEEN :start AND :now
                """ + (scoped ? " AND source_service=:service" : ""),args,
                (rs,n) -> new long[]{rs.getLong(1),rs.getLong(2),rs.getLong(3),rs.getLong(4)});
        String finding = counts[0] == 0 || counts[1] == 0 ? "Inconclusive. Missing logs in one or both windows."
                : counts[3] == 0 ? "No recent errors observed. Confirm recovery with service health checks."
                : "Errors are still occurring. Review the latest logs before resolving.";
        var evidence = List.of("Read-only verification approved by user #" + user.getId(),
                scoped ? "Affected service or resource" : "Whole project",
                "Previous 5 min: " + counts[2] + " errors in " + counts[0] + " lines",
                "Latest 5 min: " + counts[3] + " errors in " + counts[1] + " lines");
        args.addValue("details",finding + " " + String.join(" · ",evidence));
        db.update("""
                INSERT INTO audit_logs(user_id,action,resource_type,resource_id,details,timestamp)
                VALUES (:actor,'VERIFY_RECOVERY','INCIDENT',CAST(:id AS VARCHAR),:details,:now)
                """,args);
        return persist(args,new Report(now,finding,evidence));
    }

    // Claim and insert in one transaction. Concurrent workers recheck the predicate after
    // the row lock is released. A failed insert rolls back the claim for the next poll.
    @Transactional
    public void investigatePending(Long id) {
        int claimed = db.update("""
                UPDATE incidents SET investigation_pending = FALSE
                WHERE id = :id AND project_id IS NOT NULL AND investigation_pending = TRUE
                """, Map.of("id", id));
        if (claimed == 1) save(incidents.findById(id).orElseThrow());
    }

    private Report save(Incident incident) {
        Long id = incident.getId();
        LocalDateTime end = incident.getStartedAt() != null ? incident.getStartedAt() : incident.getCreatedAt();
        String service = incident.getAffectedService();
        String resources = incident.getAffectedResources();
        if (service == null || service.isBlank()) service = resources;
        boolean scoped = service != null && !service.isBlank();
        List<String> alertTargets = new ArrayList<>();
        if (scoped) {
            alertTargets.add(service.trim());
            if (resources != null && !resources.isBlank()) {
                for (String token : resources.split(",")) {
                    String trimmed = token.trim();
                    if (!trimmed.isEmpty() && !alertTargets.contains(trimmed)) alertTargets.add(trimmed);
                }
            }
        }
        var args = new MapSqlParameterSource("project", incident.getProject().getId())
                .addValue("id", id).addValue("start", end.minusMinutes(30))
                .addValue("split", end.minusMinutes(5)).addValue("end", end)
                .addValue("service", service)
                .addValue("alertTargets", alertTargets.isEmpty() ? List.of("") : alertTargets);
        List<String> evidence = new ArrayList<>();
        evidence.add("Window " + end.minusMinutes(30) + " to " + end);
        evidence.add(scoped ? "Errors and alerts filtered by affected service or resource" : "Project-wide errors and alerts");

        // Keep the raw messages in their original stores. Only derived counts and identifiers are saved.
        var counts = db.queryForObject("""
                SELECT COUNT(CASE WHEN timestamp >= :split THEN 1 END),
                       COUNT(CASE WHEN timestamp < :split THEN 1 END)
                FROM logs l WHERE (l.project_id=:project OR (l.project_id IS NULL AND EXISTS
                    (SELECT 1 FROM deployments d WHERE d.id=l.deployment_id AND d.project_id=:project)))
                  AND timestamp BETWEEN :start AND :end
                  AND UPPER(log_level) IN ('ERROR','FATAL','CRITICAL')
                """ + (scoped ? " AND source_service = :service" : ""), args,
                (rs, n) -> new long[]{rs.getLong(1), rs.getLong(2)});
        evidence.add(counts[0] + " errors in final 5 min vs " + counts[1] + " in preceding 25 min");
        boolean spike = counts[0] >= 5 && counts[0] * 5 >= 3 * counts[1];

        var signals = db.queryForList("""
                SELECT DISTINCT CASE
                    WHEN LOWER(event_type) LIKE '%oomkilled%' OR LOWER(message) LIKE '%oomkilled%' THEN 'OOMKilled'
                    WHEN LOWER(event_type) LIKE '%crashloopbackoff%' OR LOWER(message) LIKE '%crashloopbackoff%' THEN 'CrashLoopBackOff'
                    ELSE 'Other alert' END
                FROM alerts WHERE project_id = :project AND created_at BETWEEN :start AND :end
                """ + (scoped ? " AND resource IN (:alertTargets)" : ""), args, String.class);
        evidence.addAll(signals);

        var releases = db.query("""
                SELECT id, deployed_at, status FROM deployments
                WHERE project_id = :project AND deployed_at BETWEEN :start AND :end
                  AND source <> 'SIMULATED' ORDER BY deployed_at DESC, id DESC LIMIT 3
                """, args, (rs, n) -> "Project release #" + rs.getLong(1) + " at " +
                        rs.getTimestamp(2).toLocalDateTime() + " (" + rs.getString(3) + ")");
        evidence.addAll(releases);
        evidence.addAll(db.query("""
                SELECT commit_sha, timestamp FROM commit_logs WHERE project_id = :project
                AND timestamp BETWEEN :start AND :end ORDER BY timestamp DESC LIMIT 3
                """, args, (rs,n) -> "Project commit " + rs.getString(1) + " at " + rs.getTimestamp(2).toLocalDateTime()));
        evidence.addAll(db.query("""
                SELECT pr_number, merged_at FROM pull_request_logs WHERE project_id = :project
                AND merged_at BETWEEN :start AND :end ORDER BY merged_at DESC LIMIT 3
                """, args, (rs,n) -> "Project PR #" + rs.getInt(1) + " merged at " + rs.getTimestamp(2).toLocalDateTime()));

        evidence.addAll(metrics.history(incident.getProject().getId(), end));

        String finding;
        if (signals.contains("OOMKilled")) finding = "Possible memory exhaustion. Compare memory usage with container limits.";
        else if (signals.contains("CrashLoopBackOff")) finding = "Repeated startup failure suspected. Review previous container logs.";
        else if (spike) finding = "Error volume rose sharply. Compare failing requests with the earlier baseline.";
        else finding = "Insufficient evidence to identify a likely cause.";
        if (!releases.isEmpty()) finding += " Check the recent project release for relevance before attributing cause.";

        return persist(args,new Report(LocalDateTime.now(), finding, List.copyOf(evidence)));
    }

    private Report persist(MapSqlParameterSource args, Report report) {
        db.update("""
                INSERT INTO incident_investigations (incident_id, project_id, recorded_at, finding, evidence)
                VALUES (:id, :project, :now, :finding, :evidence)
                """, args.addValue("now", report.recordedAt()).addValue("finding", report.finding())
                .addValue("evidence", String.join("\n", report.evidence())));
        return report;
    }
}

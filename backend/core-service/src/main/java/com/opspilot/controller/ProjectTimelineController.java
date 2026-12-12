package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/timeline", "/api/projects/{projectId}/timeline"})
public class ProjectTimelineController {
    private final NamedParameterJdbcTemplate db;
    private final ProjectScope scope;

    public ProjectTimelineController(NamedParameterJdbcTemplate db, ProjectScope scope) {
        this.db = db;
        this.scope = scope;
    }

    public record Entry(String kind, String ref, LocalDateTime at, String service, String environment, String text) {}
    public record Page(List<Entry> entries, LocalDateTime asOf, boolean more) {}

    @GetMapping
    public Page history(@PathVariable long projectId, @RequestParam(defaultValue = "24") int hours,
                        @RequestParam(defaultValue = "0") int page, @RequestParam(required = false) LocalDateTime asOf,
                        @RequestParam(defaultValue = "") String service, @RequestParam(defaultValue = "") String environment,
                        @AuthenticationPrincipal User user) {
        scope.require(projectId, user);
        if (hours < 1 || hours > 168 || page < 0 || page > 10000) throw new IllegalArgumentException("Invalid timeline range");
        LocalDateTime end = asOf == null ? LocalDateTime.now() : asOf;
        var args = new HashMap<String,Object>();
        args.put("id", projectId);
        args.put("start", end.minusHours(hours));
        args.put("end", end);
        args.put("service", service);
        args.put("environment", environment);
        args.put("offset", page * 50);
        var entries = db.query("""
                SELECT kind, ref, occurred, svc, env, summary FROM (
                    SELECT 'Release' AS kind, CAST(id AS VARCHAR) AS ref, deployed_at AS occurred,
                        CAST(NULL AS VARCHAR) AS svc, environment AS env, version || ' · ' || status AS summary
                    FROM deployments WHERE project_id=:id AND source <> 'SIMULATED'
                    UNION ALL
                    SELECT 'Incident', CAST(i.id AS VARCHAR), COALESCE(i.started_at,i.created_at),
                        COALESCE(i.affected_service,i.affected_resources), d.environment, i.title
                    FROM incidents i LEFT JOIN deployments d ON d.id=i.deployment_id AND d.project_id=:id
                    WHERE i.project_id=:id
                    UNION ALL
                    SELECT 'Alert', CAST(id AS VARCHAR), created_at, resource, NULL, COALESCE(message,event_type)
                    FROM alerts WHERE project_id=:id
                    UNION ALL
                    SELECT COALESCE(provider,'Infrastructure'), CAST(id AS VARCHAR), timestamp, resource_id, NULL,
                        COALESCE(message,event_type,'Infrastructure event')
                    FROM infrastructure_events WHERE project_id=:id
                    UNION ALL
                    SELECT 'Error', CAST(l.log_id AS VARCHAR), l.timestamp, l.source_service, d.environment, LEFT(l.message,500)
                    FROM logs l LEFT JOIN deployments d ON d.id=l.deployment_id AND d.project_id=:id
                    WHERE (l.project_id=:id OR (l.project_id IS NULL AND d.id IS NOT NULL))
                        AND UPPER(l.log_level) IN ('ERROR','FATAL','CRITICAL')
                    UNION ALL
                    SELECT 'Commit', CAST(commit_log_id AS VARCHAR), timestamp, NULL, NULL, commit_sha
                    FROM commit_logs WHERE project_id=:id
                    UNION ALL
                    SELECT 'Merge', CAST(id AS VARCHAR), merged_at, NULL, NULL, 'Merged PR #' || pr_number
                    FROM pull_request_logs WHERE project_id=:id
                ) history
                WHERE occurred BETWEEN :start AND :end
                  AND (:service='' OR svc=:service) AND (:environment='' OR env=:environment)
                ORDER BY occurred DESC, kind, ref LIMIT 51 OFFSET :offset
                """, args, (rs,n) -> new Entry(rs.getString(1), rs.getString(2), rs.getTimestamp(3).toLocalDateTime(),
                        rs.getString(4),rs.getString(5),rs.getString(6)));
        return new Page(entries.subList(0,Math.min(50, entries.size())), end, entries.size()>50);
    }
}

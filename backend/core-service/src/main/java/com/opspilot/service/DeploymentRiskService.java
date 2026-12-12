package com.opspilot.service;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.Map;

@Service
public class DeploymentRiskService {
    private final NamedParameterJdbcTemplate db;
    private final ProjectScope scope;
    private final ProjectMetrics metrics;

    public DeploymentRiskService(NamedParameterJdbcTemplate db, ProjectScope scope, ProjectMetrics metrics) {
        this.db = db;
        this.scope = scope;
        this.metrics = metrics;
    }

    public record Assessment(int score, String level, String strategy, int completed, int failed,
                             int alerts, int severe, int resources, int unhealthy, Map<String,Double> utilization) {}

    public Assessment assess(long id, String environment, User user) {
        scope.require(id,user);
        if (environment.length() > 50 || environment.chars().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid environment");
        var args = Map.of("id", id, "env", environment);
        var releases = db.queryForObject("""
                SELECT COUNT(*), COUNT(CASE WHEN UPPER(status) IN ('FAILED','FAILURE','ERROR') THEN 1 END)
                FROM deployments WHERE project_id=:id AND source <> 'SIMULATED'
                  AND (:env='' OR environment=:env)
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
        var utilization = metrics.current(id,environment);
        int score = releases[0] == 0 ? 0 : (int)Math.round(50.0 * releases[1]/releases[0]);
        score += alerts[1] > 0 ? 60 : alerts[0] > 0 ? 25 : 0;
        if (health[1] > 0) score += 35;
        if (utilization.values().stream().anyMatch(value -> value >= 90)) score += 30;
        boolean incomplete = releases[0] == 0 || health[0] == 0 ||
                !utilization.keySet().containsAll(java.util.List.of("cpu","memory","egress"));
        String level = score >= 60 ? "High" : score >= 25 ? "Medium" : incomplete ? "Incomplete" : "Low";
        String strategy = switch (level) {
            case "High" -> "Delay rollout and review failures and active alerts.";
            case "Medium" -> "Use a canary and monitor the affected resources.";
            case "Low" -> "Use a rolling release with health checks.";
            default -> "Verify release history, resource health and missing metrics before rollout.";
        };
        return new Assessment(Math.min(score,100),level,strategy,releases[0],releases[1],alerts[0],alerts[1],
                health[0],health[1],utilization);
    }
}

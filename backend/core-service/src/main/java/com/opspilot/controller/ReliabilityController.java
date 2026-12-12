package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.ProjectMetrics;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/reliability", "/api/projects/{projectId}/reliability"})
public class ReliabilityController {
    private final JdbcTemplate db;
    private final ProjectScope scope;
    private final ProjectMetrics metrics;

    public ReliabilityController(JdbcTemplate db, ProjectScope scope, ProjectMetrics metrics) {
        this.db = db;
        this.scope = scope;
        this.metrics = metrics;
    }

    public record Source(UUID id,String name,String environment,BigDecimal target) {}
    public record Target(BigDecimal target) {}

    @GetMapping
    public List<Source> sources(@PathVariable long projectId, @AuthenticationPrincipal User user) {
        scope.require(projectId,user);
        return db.query("""
                SELECT id,name,environment,success_target FROM docker_log_sources
                WHERE project_id=? ORDER BY environment,name,id
                """,(rs,n) -> new Source(rs.getObject(1,UUID.class),rs.getString(2),
                rs.getString(3),rs.getBigDecimal(4)),projectId);
    }

    @GetMapping("/{sourceId}")
    public ProjectMetrics.Reliability assess(@PathVariable long projectId, @PathVariable UUID sourceId,
                                             @AuthenticationPrincipal User user) {
        var source = sources(projectId,user).stream().filter(s -> sourceId.equals(s.id())).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Monitoring source not found"));
        return metrics.reliability(projectId, source.name(),source.environment());
    }

    @PutMapping("/{sourceId}")
    public Target configure(@PathVariable long projectId, @PathVariable UUID sourceId,
                            @RequestBody Target request, @AuthenticationPrincipal User user) {
        scope.require(projectId,user);
        var target = request.target();
        if (target == null || target.scale()>3 || target.signum()<=0 || target.compareTo(BigDecimal.valueOf(100))>=0)
            throw new IllegalArgumentException("Choose a percentage between 0 and 100 with up to three decimal places");
        int updated = db.update("UPDATE docker_log_sources SET success_target=? WHERE project_id=? AND id=?",
                target,projectId,sourceId);
        if (updated == 0) throw new ResourceNotFoundException("Monitoring source not found");
        return request;
    }
}

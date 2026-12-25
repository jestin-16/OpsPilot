package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.BlackboxService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/api/v1/monitoring", "/api/monitoring"})
public class BlackboxController {

    private final BlackboxService blackboxService;
    private final ProjectScope projectScope;

    @Autowired
    public BlackboxController(BlackboxService blackboxService, ProjectScope projectScope) {
        this.blackboxService = blackboxService;
        this.projectScope = projectScope;
    }

    // Accessible to authenticated platform roles; BlackboxService refuses non-public targets via PublicUrls.
    @PreAuthorize("hasRole('DEVELOPER') or hasRole('DEVOPS') or hasRole('ADMIN')")
    @GetMapping("/probe")
    public ResponseEntity<Map<String, Object>> probeUrl(
            @RequestParam String url,
            @RequestParam(required = false) Long projectId,
            @AuthenticationPrincipal User currentUser) {
        String projectName = null;
        if (projectId != null) {
            projectName = projectScope.require(projectId, currentUser).getProjectName();
        }
        return ResponseEntity.ok(blackboxService.probeUrl(url, projectId, projectName));
    }
}

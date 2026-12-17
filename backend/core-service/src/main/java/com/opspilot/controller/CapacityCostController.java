package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.service.AwsCostService;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/capacity-cost", "/api/projects/{projectId}/capacity-cost"})
public class CapacityCostController {

    private final AwsCostService costService;

    public CapacityCostController(AwsCostService costService) {
        this.costService = costService;
    }

    public record SyncRequest(Long integrationId, Integer days) {}
    public record ImportRequest(List<AwsCostService.ImportEntry> entries) {}

    @GetMapping
    public AwsCostService.CapacityCostSummary summary(@PathVariable long projectId, @AuthenticationPrincipal User user) {
        return costService.analyze(projectId, user);
    }

    @PostMapping("/sync-aws")
    public AwsCostService.CapacityCostSummary syncAws(@PathVariable long projectId,
                                                      @RequestBody(required = false) SyncRequest request,
                                                      @AuthenticationPrincipal User user) {
        Long integrationId = request != null ? request.integrationId() : null;
        int days = request != null && request.days() != null ? request.days() : 30;
        return costService.syncFromAws(projectId, integrationId, days, user);
    }

    @PostMapping("/import")
    public AwsCostService.CapacityCostSummary importBilling(@PathVariable long projectId,
                                                            @RequestBody ImportRequest request,
                                                            @AuthenticationPrincipal User user) {
        return costService.importEntries(projectId, request != null ? request.entries() : List.of(), user);
    }
}

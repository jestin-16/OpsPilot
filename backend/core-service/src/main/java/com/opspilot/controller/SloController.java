package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.service.SloService;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/slos", "/api/projects/{projectId}/slos"})
public class SloController {

    private final SloService sloService;

    public SloController(SloService sloService) {
        this.sloService = sloService;
    }

    public record ProbeEvaluationRequest(List<SloService.ProbeSample> samples) {}

    @GetMapping
    public List<SloService.SloStatus> list(@PathVariable long projectId, @AuthenticationPrincipal User user) {
        return sloService.listAndEvaluate(projectId, user);
    }

    @PostMapping
    public SloService.SloStatus create(@PathVariable long projectId, @RequestBody SloService.SloRequest request,
                                       @AuthenticationPrincipal User user) {
        return sloService.create(projectId, request, user);
    }

    @PutMapping("/{sloId}")
    public SloService.SloStatus update(@PathVariable long projectId, @PathVariable long sloId,
                                       @RequestBody SloService.SloRequest request,
                                       @AuthenticationPrincipal User user) {
        return sloService.update(projectId, sloId, request, user);
    }

    @DeleteMapping("/{sloId}")
    public void delete(@PathVariable long projectId, @PathVariable long sloId, @AuthenticationPrincipal User user) {
        sloService.delete(projectId, sloId, user);
    }

    @PostMapping("/{sloId}/evaluate-probe")
    public SloService.SloStatus evaluateProbe(@PathVariable long projectId, @PathVariable long sloId,
                                              @RequestBody ProbeEvaluationRequest request,
                                              @AuthenticationPrincipal User user) {
        return sloService.evaluateProbeSamples(projectId, sloId,
                request != null ? request.samples() : List.of(), user);
    }
}

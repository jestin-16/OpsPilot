package com.opspilot.controller;

import com.opspilot.dto.DeploymentRequest;
import com.opspilot.dto.DeploymentResponse;
import com.opspilot.dto.RiskCheckRequest;
import com.opspilot.entity.User;
import com.opspilot.service.DeploymentService;
import com.opspilot.service.DeploymentRiskService;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping({"/api/v1/projects/{projectId}/deployments", "/api/projects/{projectId}/deployments"})
public class DeploymentController {

    @Autowired
    private DeploymentService deploymentService;

    @Autowired
    private DeploymentRiskService risk;

    @GetMapping("/risk")
    public DeploymentRiskService.Assessment assess(@PathVariable Long projectId,
            @RequestParam(defaultValue = "") String environment,
            @RequestParam(defaultValue = "") String service,
            @AuthenticationPrincipal User user) {
        return risk.assess(projectId, environment, service, user);
    }

    @PostMapping("/risk/checks")
    public ResponseEntity<DeploymentRiskService.SavedCheck> saveRiskCheck(
            @PathVariable Long projectId,
            @Valid @RequestBody RiskCheckRequest request,
            @AuthenticationPrincipal User user) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(risk.saveCheck(projectId, request.getVersion(), request.getEnvironment(), request.getService(), user));
    }

    @PostMapping
    public ResponseEntity<DeploymentResponse> createDeployment(
            @PathVariable Long projectId,
            @Valid @RequestBody DeploymentRequest request,
            @AuthenticationPrincipal User currentUser) {
        DeploymentResponse response = deploymentService.recordDeployment(projectId, request, currentUser);
        return new ResponseEntity<>(response, HttpStatus.CREATED);
    }

    @GetMapping
    public ResponseEntity<List<DeploymentResponse>> getDeployments(@PathVariable Long projectId,
                                                                   @AuthenticationPrincipal User currentUser) {
        List<DeploymentResponse> deployments = deploymentService.getDeploymentsForProject(projectId, currentUser);
        return ResponseEntity.ok(deployments);
    }
}

package com.opspilot.controller;

import com.opspilot.dto.AiDiagnosisResponse;
import com.opspilot.dto.AiQueryRequest;
import com.opspilot.entity.PipelineRunEntity;
import com.opspilot.entity.User;
import com.opspilot.repository.PipelineRunRepository;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.AiAssistantService;
import com.opspilot.service.PipelineAiAnalysisService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping({"/api/v1/ai", "/api/ai"})
public class AiAssistantController {

    @Autowired
    private AiAssistantService aiAssistantService;

    @Autowired(required = false)
    private PipelineAiAnalysisService pipelineAiAnalysisService;

    @Autowired(required = false)
    private PipelineRunRepository pipelineRunRepository;

    @Autowired(required = false)
    private ProjectScope projectScope;

    @PostMapping("/query")
    public ResponseEntity<AiDiagnosisResponse> queryAi(@RequestBody AiQueryRequest request,
                                                       @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(aiAssistantService.diagnose(request, currentUser));
    }

    @PostMapping("/chat")
    public ResponseEntity<Map<String, Object>> chatAi(@RequestBody Map<String, Object> body,
                                                      @AuthenticationPrincipal User currentUser) {
        String prompt = body.get("prompt") != null ? body.get("prompt").toString() : "";
        Long deploymentId = null;
        if (body.get("deploymentId") != null) {
            try {
                deploymentId = Long.parseLong(body.get("deploymentId").toString());
            } catch (Exception ignored) {}
        }
        return ResponseEntity.ok(aiAssistantService.chat(prompt, deploymentId, currentUser));
    }

    @PostMapping("/classify")
    public ResponseEntity<Map<String, Object>> classifyLog(@RequestBody Map<String, String> body) {
        String logMessage = body.getOrDefault("logMessage", "");
        return ResponseEntity.ok(aiAssistantService.classify(logMessage));
    }

    @PostMapping("/classify/batch")
    @SuppressWarnings("unchecked")
    public ResponseEntity<Map<String, Object>> classifyBatch(@RequestBody Map<String, Object> body) {
        Object raw = body != null ? body.get("logMessages") : null;
        if (raw instanceof List<?> messages && messages.size() > AiAssistantService.CLASSIFICATION_BATCH_LIMIT) {
            return ResponseEntity.badRequest().body(Map.of("message", "At most 100 log messages per batch"));
        }
        List<String> logMessages = raw instanceof List<?> list
                ? list.stream().map(item -> item != null ? item.toString() : "").toList()
                : List.of();
        return ResponseEntity.ok(aiAssistantService.classifyBatch(logMessages));
    }

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> aiHealth() {
        return ResponseEntity.ok(aiAssistantService.getAiHealth());
    }

    @GetMapping("/model-info")
    public ResponseEntity<Map<String, Object>> modelInfo() {
        return ResponseEntity.ok(aiAssistantService.getModelInfo());
    }

    @GetMapping("/metrics")
    public ResponseEntity<Map<String, Object>> modelMetrics() {
        return ResponseEntity.ok(aiAssistantService.getModelMetrics());
    }

    @GetMapping("/capabilities")
    public ResponseEntity<Map<String, Object>> capabilities() {
        return ResponseEntity.ok(aiAssistantService.getCapabilities());
    }

    @PostMapping("/assess-risk")
    public ResponseEntity<Map<String, Object>> assessRisk(
            @RequestBody(required = false) Map<String, Object> body,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(aiAssistantService.assessRisk(body, currentUser));
    }

    @PostMapping("/drift-check")
    @SuppressWarnings("unchecked")
    public ResponseEntity<Map<String, Object>> driftCheck(
            @RequestBody(required = false) Map<String, Object> body,
            @AuthenticationPrincipal User currentUser) {
        Long projectId = null;
        if (body != null && body.get("projectId") != null) {
            try {
                projectId = Long.parseLong(body.get("projectId").toString());
            } catch (Exception ignored) {}
        }
        List<String> samples = List.of();
        if (body != null && body.get("samples") instanceof List<?> list) {
            samples = list.stream().map(item -> item != null ? item.toString() : "").toList();
        }
        return ResponseEntity.ok(aiAssistantService.checkDrift(projectId, samples, currentUser));
    }

    @PostMapping("/analyze-pipeline/{runId}")
    public ResponseEntity<?> analyzePipelineRun(@PathVariable Long runId, @AuthenticationPrincipal User currentUser) {
        if (pipelineRunRepository == null || pipelineAiAnalysisService == null) {
            return ResponseEntity.status(503).body(Map.of("message", "Pipeline AI analysis service unavailable"));
        }
        PipelineRunEntity run = pipelineRunRepository.findById(runId)
                .orElseThrow(() -> new com.opspilot.exception.ResourceNotFoundException("Pipeline run not found: " + runId));
        if (projectScope != null) {
            projectScope.requireAccessToProjectId(run.getProject() != null ? run.getProject().getId() : null, currentUser);
        }
        return ResponseEntity.ok(pipelineAiAnalysisService.analyzeAndNotify(run, true));
    }
}

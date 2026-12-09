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

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> aiHealth() {
        return ResponseEntity.ok(aiAssistantService.getAiHealth());
    }

    @GetMapping("/model-info")
    public ResponseEntity<Map<String, Object>> modelInfo() {
        return ResponseEntity.ok(aiAssistantService.getModelInfo());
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

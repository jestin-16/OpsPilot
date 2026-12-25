package com.opspilot.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.dto.AiDiagnosisResponse;
import com.opspilot.dto.AiQueryRequest;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.GlobalExceptionHandler;
import com.opspilot.service.AiAssistantService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AiAssistantControllerTest {

    private AiAssistantService aiService;
    private AiAssistantController controller;
    private MockMvc mvc;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        aiService = mock(AiAssistantService.class);
        controller = new AiAssistantController();
        ReflectionTestUtils.setField(controller, "aiAssistantService", aiService);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void queryEndpointReturnsDiagnosis() throws Exception {
        AiDiagnosisResponse mockResp = new AiDiagnosisResponse(
                "why did #5 fail?", "HikariCP starvation", "High", "Connection pool exhausted",
                "Increase max pool size", 5L, "v2.0", List.of(), "OpsPilot-NeuralTransformer-v2", 1
        );
        when(aiService.diagnose(any(), any())).thenReturn(mockResp);

        mvc.perform(post("/api/v1/ai/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(new AiQueryRequest("why did #5 fail?", 5L))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rootCause").value("HikariCP starvation"))
                .andExpect(jsonPath("$.engineModel").value("OpsPilot-NeuralTransformer-v2"));
    }

    @Test
    void chatEndpointReturnsCopilotReply() throws Exception {
        when(aiService.chat(eq("explain pod crash"), any(), any())).thenReturn(Map.of(
                "reply", "Pod exited with code 137 indicating OOMKilled.",
                "model", "OpsPilot-NeuralTransformer-v2",
                "inferenceTimeMs", 2
        ));

        mvc.perform(post("/api/v1/ai/chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"explain pod crash\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reply").value("Pod exited with code 137 indicating OOMKilled."))
                .andExpect(jsonPath("$.model").value("OpsPilot-NeuralTransformer-v2"));
    }

    @Test
    void classifyEndpointCategorizesLog() throws Exception {
        when(aiService.classify("java.lang.OutOfMemoryError: Java heap space")).thenReturn(Map.of(
                "category", "OOM_HEAP",
                "severity", "HIGH",
                "confidence", 0.99
        ));

        mvc.perform(post("/api/v1/ai/classify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"logMessage\":\"java.lang.OutOfMemoryError: Java heap space\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.category").value("OOM_HEAP"))
                .andExpect(jsonPath("$.severity").value("HIGH"))
                .andExpect(jsonPath("$.confidence").value(0.99));

        when(aiService.classifyBatch(List.of("err1", "err2"))).thenReturn(Map.of(
                "engineMode", "ONNX-INT8",
                "inferenceTimeMs", 1,
                "results", List.of(
                        Map.of("category", "KUBERNETES_OOM_KILLED", "severity", "HIGH", "confidence", 0.98),
                        Map.of("category", "POSTGRESQL_DEADLOCK", "severity", "HIGH", "confidence", 0.96)
                )
        ));

        mvc.perform(post("/api/v1/ai/classify/batch")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"logMessages\":[\"err1\",\"err2\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.engineMode").value("ONNX-INT8"))
                .andExpect(jsonPath("$.results[0].category").value("KUBERNETES_OOM_KILLED"))
                .andExpect(jsonPath("$.results[1].category").value("POSTGRESQL_DEADLOCK"));
    }

    @Test
    void rejectsBatchesThatWouldLoseResults() throws Exception {
        String messages = String.join(",", java.util.Collections.nCopies(101, "\"log\""));
        mvc.perform(post("/api/v1/ai/classify/batch")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"logMessages\":[" + messages + "]}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void healthAndModelInfoEndpointsWork() throws Exception {
        when(aiService.getAiHealth()).thenReturn(Map.of("status", "UP", "ready", true));
        when(aiService.getModelInfo()).thenReturn(Map.of("accuracy", "99.57%", "classes", 15));

        mvc.perform(get("/api/v1/ai/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.ready").value(true));

        mvc.perform(get("/api/v1/ai/model-info"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accuracy").value("99.57%"))
                .andExpect(jsonPath("$.classes").value(15));

        when(aiService.getModelMetrics()).thenReturn(Map.of("ready", true, "test_accuracy", 99.88, "macro_f1", 99.72));
        mvc.perform(get("/api/v1/ai/metrics"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.test_accuracy").value(99.88))
                .andExpect(jsonPath("$.macro_f1").value(99.72));

        when(aiService.checkDrift(eq(1L), eq(List.of("sample err")), any())).thenReturn(Map.of(
                "drift_status", "STABLE",
                "oov_rate_pct", 0.0,
                "sample_count", 1
        ));
        mvc.perform(post("/api/v1/ai/drift-check")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"projectId\":1,\"samples\":[\"sample err\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.drift_status").value("STABLE"));
    }

    @Test
    void queryEndpointSerializesPipelineAndDeepLinksAndPropagatesAccessDenial() throws Exception {
        AiDiagnosisResponse pipelineResp = new AiDiagnosisResponse(
                "Why did pipeline #7 fail?", "Pipeline #7 failed [TEST_FAILURE]", "Deterministic platform evidence (AI service unavailable)",
                "Pipeline #7 · status=FAILED", "1. Run tests locally.", null, null, List.of());
        pipelineResp.setProjectId(1L);
        pipelineResp.setPipelineRunId(7L);
        pipelineResp.setLinks(List.of(
                new AiDiagnosisResponse.DeepLink("Pipeline #7", "/pipelines/7"),
                new AiDiagnosisResponse.DeepLink("Project logs", "/projects/1/logs")
        ));
        when(aiService.diagnose(any(), any())).thenReturn(pipelineResp);

        mvc.perform(post("/api/v1/ai/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Why did pipeline #7 fail?\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectId").value(1))
                .andExpect(jsonPath("$.pipelineRunId").value(7))
                .andExpect(jsonPath("$.links[0].label").value("Pipeline #7"))
                .andExpect(jsonPath("$.links[0].path").value("/pipelines/7"));

        when(aiService.diagnose(any(), any())).thenThrow(new ForbiddenException("You do not have access to this project"));
        mvc.perform(post("/api/v1/ai/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"How is CPU and memory for project #99?\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("You do not have access to this project"));
    }
}

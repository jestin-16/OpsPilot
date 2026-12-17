package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.exception.GlobalExceptionHandler;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.AwsCostService;
import com.opspilot.service.IncidentService;
import com.opspilot.service.InvestigationService;
import com.opspilot.service.RemediationService;
import com.opspilot.service.SloService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class Phase2ControllersTest {

    @Test
    void alertCorrelationControllerEnforcesValidationAndAccess() throws Exception {
        JdbcTemplate db = mock(JdbcTemplate.class);
        ProjectScope scope = mock(ProjectScope.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AlertCorrelationController(db, scope))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        doThrow(new ForbiddenException("Forbidden")).when(scope).require(eq(99L), any());
        mvc.perform(get("/api/v1/projects/99/alert-correlation"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("Forbidden"));

        mvc.perform(put("/api/v1/projects/1/alert-correlation/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"windowMinutes\":0,\"blastRadiusWeight\":2,\"criticalServices\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Correlation window must be between 1 and 120 minutes"));

        when(db.update(anyString(), any(), any(), any(), any(), any())).thenReturn(1);
        mvc.perform(put("/api/v1/projects/1/alert-correlation/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"windowMinutes\":20,\"blastRadiusWeight\":3,\"criticalServices\":[\"checkout\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.windowMinutes").value(20))
                .andExpect(jsonPath("$.criticalServices[0]").value("checkout"));
    }

    @Test
    void capacityCostControllerRoutesSummarySyncAndImport() throws Exception {
        AwsCostService costService = mock(AwsCostService.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new CapacityCostController(costService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        var summary = new AwsCostService.CapacityCostSummary(
                true, 5L, true, new BigDecimal("120.00"), new BigDecimal("120.00"), 30,
                List.of(new AwsCostService.ServiceSpend("AmazonEC2", new BigDecimal("120.00"), "USD", LocalDate.of(2026, 12, 16))),
                List.of("Current CPU: 15.0%"),
                List.of(new AwsCostService.Recommendation("INFO", "Right-size", "Low usage", new BigDecimal("36.00")))
        );
        when(costService.analyze(eq(1L), any())).thenReturn(summary);
        when(costService.syncFromAws(eq(1L), isNull(), eq(30), any())).thenReturn(summary);
        when(costService.importEntries(eq(1L), anyList(), any())).thenReturn(summary);

        mvc.perform(get("/api/v1/projects/1/capacity-cost"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total30dUsd").value(120.0))
                .andExpect(jsonPath("$.serviceBreakdown[0].serviceName").value("AmazonEC2"));

        mvc.perform(post("/api/v1/projects/1/capacity-cost/sync-aws")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"days\":30}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.awsIntegrationConnected").value(true));

        mvc.perform(post("/api/v1/projects/1/capacity-cost/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"entries\":[{\"periodStart\":\"2026-12-16\",\"periodEnd\":\"2026-12-16\",\"serviceName\":\"AmazonEC2\",\"amountUsd\":120.00}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.billingDataAvailable").value(true));
    }

    @Test
    void sloControllerRoutesCrudProbeEvalAndErrors() throws Exception {
        SloService sloService = mock(SloService.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new SloController(sloService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        var statusDto = new SloService.SloStatus(
                7L, 1L, "Checkout SLO", "checkout", "Production", null, "https://checkout.example.com",
                new BigDecimal("99.900"), 400, new BigDecimal("0.100"), 168,
                true, 98.5, 1.5, 450.0, 15.0, true,
                List.of(new SloService.BreachAttribution(1L, 7L, "AVAILABILITY",
                        new BigDecimal("98.500"), new BigDecimal("99.900"), new BigDecimal("15.000"),
                        12L, 3L, "Attributed to Deployment #12", LocalDateTime.of(2026, 12, 17, 9, 0)))
        );
        when(sloService.create(eq(1L), any(), any())).thenReturn(statusDto);
        when(sloService.evaluateProbeSamples(eq(1L), eq(7L), anyList(), any())).thenReturn(statusDto);
        doThrow(new ResourceNotFoundException("SLO objective not found")).when(sloService).delete(eq(1L), eq(404L), any());

        mvc.perform(post("/api/v1/projects/1/slos")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Checkout SLO\",\"service\":\"checkout\",\"environment\":\"Production\",\"availabilityTarget\":99.9,\"latencyTargetMs\":400}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(7))
                .andExpect(jsonPath("$.breaching").value(true));

        mvc.perform(post("/api/v1/projects/1/slos/7/evaluate-probe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"samples\":[{\"success\":0,\"latencyMs\":450}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recentBreaches[0].attributedDeploymentId").value(12));

        mvc.perform(delete("/api/v1/projects/1/slos/404"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value("SLO objective not found"));
    }

    @Test
    void incidentControllerRoutesGuidedRemediationAndValidatesApproval() throws Exception {
        IncidentController controller = new IncidentController();
        RemediationService remediationService = mock(RemediationService.class);
        ReflectionTestUtils.setField(controller, "incidentService", mock(IncidentService.class));
        ReflectionTestUtils.setField(controller, "projectScope", mock(ProjectScope.class));
        ReflectionTestUtils.setField(controller, "investigations", mock(InvestigationService.class));
        ReflectionTestUtils.setField(controller, "remediations", remediationService);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        when(remediationService.overview(eq(55L), any())).thenReturn(new RemediationService.RemediationOverview(
                List.of(new RemediationService.RunbookOption(
                        "RB-K8S-RESTART", "Restart pod", "K8S_RESTART_POD", "KUBERNETES", "checkout-1",
                        "Restarts pod", "DEVOPS / ADMIN / OWNER", true, List.of("Step 1"), Map.of("namespace", "prod")
                )),
                List.of()
        ));
        when(remediationService.execute(eq(55L), argThat(req -> !req.approved()), any()))
                .thenThrow(new IllegalArgumentException("Explicit human approval is required before executing remediation"));
        when(remediationService.execute(eq(55L), argThat(RemediationService.ExecuteRequest::approved), any()))
                .thenReturn(new RemediationService.ExecutionRecord(
                        1L, 55L, 1L, "RB-K8S-RESTART", "K8S_RESTART_POD", "KUBERNETES", "checkout-1",
                        "Restarts pod", "DEVOPS / ADMIN / OWNER", true, 10L, "Ops", "SUCCEEDED",
                        "phase=Running", "Terminating", "Deleted pod", LocalDateTime.of(2026, 12, 17, 9, 5)
                ));

        mvc.perform(get("/api/v1/incidents/55/remediations"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.runbooks[0].runbookId").value("RB-K8S-RESTART"));

        mvc.perform(post("/api/v1/incidents/55/remediations/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approved\":false,\"runbookId\":\"RB-K8S-RESTART\",\"actionType\":\"K8S_RESTART_POD\",\"targetProvider\":\"KUBERNETES\",\"targetResource\":\"checkout-1\",\"parameters\":{}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Explicit human approval is required before executing remediation"));

        mvc.perform(post("/api/v1/incidents/55/remediations/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approved\":true,\"runbookId\":\"RB-K8S-RESTART\",\"actionType\":\"K8S_RESTART_POD\",\"targetProvider\":\"KUBERNETES\",\"targetResource\":\"checkout-1\",\"parameters\":{}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SUCCEEDED"));
    }
}

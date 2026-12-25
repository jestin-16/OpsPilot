package com.opspilot.controller;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;

// Self-contained: an in-memory database instead of the default localhost:5432, so running the tests never
// touches (or migrates) a developer's real database.
@SpringBootTest(properties = {
        "app.jwt.secret=integration-test-secret-longer-than-32-bytes",
        "spring.datasource.url=jdbc:h2:mem:ingest-security;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.flyway.enabled=false",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "eureka.client.enabled=false"
})
@AutoConfigureMockMvc
public class IngestSecurityIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    public void testLokiIngestWithoutTokenReturnsUnauthorized() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/ingest/loki/push")
                .contentType("application/json")
                .content("{}"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testMetricsIngestWithoutTokenReturnsUnauthorized() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/ingest/metrics/push")
                .contentType("application/x-protobuf")
                .content(""))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testProjectIngestWithoutTokenReturnsUnauthorized() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/api/ingest/7")
                .contentType("application/json")
                .content("[{\"message\":\"hi\"}]"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testProjectIngestWithGarbageTokenReturnsUnauthorized() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/ingest/7")
                .header("Authorization", "Bearer opl_not-a-real-token")
                .contentType("application/json")
                .content("[{\"message\":\"hi\"}]"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testProjectLogsRequireAuthentication() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/api/projects/7/logs"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
        mockMvc.perform(MockMvcRequestBuilders.get("/api/projects/7/logs/stream"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testGitlabAndSentryWebhooksWithoutValidSecretReturnUnauthorized() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/api/ingest/7/gitlab/99")
                .header("X-Gitlab-Token", "bad")
                .contentType("application/json")
                .content("{}"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());

        mockMvc.perform(MockMvcRequestBuilders.post("/api/ingest/7/sentry/99")
                .header("Sentry-Hook-Signature", "bad")
                .contentType("application/json")
                .content("{}"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testGenericWebhookPostReachesControllerWhileGetStaysProtected() throws Exception {
        // Unknown sourceId must reach GenericWebhookIngestController (404), not fail JWT filter (401).
        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/ingest/webhook/nonexistent-source")
                .contentType("application/json")
                .content("{\"message\":\"test\"}"))
                .andExpect(MockMvcResultMatchers.status().isNotFound());

        mockMvc.perform(MockMvcRequestBuilders.post("/api/ingest/webhook/nonexistent-source")
                .contentType("application/json")
                .content("{\"message\":\"test\"}"))
                .andExpect(MockMvcResultMatchers.status().isNotFound());

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/ingest/webhook/nonexistent-source"))
                .andExpect(MockMvcResultMatchers.status().isUnauthorized());
    }

    @Test
    public void testUnknownPermittedAuthRouteReturnsNotFoundInsteadOf500() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/nonexistent-route"))
                .andExpect(MockMvcResultMatchers.status().isNotFound())
                .andExpect(MockMvcResultMatchers.jsonPath("$.error").value("Not Found"));
    }
}

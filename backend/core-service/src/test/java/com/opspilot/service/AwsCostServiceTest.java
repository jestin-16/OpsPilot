package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.Integration;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.enums.ProviderType;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.security.ProjectScope;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AwsCostServiceTest {
    private final EmbeddedDatabase database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate db = new JdbcTemplate(database);
    private final ProjectScope scope = mock(ProjectScope.class);
    private final IntegrationRepository integrations = mock(IntegrationRepository.class);
    private final ProjectMetrics metrics = mock(ProjectMetrics.class);
    private AwsCostService service;
    private Project project;
    private User user;

    @BeforeEach
    void setup() {
        db.execute("create table projects(id bigint primary key)");
        db.execute("create table integrations(id bigint primary key)");
        db.execute("create table docker_log_sources(id uuid primary key, project_id bigint, name varchar, environment varchar)");
        db.execute("insert into projects values(1)");
        db.execute("insert into integrations values(9)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V33__capacity_cost_optimization.sql")).execute(database);

        project = new Project();
        project.setId(1L);
        user = new User();
        user.setId(5L);
        service = new AwsCostService(db, scope, integrations, metrics, new ObjectMapper());
    }

    @AfterEach
    void teardown() {
        database.shutdown();
    }

    @Test
    void syncsAwsCostExplorerAndComputesRightSizingSavings() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String today = LocalDate.now().toString();
        String yesterday = LocalDate.now().minusDays(1).toString();
        String twoDaysAgo = LocalDate.now().minusDays(2).toString();
        server.createContext("/", ex -> {
            assertNotNull(ex.getRequestHeaders().getFirst("Authorization"));
            assertEquals("AWSInsightsIndexService.GetCostAndUsage", ex.getRequestHeaders().getFirst("X-Amz-Target"));
            String reqBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String payload = reqBody.contains("page-2-token")
                    ? """
                    {
                      "ResultsByTime": [
                        {
                          "TimePeriod": {"Start": "%s", "End": "%s"},
                          "Groups": [
                            {"Keys": ["AmazonRDS"], "Metrics": {"UnblendedCost": {"Amount": "50.00", "Unit": "USD"}}}
                          ]
                        }
                      ]
                    }
                    """.formatted(yesterday, today)
                    : """
                    {
                      "NextPageToken": "page-2-token",
                      "ResultsByTime": [
                        {
                          "TimePeriod": {"Start": "%s", "End": "%s"},
                          "Groups": [
                            {"Keys": ["AmazonEC2"], "Metrics": {"UnblendedCost": {"Amount": "200.00", "Unit": "USD"}}}
                          ]
                        }
                      ]
                    }
                    """.formatted(twoDaysAgo, yesterday);
            byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        server.start();
        try {
            Integration aws = new Integration();
            aws.setId(9L);
            aws.setProject(project);
            aws.setProvider(ProviderType.AWS);
            aws.setConfiguration("{\"costExplorerEndpoint\":\"http://127.0.0.1:" + server.getAddress().getPort() + "/\"}");
            aws.setCredentialReference("{\"accessKey\":\"AKIAIOSFODNN7EXAMPLE\",\"secretKey\":\"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\"}");

            when(integrations.findByProjectIdAndProvider(1L, ProviderType.AWS)).thenReturn(List.of(aws));
            when(metrics.current(1L, "")).thenReturn(Map.of("cpu", 11.5, "memory", 18.0));

            var summary = service.syncFromAws(1L, null, 30, user);
            assertTrue(summary.awsIntegrationConnected());
            assertTrue(summary.billingDataAvailable());
            assertEquals(new BigDecimal("250.00"), summary.total30dUsd());
            assertEquals(2, summary.serviceBreakdown().size());
            assertTrue(summary.recommendations().stream()
                    .anyMatch(r -> r.title().contains("Right-size") && new BigDecimal("60.00").equals(r.estimatedMonthlySavingsUsd())));
            verify(scope, atLeastOnce()).require(1L, user);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void importsBillingEntriesAndValidatesInputs() {
        LocalDate d = LocalDate.now();
        when(metrics.current(1L, "")).thenReturn(Map.of());
        assertThrows(IllegalArgumentException.class, () -> service.importEntries(1L, List.of(
                new AwsCostService.ImportEntry(d, d.minusDays(1), "AmazonEC2", "", BigDecimal.TEN, "USD")), user));

        var summary = service.importEntries(1L, List.of(
                new AwsCostService.ImportEntry(d.minusDays(1), d, "AmazonECS", "Fargate", new BigDecimal("42.50"), "USD")), user);
        assertEquals(new BigDecimal("42.50"), summary.total30dUsd());
        assertEquals("AmazonECS", summary.serviceBreakdown().get(0).serviceName());
    }
}

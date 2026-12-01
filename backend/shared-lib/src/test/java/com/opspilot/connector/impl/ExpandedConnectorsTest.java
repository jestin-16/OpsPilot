package com.opspilot.connector.impl;

import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.FakeServer;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

public class ExpandedConnectorsTest {

    private FakeServer server;

    @BeforeEach
    void start() throws Exception {
        server = new FakeServer()
                .json("/api/v1/validate", "{\"valid\":true}")
                .json("/api/v2/logs/events/search", "{\"data\":[{\"attributes\":{\"message\":\"Order payment timeout\",\"status\":\"error\",\"service\":\"billing\",\"timestamp\":\"2026-12-01T08:00:00Z\",\"host\":\"pod-1\"}}]}")
                .json("/api/v1/monitor", "[{\"id\":1,\"name\":\"High Latency\",\"type\":\"metric alert\",\"overall_state\":\"Alert\"}]")
                .json("/api/health", "{\"database\":\"ok\",\"version\":\"11.2.0\"}")
                .json("/api/org", "{\"id\":1,\"name\":\"OpsPilot Org\"}")
                .json("/api/annotations", "[{\"text\":\"Deploy v2.14\",\"newState\":\"alerting\",\"time\":1764576000000,\"dashboardId\":4}]")
                .json("/api/search", "[{\"uid\":\"dash-1\",\"title\":\"Cluster Overview\"}]")
                .json("/api/v4/projects/acme/api", "{\"path_with_namespace\":\"acme/api\"}")
                .json("/api/v4/projects/acme/api/repository/commits", "[{\"id\":\"abc123\",\"title\":\"fix retry\",\"author_name\":\"ana\",\"created_at\":\"2026-12-01T08:00:00Z\"}]")
                .json("/api/v4/projects/acme/api/pipelines", "[{\"id\":42,\"status\":\"failed\",\"ref\":\"main\",\"updated_at\":\"2026-12-01T08:05:00Z\"}]")
                .json("/api/0/projects/acme/web/", "{\"slug\":\"web\"}")
                .json("/api/0/projects/acme/web/events/", "[{\"eventID\":\"ev1\",\"title\":\"NullPointerException\",\"level\":\"error\",\"dateCreated\":\"2026-12-01T08:10:00Z\",\"release\":{\"version\":\"1.2.0\"}}]")
                .json("/api/0/projects/acme/web/issues/", "[{\"shortId\":\"WEB-12\",\"title\":\"NullPointerException\",\"level\":\"error\",\"count\":\"14\"}]")
                .json("/api/v1/status/buildinfo", "{\"status\":\"success\",\"data\":{\"version\":\"2.54.0\"}}")
                .json("/api/v1/alerts", "{\"status\":\"success\",\"data\":{\"alerts\":[{\"state\":\"firing\",\"labels\":{\"alertname\":\"HighCpu\",\"severity\":\"critical\",\"job\":\"api\"},\"annotations\":{\"summary\":\"CPU > 90%\"},\"activeAt\":\"2026-12-01T08:00:00Z\"}]}}")
                .json("/api/v1/targets", "{\"status\":\"success\",\"data\":{\"activeTargets\":[{\"scrapeUrl\":\"http://api:8080/metrics\",\"labels\":{\"job\":\"api\"},\"health\":\"up\"}]}}")
                .json("/loki/api/v1/labels", "{\"status\":\"success\",\"data\":[\"job\",\"level\"]}")
                .json("/loki/api/v1/query_range", "{\"status\":\"success\",\"data\":{\"result\":[{\"stream\":{\"job\":\"api\",\"level\":\"error\"},\"values\":[[\"1764576000000000000\",\"DB connection refused\"]]}]}}")
                .json("/user/tokens/verify", "{\"success\":true}")
                .json("/accounts/acc-1/pages/projects", "[{\"name\":\"docs\"}]")
                .json("/accounts/acc-1/workers/scripts", "{\"result\":[{\"id\":\"edge-router\"}]}")
                .json("/repositories/acme/service", "{\"full_name\":\"acme/service\"}")
                .json("/repositories/acme/service/commits", "{\"values\":[{\"hash\":\"deadbeef\",\"author\":{\"raw\":\"Ana\"},\"message\":\"Add healthcheck\\nbody\",\"date\":\"2026-12-01T08:00:00Z\"}]}")
                .json("/repositories/acme/service/refs/branches", "{\"values\":[{\"name\":\"main\"}]}")
                .json("/organizations/acme-infra", "{\"data\":{\"attributes\":{\"name\":\"acme-infra\"}}}")
                .json("/organizations/acme-infra/runs", "{\"data\":[{\"id\":\"run-1\",\"attributes\":{\"status\":\"errored\",\"message\":\"Apply failed\",\"created-at\":\"2026-12-01T08:00:00Z\"}}]}")
                .json("/organizations/acme-infra/workspaces", "{\"data\":[{\"id\":\"ws-1\",\"attributes\":{\"name\":\"prod\",\"terraform-version\":\"1.9.5\"}}]}");
    }

    @AfterEach
    void stop() {
        server.close();
    }

    @Test
    void teamsAndWebhookConnectorsValidateUrls() {
        MicrosoftTeamsConnector teams = new MicrosoftTeamsConnector();
        assertFalse(teams.testConnection(new ConnectorConfig(1L, 1L, ProviderType.MICROSOFT_TEAMS, "t",
                Map.of(), Map.of("webhookUrl", "https://evil.example.com/hook"))).ok());
        assertTrue(teams.testConnection(new ConnectorConfig(1L, 1L, ProviderType.MICROSOFT_TEAMS, "t",
                Map.of("channelLabel", "#ops"), Map.of("webhookUrl", "https://contoso.webhook.office.com/webhookb2/abc"))).ok());

        GenericWebhookConnector wh = new GenericWebhookConnector();
        assertTrue(wh.testConnection(new ConnectorConfig(1L, 1L, ProviderType.WEBHOOK, "w",
                Map.of(), Map.of("webhookUrl", "https://hooks.example.com/events"))).ok());
        assertFalse(wh.testConnection(new ConnectorConfig(1L, 1L, ProviderType.WEBHOOK, "w",
                Map.of(), Map.of("webhookUrl", "http://169.254.169.254/latest"))).ok());
    }

    @Test
    void datadogAndGrafanaVerifyEndpointsAndFetchHistory() {
        DatadogConnector dd = new DatadogConnector();
        ConnectorConfig ddCfg = new ConnectorConfig(1L, 2L, ProviderType.DATADOG, "dd",
                Map.of("site", "datadoghq.com", "apiBaseUrl", server.url()),
                Map.of("apiKey", "1234567890abcdef1234567890abcdef", "appKey", "app_1234567890abcdef"));
        assertTrue(dd.testConnection(ddCfg).ok());
        List<LogEntry> ddLogs = dd.fetchHistory(ddCfg, LogFilters.none(), 0);
        assertEquals(1, ddLogs.size());
        assertEquals("ERROR", ddLogs.get(0).getLevel());
        assertEquals(1, dd.discoverResources(ddCfg, "").size());

        GrafanaConnector gf = new GrafanaConnector();
        ConnectorConfig gfCfg = new ConnectorConfig(1L, 3L, ProviderType.GRAFANA, "gf",
                Map.of("endpoint", server.url()), Map.of("token", "glsa_secret"));
        ConnectionResult gfRes = gf.testConnection(gfCfg);
        assertTrue(gfRes.ok(), gfRes.message());
        assertTrue(gfRes.message().contains("OpsPilot Org"));
        assertEquals("ERROR", gf.fetchHistory(gfCfg, LogFilters.none(), 0).get(0).getLevel());
        assertEquals("Cluster Overview", gf.discoverResources(gfCfg, "").get(0).get("name"));
    }

    @Test
    void gitlabFetchesCommitsAndPipelines() {
        GitLabConnector gl = new GitLabConnector();
        ConnectorConfig cfg = new ConnectorConfig(1L, 4L, ProviderType.GITLAB, "gl",
                Map.of("repo", "acme/api", "apiBaseUrl", server.url() + "/api/v4"),
                Map.of("token", "glpat-secret"));
        assertTrue(gl.testConnection(cfg).ok());
        List<LogEntry> entries = gl.fetchHistory(cfg, LogFilters.none(), 0);
        assertEquals(2, entries.size());
        assertTrue(entries.stream().anyMatch(e -> "ERROR".equals(e.getLevel()) && e.getMessage().contains("Pipeline #42")));
    }

    @Test
    void sentryPrometheusLokiCloudflareBitbucketAndTerraformWorkAgainstApi() throws Exception {
        SentryConnector sentry = new SentryConnector();
        ConnectorConfig sCfg = new ConnectorConfig(1L, 5L, ProviderType.SENTRY, "s",
                Map.of("baseUrl", server.url(), "organization", "acme", "projectSlug", "web"),
                Map.of("authToken", "sntrys_tok"));
        assertTrue(sentry.testConnection(sCfg).ok());
        assertEquals(1, sentry.fetchHistory(sCfg, LogFilters.none(), 0).size());
        assertEquals("WEB-12", sentry.discoverResources(sCfg, "").get(0).get("id"));

        PrometheusConnector prom = new PrometheusConnector();
        ConnectorConfig pCfg = new ConnectorConfig(1L, 6L, ProviderType.PROMETHEUS, "p",
                Map.of("endpoint", server.url()), Map.of());
        assertTrue(prom.testConnection(pCfg).message().contains("2.54.0"));
        assertEquals("ERROR", prom.fetchHistory(pCfg, LogFilters.none(), 0).get(0).getLevel());
        assertEquals(1, prom.discoverResources(pCfg, "").size());

        LokiConnector loki = new LokiConnector();
        ConnectorConfig lCfg = new ConnectorConfig(1L, 7L, ProviderType.LOKI, "l",
                Map.of("endpoint", server.url()), Map.of());
        assertTrue(loki.testConnection(lCfg).ok());
        assertEquals("ERROR", loki.fetchHistory(lCfg, LogFilters.none(), 0).get(0).getLevel());
        assertEquals(2, loki.discoverResources(lCfg, "").size());

        CloudflareConnector cf = new CloudflareConnector();
        ConnectorConfig cCfg = new ConnectorConfig(1L, 8L, ProviderType.CLOUDFLARE, "cf",
                Map.of("apiBaseUrl", server.url(), "accountId", "acc-1"), Map.of("apiToken", "cf-tok"));
        assertTrue(cf.testConnection(cCfg).ok());
        assertEquals("edge-router", cf.discoverResources(cCfg, "").get(0).get("id"));

        BitbucketConnector bb = new BitbucketConnector();
        ConnectorConfig bCfg = new ConnectorConfig(1L, 9L, ProviderType.BITBUCKET, "bb",
                Map.of("apiBaseUrl", server.url(), "workspace", "acme", "repoSlug", "service"),
                Map.of("token", "bb-tok"));
        assertTrue(bb.testConnection(bCfg).ok());
        assertEquals(1, bb.fetchHistory(bCfg, LogFilters.none(), 0).size());
        assertEquals("main", bb.discoverResources(bCfg, "").get(0).get("name"));

        TerraformCloudConnector tf = new TerraformCloudConnector();
        ConnectorConfig tCfg = new ConnectorConfig(1L, 10L, ProviderType.TERRAFORM_CLOUD, "tf",
                Map.of("endpoint", server.url(), "organization", "acme-infra"), Map.of("token", "tf-tok"));
        assertTrue(tf.testConnection(tCfg).ok());
        assertEquals("ERROR", tf.fetchHistory(tCfg, LogFilters.none(), 0).get(0).getLevel());
        assertEquals("prod", tf.discoverResources(tCfg, "").get(0).get("name"));
    }

    @Test
    void redisConnectorSpeaksResp2AndRejectsLinkLocal() throws Exception {
        RedisConnector redis = new RedisConnector();
        assertFalse(redis.testConnection(new ConnectorConfig(1L, 11L, ProviderType.REDIS, "r",
                Map.of("host", "169.254.169.254"), Map.of())).ok());

        try (ServerSocket mockRedis = new ServerSocket(0)) {
            Thread t = new Thread(() -> {
                while (!mockRedis.isClosed()) {
                    try (Socket client = mockRedis.accept()) {
                        BufferedReader reader = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8));
                        OutputStream out = client.getOutputStream();
                        String line;
                        while ((line = reader.readLine()) != null) {
                            if (line.startsWith("*")) {
                                int argc = Integer.parseInt(line.substring(1));
                                String cmd = "";
                                for (int i = 0; i < argc; i++) {
                                    reader.readLine(); // $len
                                    String arg = reader.readLine();
                                    if (i == 0) cmd = arg;
                                }
                                if ("PING".equalsIgnoreCase(cmd)) {
                                    out.write("+PONG\r\n".getBytes(StandardCharsets.UTF_8));
                                } else if ("INFO".equalsIgnoreCase(cmd)) {
                                    String info = "redis_version:7.2.4\r\nused_memory_human:1.50M\r\n";
                                    String resp = "$" + info.length() + "\r\n" + info + "\r\n";
                                    out.write(resp.getBytes(StandardCharsets.UTF_8));
                                }
                                out.flush();
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
            });
            t.setDaemon(true);
            t.start();

            ConnectorConfig rCfg = new ConnectorConfig(1L, 11L, ProviderType.REDIS, "r",
                    Map.of("host", "127.0.0.1", "port", String.valueOf(mockRedis.getLocalPort())), Map.of());
            assertTrue(redis.testConnection(rCfg).ok());
            assertEquals(1, redis.fetchHistory(rCfg, LogFilters.none(), 0).size());
        }
    }

    @Test
    void postgresConnectorRejectsLinkLocalAndInvalidSslMode() {
        PostgresConnector pg = new PostgresConnector();
        assertFalse(pg.testConnection(new ConnectorConfig(1L, 12L, ProviderType.POSTGRESQL, "pg",
                Map.of("host", "169.254.169.254", "database", "app"), Map.of("username", "ops"))).ok());
        assertFalse(pg.testConnection(new ConnectorConfig(1L, 12L, ProviderType.POSTGRESQL, "pg",
                Map.of("host", "db.internal", "database", "app", "sslMode", "invalid"), Map.of("username", "ops"))).ok());
    }
}

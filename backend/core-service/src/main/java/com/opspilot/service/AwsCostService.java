package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.impl.ConnectorHttp;
import com.opspilot.entity.Integration;
import com.opspilot.entity.User;
import com.opspilot.enums.ProviderType;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.security.ProjectScope;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.signer.Aws4Signer;
import software.amazon.awssdk.auth.signer.params.Aws4SignerParams;
import software.amazon.awssdk.http.SdkHttpFullRequest;
import software.amazon.awssdk.http.SdkHttpMethod;
import software.amazon.awssdk.regions.Region;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class AwsCostService {

    private static final String DEFAULT_CE_ENDPOINT = "https://ce.us-east-1.amazonaws.com/";

    public record ServiceSpend(String serviceName, BigDecimal totalUsd, String currency, LocalDate latestEnd) {}

    public record Recommendation(String severity, String title, String detail, BigDecimal estimatedMonthlySavingsUsd) {}

    public record CapacityCostSummary(
            boolean awsIntegrationConnected,
            Long awsIntegrationId,
            boolean billingDataAvailable,
            BigDecimal total30dUsd,
            BigDecimal projectedMonthlyUsd,
            int observedBillingDays,
            List<ServiceSpend> serviceBreakdown,
            List<String> utilizationSignals,
            List<Recommendation> recommendations
    ) {}

    public record ImportEntry(LocalDate periodStart, LocalDate periodEnd, String serviceName,
                              String usageType, BigDecimal amountUsd, String currency) {}

    private final JdbcTemplate db;
    private final ProjectScope scope;
    private final IntegrationRepository integrations;
    private final ProjectMetrics metrics;
    private final ObjectMapper mapper;

    public AwsCostService(JdbcTemplate db, ProjectScope scope, IntegrationRepository integrations,
                          ProjectMetrics metrics, ObjectMapper mapper) {
        this.db = db;
        this.scope = scope;
        this.integrations = integrations;
        this.metrics = metrics;
        this.mapper = mapper;
    }

    @Transactional
    public CapacityCostSummary syncFromAws(long projectId, Long integrationId, int days, User user) {
        scope.require(projectId, user);
        int lookbackDays = days <= 0 ? 30 : Math.min(days, 90);
        Integration integration = resolveAwsIntegration(projectId, integrationId);
        Map<String, Object> config = ConnectorConfig.parseObject(integration.getConfiguration());
        Map<String, Object> secrets = ConnectorConfig.parseObject(integration.getCredentialReference());

        String accessKey = stringVal(secrets.get("accessKey"));
        String secretKey = stringVal(secrets.get("secretKey"));
        if (accessKey == null || secretKey == null) {
            throw new IllegalArgumentException("AWS integration requires accessKey and secretKey credentials");
        }
        String endpointStr = stringVal(config.get("costExplorerEndpoint"));
        if (endpointStr == null) endpointStr = DEFAULT_CE_ENDPOINT;
        URI endpoint = ConnectorHttp.validate(endpointStr);

        LocalDate end = LocalDate.now();
        LocalDate start = end.minusDays(lookbackDays);

        try {
            HttpClient client = ConnectorHttp.client(false, null);
            LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
            String nextPageToken = null;
            for (int page = 0; page < 10; page++) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("TimePeriod", Map.of("Start", start.toString(), "End", end.toString()));
                payload.put("Granularity", "DAILY");
                payload.put("Metrics", List.of("UnblendedCost"));
                payload.put("GroupBy", List.of(Map.of("Type", "DIMENSION", "Key", "SERVICE")));
                if (nextPageToken != null) {
                    payload.put("NextPageToken", nextPageToken);
                }

                String body = mapper.writeValueAsString(payload);
                byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);

                SdkHttpFullRequest.Builder sdkBuilder = SdkHttpFullRequest.builder()
                        .uri(endpoint)
                        .method(SdkHttpMethod.POST)
                        .putHeader("Content-Type", "application/x-amz-json-1.1")
                        .putHeader("X-Amz-Target", "AWSInsightsIndexService.GetCostAndUsage")
                        .contentStreamProvider(() -> new ByteArrayInputStream(bodyBytes));

                SdkHttpFullRequest signed = Aws4Signer.create().sign(
                        sdkBuilder.build(),
                        Aws4SignerParams.builder()
                                .awsCredentials(AwsBasicCredentials.create(accessKey, secretKey))
                                .signingName("ce")
                                .signingRegion(Region.US_EAST_1)
                                .build()
                );

                HttpRequest.Builder req = HttpRequest.newBuilder(endpoint)
                        .timeout(ConnectorHttp.REQUEST_TIMEOUT)
                        .POST(HttpRequest.BodyPublishers.ofByteArray(bodyBytes));
                signed.headers().forEach((name, values) -> {
                    if (!"host".equalsIgnoreCase(name) && !"content-length".equalsIgnoreCase(name)) {
                        values.forEach(v -> req.header(name, v));
                    }
                });

                HttpResponse<String> response = client.send(req.build(), HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() / 100 != 2) {
                    throw new IllegalStateException("AWS Cost Explorer returned HTTP " + response.statusCode());
                }

                JsonNode root = mapper.readTree(response.body());
                for (JsonNode period : root.path("ResultsByTime")) {
                    LocalDate pStart = LocalDate.parse(period.path("TimePeriod").path("Start").asText());
                    LocalDate pEnd = LocalDate.parse(period.path("TimePeriod").path("End").asText());
                    JsonNode groups = period.path("Groups");
                    if (groups.isArray() && !groups.isEmpty()) {
                        for (JsonNode g : groups) {
                            String svc = g.path("Keys").path(0).asText("Other");
                            JsonNode cost = g.path("Metrics").path("UnblendedCost");
                            BigDecimal amt = new BigDecimal(cost.path("Amount").asText("0"));
                            String unit = cost.path("Unit").asText("USD");
                            upsertSnapshot(projectId, integration.getId(), pStart, pEnd, svc, "", amt, unit, "AWS_COST_EXPLORER", now);
                        }
                    } else {
                        JsonNode totalCost = period.path("Total").path("UnblendedCost");
                        if (!totalCost.isMissingNode()) {
                            BigDecimal amt = new BigDecimal(totalCost.path("Amount").asText("0"));
                            String unit = totalCost.path("Unit").asText("USD");
                            upsertSnapshot(projectId, integration.getId(), pStart, pEnd, "TOTAL", "", amt, unit, "AWS_COST_EXPLORER", now);
                        }
                    }
                }
                String token = root.path("NextPageToken").asText("");
                if (token.isBlank()) break;
                nextPageToken = token;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("AWS Cost Explorer sync interrupted", e);
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sync AWS Cost Explorer billing data: " + e.getMessage(), e);
        }

        return analyze(projectId, user);
    }

    @Transactional
    public CapacityCostSummary importEntries(long projectId, List<ImportEntry> entries, User user) {
        scope.require(projectId, user);
        if (entries == null || entries.isEmpty()) {
            throw new IllegalArgumentException("At least one billing entry is required");
        }
        if (entries.size() > 500) {
            throw new IllegalArgumentException("Cannot import more than 500 billing entries at once");
        }
        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        for (ImportEntry entry : entries) {
            if (entry.periodStart() == null || entry.periodEnd() == null || entry.periodEnd().isBefore(entry.periodStart())) {
                throw new IllegalArgumentException("Valid periodStart and periodEnd are required");
            }
            if (entry.serviceName() == null || entry.serviceName().isBlank()) {
                throw new IllegalArgumentException("Service name is required");
            }
            if (entry.amountUsd() == null || entry.amountUsd().signum() < 0) {
                throw new IllegalArgumentException("Billing amount must be non-negative");
            }
            String currency = entry.currency() == null || entry.currency().isBlank() ? "USD" : entry.currency().trim().toUpperCase(Locale.ROOT);
            if (!currency.matches("[A-Z]{3,10}")) {
                throw new IllegalArgumentException("Invalid currency code");
            }
            upsertSnapshot(projectId, null, entry.periodStart(), entry.periodEnd(),
                    entry.serviceName().trim(),
                    entry.usageType() == null ? "" : entry.usageType().trim(),
                    entry.amountUsd(), currency, "BILLING_IMPORT", now);
        }
        return analyze(projectId, user);
    }

    @Transactional(readOnly = true)
    public CapacityCostSummary analyze(long projectId, User user) {
        scope.require(projectId, user);
        List<Integration> awsIntegrations = integrations.findByProjectIdAndProvider(projectId, ProviderType.AWS);
        Long awsId = awsIntegrations.isEmpty() ? null : awsIntegrations.get(0).getId();

        LocalDate cutoff = LocalDate.now().minusDays(30);
        List<ServiceSpend> breakdown = db.query("""
                SELECT service_name, SUM(amount_usd) AS total_usd, MAX(currency) AS currency, MAX(period_end) AS latest_end
                FROM aws_cost_snapshots
                WHERE project_id = ? AND period_end >= ?
                GROUP BY service_name
                ORDER BY total_usd DESC, service_name ASC
                """, (rs, n) -> new ServiceSpend(
                rs.getString(1),
                rs.getBigDecimal(2).setScale(2, RoundingMode.HALF_UP),
                rs.getString(3),
                rs.getDate(4).toLocalDate()
        ), projectId, Date.valueOf(cutoff));

        Integer observedDaysObj = db.queryForObject("""
                SELECT COUNT(DISTINCT period_start)
                FROM aws_cost_snapshots
                WHERE project_id = ? AND period_end >= ?
                """, Integer.class, projectId, Date.valueOf(cutoff));
        int observedDays = observedDaysObj == null ? 0 : observedDaysObj;

        BigDecimal total30d = breakdown.stream()
                .map(ServiceSpend::totalUsd)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(2, RoundingMode.HALF_UP);
        BigDecimal projectedMonthly = observedDays > 0
                ? total30d.multiply(BigDecimal.valueOf(30))
                    .divide(BigDecimal.valueOf(Math.max(1, observedDays)), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

        List<String> signals = new ArrayList<>();
        Map<String, Double> live = metrics.current(projectId, "");
        if (!live.isEmpty()) {
            live.forEach((k, v) -> signals.add(String.format(Locale.ROOT, "Current %s: %.1f%%", k.toUpperCase(Locale.ROOT), v)));
        }

        List<Map<String, Object>> sources = db.queryForList(
                "SELECT name, environment FROM docker_log_sources WHERE project_id = ? ORDER BY name", projectId);
        boolean underutilized = false;
        boolean overutilized = false;
        for (Map<String, Object> src : sources) {
            var rel = metrics.reliability(projectId, String.valueOf(src.get("name")), String.valueOf(src.get("environment")));
            for (String line : rel.capacity()) {
                if (!line.contains("unavailable")) {
                    signals.add(src.get("name") + " (" + src.get("environment") + "): " + line);
                    if (line.contains("downsizing")) underutilized = true;
                    if (line.contains("sustained load") || line.contains("scaling options")) overutilized = true;
                }
            }
        }
        if (live.containsKey("cpu") && live.containsKey("memory") && live.get("cpu") < 20 && live.get("memory") < 25) {
            underutilized = true;
        }
        if ((live.containsKey("cpu") && live.get("cpu") >= 80) || (live.containsKey("memory") && live.get("memory") >= 80)) {
            overutilized = true;
        }

        List<Recommendation> recommendations = new ArrayList<>();
        BigDecimal computeSpend = breakdown.stream()
                .filter(s -> {
                    String n = s.serviceName().toLowerCase(Locale.ROOT);
                    return n.contains("ec2") || n.contains("ecs") || n.contains("eks") || n.contains("compute") || n.equals("total");
                })
                .map(ServiceSpend::totalUsd)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal savingsBase = computeSpend.signum() > 0 ? computeSpend : total30d;

        if (underutilized) {
            BigDecimal estSavings = savingsBase.signum() > 0
                    ? savingsBase.multiply(new BigDecimal("0.30")).setScale(2, RoundingMode.HALF_UP)
                    : null;
            recommendations.add(new Recommendation(
                    "INFO",
                    "Right-size underutilized compute resources",
                    "Observed CPU/memory utilization stays well below 20% headroom. Evaluate smaller instance types or lower task CPU/memory requests after checking peak traffic.",
                    estSavings
            ));
        }
        if (overutilized) {
            recommendations.add(new Recommendation(
                    "WARN",
                    "Scale overloaded workloads or node capacity",
                    "Sustained utilization >= 80% detected. Review horizontal autoscaling or memory limits before performance degrades.",
                    null
            ));
        }
        if (breakdown.isEmpty()) {
            recommendations.add(new Recommendation(
                    "INFO",
                    awsId != null ? "Sync AWS Cost Explorer billing snapshots" : "Connect AWS integration or import billing data",
                    awsId != null
                            ? "An AWS integration is connected, but no cost snapshots are cached yet. Trigger Sync AWS Cost Explorer to compute cost-saving estimates."
                            : "Add an AWS integration with Cost Explorer access (ce:GetCostAndUsage) or import billing records to pair utilization with USD spend.",
                    null
            ));
        } else if (recommendations.isEmpty()) {
            recommendations.add(new Recommendation(
                    "INFO",
                    "Utilization and spend within expected range",
                    "No chronic underutilization or saturation detected across current samples. Keep monitoring 7-day p95 utilization.",
                    BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP)
            ));
        }

        return new CapacityCostSummary(
                awsId != null, awsId, !breakdown.isEmpty(),
                total30d, projectedMonthly, observedDays, breakdown, signals, recommendations
        );
    }

    private Integration resolveAwsIntegration(long projectId, Long integrationId) {
        if (integrationId != null) {
            return integrations.findByIdAndProjectId(integrationId, projectId)
                    .filter(i -> i.getProvider() == ProviderType.AWS)
                    .orElseThrow(() -> new ResourceNotFoundException("AWS integration not found for project"));
        }
        return integrations.findByProjectIdAndProvider(projectId, ProviderType.AWS).stream()
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("No AWS integration configured for project"));
    }

    private void upsertSnapshot(long projectId, Long integrationId, LocalDate start, LocalDate end,
                                String serviceName, String usageType, BigDecimal amount, String currency,
                                String source, LocalDateTime now) {
        String svc = serviceName.length() > 120 ? serviceName.substring(0, 120) : serviceName;
        String usage = usageType.length() > 120 ? usageType.substring(0, 120) : usageType;
        int updated = db.update("""
                UPDATE aws_cost_snapshots
                SET integration_id = ?, amount_usd = ?, currency = ?, source = ?, ingested_at = ?
                WHERE project_id = ? AND period_start = ? AND period_end = ? AND service_name = ? AND usage_type = ?
                """, integrationId, amount, currency, source, Timestamp.valueOf(now),
                projectId, Date.valueOf(start), Date.valueOf(end), svc, usage);
        if (updated == 0) {
            db.update("""
                    INSERT INTO aws_cost_snapshots (
                        project_id, integration_id, period_start, period_end, service_name,
                        usage_type, amount_usd, currency, source, ingested_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, projectId, integrationId, Date.valueOf(start), Date.valueOf(end),
                    svc, usage, amount, currency, source, Timestamp.valueOf(now));
        }
    }

    private static String stringVal(Object value) {
        if (value == null) return null;
        String s = String.valueOf(value).trim();
        return s.isEmpty() ? null : s;
    }
}

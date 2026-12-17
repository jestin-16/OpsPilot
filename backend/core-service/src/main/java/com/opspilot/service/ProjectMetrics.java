package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Component
public class ProjectMetrics {
    private final RestClient client;
    private final boolean enabled;

    public ProjectMetrics(@Value("${PROMETHEUS_URL:http://localhost:9090}") String url,
                           @Value("${PROMETHEUS_ENABLED:false}") boolean enabled,
                           @Value("${PROMETHEUS_USERNAME:}") String username,
                           @Value("${PROMETHEUS_PASSWORD:}") String password) {
        this.enabled = enabled;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(1000);
        factory.setReadTimeout(2000);
        var builder = RestClient.builder().requestFactory(factory).baseUrl(url);
        if (!username.isBlank()) builder.defaultHeaders(h -> h.setBasicAuth(username, password));
        this.client = builder.build();
    }

    // The remote write gateway stamps a numeric project label on incoming series.
    static String query(long project) {
        return utilization("project=\"" + project + "\"");
    }

    private static String utilization(String labels) {
        String selector = "{" + labels + "}";
        return "label_replace(100 - 100 * avg(rate(node_cpu_seconds_total{mode=\"idle\"," +
                labels + "}[5m])), \"signal\", \"cpu\", \"\", \".*\") or " +
                "label_replace(100 * (1 - sum(node_memory_MemAvailable_bytes" + selector +
                ") / sum(node_memory_MemTotal_bytes" + selector + ")), \"signal\", \"memory\", \"\", \".*\")";
    }

    public Map<String,Double> current(long project, String environment) {
        if (!enabled) return Map.of();
        String labels = "project=\"" + project + "\"";
        if (!environment.isEmpty()) {
            String escaped = environment.replace("\\", "\\\\").replace("\"", "\\\"");
            labels += ",environment=\"" + escaped + "\"";
        }
        String network = "max(100 * rate(node_network_transmit_bytes_total{" + labels +
                ",device!=\"lo\"}[5m]) / (node_network_speed_bytes{" + labels + "} > 0))";
        String expression = utilization(labels) + " or label_replace(" + network +
                ", \"signal\", \"egress\", \"\", \".*\")";
        try {
            var root = client.get().uri("/api/v1/query?query={query}", expression).retrieve().body(JsonNode.class);
            if (root == null || !"success".equals(root.path("status").asText())) return Map.of();
            var readings = new java.util.HashMap<String,Double>();
            for (var row : root.path("data").path("result")) {
                double value = row.path("value").path(1).asDouble(Double.NaN);
                if (Double.isFinite(value) && value >= 0 && value <= 100)
                    readings.put(row.path("metric").path("signal").asText(), value);
            }
            return readings;
        } catch (RuntimeException unavailable) {
            return Map.of();
        }
    }

    public record Reliability(List<String> capacity, Map<String,Double> success, int observedHours) {}

    public record SloSnapshot(boolean telemetryAvailable, Double availabilityPct, Double errorRatePct, Double avgLatencyMs, double totalRequests) {}

    public SloSnapshot sloSnapshot(long project, String source, String environment, int hours) {
        if (!enabled) return new SloSnapshot(false, null, null, null, 0);
        int window = Math.max(1, Math.min(hours, 720));
        StringBuilder labels = new StringBuilder("project=\"" + project + "\"");
        if (environment != null && !environment.isBlank()) {
            labels.append(",environment=").append(quote(environment.trim()));
        }
        if (source != null && !source.isBlank()) {
            labels.append(",source=").append(quote(source.trim()));
        }
        String req = "http_server_requests_seconds_count{" + labels;
        String sum = "http_server_requests_seconds_sum{" + labels + "}";
        String range = "[" + window + "h]";
        String expression = "label_replace(sum(increase(" + req + "}" + range + ")),\"signal\",\"total\",\"\",\".*\")" +
                " or label_replace(sum(increase(" + req + ",status!~\"5..\",status!=\"\"}" + range + ")),\"signal\",\"ok\",\"\",\".*\")" +
                " or label_replace(sum(increase(" + req + ",status=~\"5..\"}" + range + ")),\"signal\",\"failed\",\"\",\".*\")" +
                " or label_replace(1000 * sum(increase(" + sum + range + ")),\"signal\",\"latency_ms_sum\",\"\",\".*\")";
        try {
            var root = client.get().uri("/api/v1/query?query={query}", expression).retrieve().body(JsonNode.class);
            if (root != null && "success".equals(root.path("status").asText())) {
                return summarizeSlo(root.path("data").path("result"));
            }
        } catch (RuntimeException ignored) {
            return new SloSnapshot(false, null, null, null, 0);
        }
        return new SloSnapshot(false, null, null, null, 0);
    }

    static SloSnapshot summarizeSlo(JsonNode rows) {
        double total = 0, ok = 0, failed = 0, latMsSum = 0;
        boolean hasTotal = false, hasOk = false, hasFailed = false, hasLat = false;
        for (var row : rows) {
            String signal = row.path("metric").path("signal").asText();
            double value = row.path("value").path(1).asDouble(Double.NaN);
            if (!Double.isFinite(value) || value < 0) continue;
            switch (signal) {
                case "total" -> { total = value; hasTotal = true; }
                case "ok" -> { ok = value; hasOk = true; }
                case "failed" -> { failed = value; hasFailed = true; }
                case "latency_ms_sum" -> { latMsSum = value; hasLat = true; }
            }
        }
        if (!hasTotal || total <= 0) {
            return new SloSnapshot(false, null, null, null, 0);
        }
        Double avail = hasOk ? Math.min(100.0, 100.0 * ok / total) : (hasFailed ? Math.max(0.0, 100.0 * (1.0 - failed / total)) : null);
        Double err = hasFailed ? Math.min(100.0, 100.0 * failed / total) : (avail != null ? Math.max(0.0, 100.0 - avail) : null);
        Double lat = hasLat ? latMsSum / total : null;
        return new SloSnapshot(true, avail, err, lat, total);
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\","\\\\").replace("\"","\\\"").replace("\n","\\n") + "\"";
    }

    public Reliability reliability(long project, String source, String environment) {
        var missing = new Reliability(List.of("Source metrics unavailable"),Map.of(),0);
        if (!enabled) return missing;
        String labels = "project=\"" + project + "\",environment=" + quote(environment) + ",source=" + quote(source);
        String requests = "http_server_requests_seconds_count{" + labels;
        // Evaluate one hour at each boundary. Keep counts so busy hours receive proportional weight.
        String expression = utilization(labels) +
                " or label_replace(sum(increase(" + requests + "}[1h])),\"signal\",\"total\",\"\",\".*\")" +
                " or label_replace(sum(increase(" + requests + ",status!~\"5..\",status!=\"\"}[1h])),\"signal\",\"ok\",\"\",\".*\")" +
                " or label_replace(sum(increase(" + requests + ",status=~\"5..\"}[1h])),\"signal\",\"failed\",\"\",\".*\")";
        long end = java.time.Instant.now().getEpochSecond();
        try {
            var root = client.get().uri("/api/v1/query_range?query={query}&start={start}&end={end}&step=3600",
                    expression,end-167*3600L,end).retrieve().body(JsonNode.class);
            if (root != null && "success".equals(root.path("status").asText()))
                return summarizeWeek(root.path("data").path("result"),end);
        } catch (RuntimeException ignored) {
            return missing;
        }
        return missing;
    }

    static Reliability summarizeWeek(JsonNode rows, long end) {
        var samples = new java.util.HashMap<String,Map<Long,Double>>();
        for (var row : rows) {
            var values = new java.util.HashMap<Long,Double>();
            for (var point : row.path("values")) {
                long time = point.path(0).asLong();
                double value = point.path(1).asDouble(Double.NaN);
                if (Double.isFinite(value) && value >= 0 && time <= end && time > end-168*3600L)
                    values.put(time,value);
            }
            samples.put(row.path("metric").path("signal").asText(),values);
        }
        var capacity = new ArrayList<String>();
        for (String key : List.of("cpu","memory")) {
            var sorted = samples.getOrDefault(key,Map.of()).values().stream().filter(v -> v<=100).sorted().toList();
            String name = key.equals("cpu") ? "CPU" : "Memory";
            if (sorted.size()<135) {
                capacity.add(name + " · insufficient coverage (" + sorted.size() + "/168 hourly samples)");
                continue;
            }
            double p95 = sorted.get((int)Math.ceil(0.95*sorted.size())-1);
            double median = sorted.get(sorted.size()/2);
            String advice = p95<20 ? "Review downsizing after checking peak demand." :
                    median>=80 ? "Review sustained load and scaling options." : "Monitor peak demand.";
            capacity.add(String.format(Locale.ROOT,"%s · median %.1f%% · p95 %.1f%%. %s",name,median,p95,advice));
        }
        var success = new java.util.HashMap<String,Double>();
        int observed = 0;
        for (int hours : List.of(1,24,168)) {
            double total = 0, good = 0;
            int coverage = 0;
            for (var entry : samples.getOrDefault("total",Map.of()).entrySet()) {
                long time = entry.getKey();
                if (time <= end-hours*3600L) continue;
                double ok = samples.getOrDefault("ok",Map.of()).getOrDefault(time,0.0);
                double failed = samples.getOrDefault("failed",Map.of()).getOrDefault(time,0.0);
                if (Math.abs(ok + failed - entry.getValue()) > 0.00001) continue;
                coverage++;
                total += entry.getValue();
                good += ok;
            }
            if (coverage >= hours*0.8 && total>0) success.put(hours+"h",Math.min(100,100*good/total));
            if (hours==168) observed = coverage;
        }
        return new Reliability(capacity,success,observed);
    }

    public record PredictiveSeries(boolean telemetryAvailable, List<MetricDetector.SignalSnapshot> signals) {}

    private static String anomalyExpression(String projectMatcher) {
        return """
                label_replace(100 - 100 * avg by(project)(rate(node_cpu_seconds_total{%s,mode="idle"}[5m])), "signal","cpu","",".*") or
                label_replace(100 * (1 - sum by(project)(node_memory_MemAvailable_bytes{%s}) / sum by(project)(node_memory_MemTotal_bytes{%s})), "signal","memory","",".*") or
                label_replace(max by(project)(100 * rate(node_network_transmit_bytes_total{%s,device!="lo"}[5m]) / (node_network_speed_bytes{%s} > 0)), "signal","egress","",".*") or
                label_replace(100 * sum by(project)(rate(http_server_requests_seconds_count{%s,status=~"5.."}[5m])) / sum by(project)(rate(http_server_requests_seconds_count{%s}[5m])), "signal","errors","",".*") or
                label_replace(1000 * sum by(project)(rate(http_server_requests_seconds_sum{%s}[5m])) / sum by(project)(rate(http_server_requests_seconds_count{%s}[5m])), "signal","latency","",".*")
                """.formatted(projectMatcher, projectMatcher, projectMatcher, projectMatcher,
                projectMatcher, projectMatcher, projectMatcher, projectMatcher, projectMatcher);
    }

    // One bounded range request for all labelled projects. Never aggregate across project labels.
    public List<MetricDetector.Finding> anomalies() {
        if (!enabled) return List.of();
        long end = java.time.Instant.now().getEpochSecond() / 60 * 60;
        var root = client.get().uri("/api/v1/query_range?query={query}&start={start}&end={end}&step=60",
                anomalyExpression("project!=\"\""), end - 3600, end).retrieve().body(JsonNode.class);
        if (root == null || !"success".equals(root.path("status").asText())) return List.of();
        return MetricDetector.detect(root.path("data").path("result"), end);
    }

    public PredictiveSeries projectAnomalies(long project) {
        if (!enabled) return new PredictiveSeries(false, List.of());
        long end = java.time.Instant.now().getEpochSecond() / 60 * 60;
        try {
            var root = client.get().uri("/api/v1/query_range?query={query}&start={start}&end={end}&step=60",
                    anomalyExpression("project=\"" + project + "\""), end - 3600, end).retrieve().body(JsonNode.class);
            if (root == null || !"success".equals(root.path("status").asText())) {
                return new PredictiveSeries(false, List.of());
            }
            return new PredictiveSeries(true, MetricDetector.inspect(root.path("data").path("result"), end, project));
        } catch (RuntimeException unavailable) {
            return new PredictiveSeries(false, List.of());
        }
    }

    public List<String> history(long project, LocalDateTime onset) {
        if (!enabled) return List.of("Project metrics disabled");
        long end = onset.atZone(ZoneId.systemDefault()).toEpochSecond();
        try {
            var root = client.get().uri("/api/v1/query_range?query={query}&start={start}&end={end}&step=60",
                    query(project), end - 1500, end).retrieve().body(JsonNode.class);
            if (root != null && "success".equals(root.path("status").asText())) {
                return summarize(root.path("data").path("result"), end);
            }
        } catch (RuntimeException ignored) {
            // Missing telemetry must not discard the other evidence.
        }
        return List.of("Project metrics unavailable");
    }

    static List<String> summarize(JsonNode series, long end) {
        List<String> evidence = new ArrayList<>();
        var names = Map.of("cpu", "CPU", "memory", "memory");
        for (var row : series) {
            String name = names.get(row.path("metric").path("signal").asText());
            if (name == null) continue;
            var earlier = new java.util.DoubleSummaryStatistics();
            var recent = new java.util.DoubleSummaryStatistics();
            for (var point : row.path("values")) {
                double value = point.path(1).asDouble(Double.NaN);
                long time = point.path(0).asLong();
                if (time < end - 1500 || time > end || !Double.isFinite(value) || value < 0 || value > 100) continue;
                (time > end - 300 ? recent : earlier).accept(value);
            }
            if (earlier.getCount() >= 10 && recent.getCount() >= 3) {
                evidence.add(String.format(Locale.ROOT, "Project %s mean %.1f%% earlier vs %.1f%% in final 5 min",
                        name, earlier.getAverage(), recent.getAverage()));
            } else evidence.add("Insufficient project " + name + " samples");
        }
        return evidence.isEmpty() ? List.of("No project CPU or memory samples") : evidence;
    }
}

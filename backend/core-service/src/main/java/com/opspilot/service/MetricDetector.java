package com.opspilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

final class MetricDetector {
    enum Condition {
        SPIKE("spike", 1),
        FORECAST("forecast", 2),
        SUSTAINED("sustained", 3);

        final String id;
        final int rank;

        Condition(String id, int rank) {
            this.id = id;
            this.rank = rank;
        }

        static Condition fromId(String id) {
            if (id == null) return null;
            return switch (id.toLowerCase(Locale.ROOT)) {
                case "spike" -> SPIKE;
                case "forecast" -> FORECAST;
                case "sustained" -> SUSTAINED;
                default -> null;
            };
        }
    }

    record Finding(long project, String signal, Condition condition, String detail) {}

    static final Map<String, String> SIGNALS = Map.of("cpu", "CPU", "memory", "Memory",
            "egress", "Network egress", "errors", "HTTP errors", "latency", "Request latency");

    static List<Finding> detect(JsonNode rows, long end) {
        List<Finding> findings = new ArrayList<>();
        if (rows == null) return findings;
        for (var row : rows) {
            String signal = row.path("metric").path("signal").asText();
            long project = row.path("metric").path("project").asLong(-1);
            if (project <= 0 || !SIGNALS.containsKey(signal)) continue;
            boolean latency = signal.equals("latency");
            boolean capacity = !latency && !signal.equals("errors");
            var baseline = new HashMap<Long, Double>();
            var recent = new TreeMap<Long, Double>();
            for (var point : row.path("values")) {
                if (!point.path(0).isNumber()) continue;
                double ts = point.path(0).asDouble(Double.NaN);
                if (!Double.isFinite(ts) || ts != Math.rint(ts)) continue;
                double value = point.path(1).asDouble(Double.NaN);
                long age = end - (long) ts;
                if (!Double.isFinite(value) || value < 0 || (!latency && value > 100)
                        || age < 0 || age > 3600 || age % 60 != 0) continue;
                if (age >= 300) baseline.put(age, value);
                else recent.put(age, value);
            }
            if (baseline.size() < 40 || recent.size() != 5 || recent.firstKey() != 0 || recent.lastKey() != 240) continue;
            double mean = baseline.values().stream().mapToDouble(v -> v).average().orElseThrow();
            double deviation = Math.sqrt(baseline.values().stream().mapToDouble(v -> (v - mean) * (v - mean)).average().orElseThrow());
            double delta = latency ? Math.max(100, mean * 0.5) : capacity ? 10 : 2;
            double threshold = mean + Math.max(delta, 3 * deviation);
            double current = recent.firstEntry().getValue();
            boolean spike = current > threshold && recent.values().stream().filter(v -> v > threshold).count() >= 3;
            boolean sustained = capacity && recent.values().stream().allMatch(v -> v >= 90);
            double slope = (current - recent.lastEntry().getValue()) / 4;
            boolean rising = capacity && current >= 75 && current < 95 && slope > 0 && current + 10 * slope >= 95;
            double previous = current;
            for (var value : recent.values()) {
                if (value > previous) rising = false;
                previous = value;
            }
            if (!sustained && !spike && !rising) continue;
            Condition condition = sustained ? Condition.SUSTAINED : rising ? Condition.FORECAST : Condition.SPIKE;
            String reason = switch (condition) {
                case SUSTAINED -> "At least 90% for five samples.";
                case FORECAST -> "At the recent rate, usage may reach 95% within ten minutes.";
                case SPIKE -> "Sustained deviation above the baseline.";
            };
            String unit = latency ? " ms" : "%";
            findings.add(new Finding(project, signal, condition, String.format(Locale.ROOT,
                    "%s is %.1f%s versus a %.1f%s baseline. %s", SIGNALS.get(signal), current, unit, mean, unit, reason)));
        }
        return findings;
    }
}

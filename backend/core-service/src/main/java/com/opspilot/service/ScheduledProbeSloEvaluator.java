package com.opspilot.service;

import com.opspilot.util.PublicUrls;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * W4.2: Periodically probes persistent {@code slo_objectives} rows that define {@code probe_url}
 * via Prometheus Blackbox Exporter and records evaluations + breach attributions automatically.
 *
 * Enable with {@code opspilot.slo.scheduled-probe-enabled=true}.
 */
@Component
public class ScheduledProbeSloEvaluator {

    private static final Logger log = LoggerFactory.getLogger(ScheduledProbeSloEvaluator.class);

    private final JdbcTemplate db;
    private final SloService sloService;
    private RestTemplate restTemplate;
    private String blackboxUrl;
    private boolean enabled;

    @Autowired
    public ScheduledProbeSloEvaluator(JdbcTemplate db, SloService sloService,
                                      @Value("${app.blackbox.url:http://blackbox:9115/probe}") String blackboxUrl) {
        this.db = db;
        this.sloService = sloService;
        this.blackboxUrl = blackboxUrl;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5000);
        factory.setReadTimeout(5000);
        this.restTemplate = new RestTemplate(factory);
    }

    @Value("${opspilot.slo.scheduled-probe-enabled:false}")
    void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    void setRestTemplate(RestTemplate restTemplate) {
        this.restTemplate = restTemplate;
    }

    void setBlackboxUrl(String blackboxUrl) {
        this.blackboxUrl = blackboxUrl;
    }

    private record ProbeObjective(long id, long projectId, String probeUrl) {}

    @Scheduled(
            fixedDelayString = "${opspilot.slo.scheduled-probe-ms:300000}",
            initialDelayString = "${opspilot.slo.scheduled-probe-initial-delay-ms:60000}"
    )
    public void evaluateProbeObjectives() {
        if (!enabled) {
            return;
        }
        List<ProbeObjective> objectives;
        try {
            objectives = db.query("""
                    SELECT id, project_id, probe_url
                    FROM slo_objectives
                    WHERE probe_url IS NOT NULL AND TRIM(probe_url) <> ''
                    ORDER BY id ASC
                    LIMIT 100
                    """, (rs, n) -> new ProbeObjective(rs.getLong(1), rs.getLong(2), rs.getString(3)));
        } catch (Exception e) {
            log.warn("Could not list probe SLO objectives ({})", e.getClass().getSimpleName());
            return;
        }

        for (ProbeObjective obj : objectives) {
            try {
                PublicUrls.requirePublic(obj.probeUrl());
                String endpoint = blackboxUrl + "?module=http_2xx&target="
                        + URLEncoder.encode(obj.probeUrl(), StandardCharsets.UTF_8);
                ResponseEntity<String> response = restTemplate.getForEntity(endpoint, String.class);
                SloService.ProbeSample sample = parseSample(response != null ? response.getBody() : null);
                if (sample == null) {
                    // Missing measurements must not be fabricated as zero or failure.
                    continue;
                }
                sloService.evaluateScheduledProbeSamples(obj.projectId(), obj.id(), List.of(sample));
            } catch (Exception e) {
                log.warn("Scheduled probe SLO check failed for objective {} in project {} ({})",
                        obj.id(), obj.projectId(), e.getClass().getSimpleName());
            }
        }
    }

    static SloService.ProbeSample parseSample(String prometheusText) {
        if (prometheusText == null || prometheusText.isBlank()) {
            return null;
        }
        Double httpStatus = findMetric(prometheusText, "probe_http_status_code ");
        Double probeSuccess = findMetric(prometheusText, "probe_success ");
        Double durationSeconds = findMetric(prometheusText, "probe_duration_seconds ");
        if (httpStatus == null && probeSuccess == null) {
            return null;
        }
        boolean healthy = (httpStatus == null || (httpStatus > 0 && httpStatus < 500))
                && (probeSuccess == null || probeSuccess == 1.0);
        double latencyMs = durationSeconds != null && durationSeconds >= 0 ? durationSeconds * 1000.0 : 0.0;
        return new SloService.ProbeSample(healthy ? 1 : 0, latencyMs);
    }

    private static Double findMetric(String text, String prefix) {
        for (String line : text.split("\\R")) {
            if (line.startsWith(prefix) && !line.startsWith("#")) {
                try {
                    return Double.parseDouble(line.substring(prefix.length()).trim());
                } catch (NumberFormatException ignored) {
                    return null;
                }
            }
        }
        return null;
    }
}

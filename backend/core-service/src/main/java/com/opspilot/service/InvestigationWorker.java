package com.opspilot.service;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@Component
public class InvestigationWorker {
    private static final Logger log = LoggerFactory.getLogger(InvestigationWorker.class);
    private final JdbcTemplate db;
    private final InvestigationService reports;
    private final AlertCorrelationQueue alerts;
    private final ProjectMetrics metrics;
    private final AnomalyRecorder anomalies;
    private final java.util.concurrent.ScheduledExecutorService executor =
            Executors.newScheduledThreadPool(2);

    public InvestigationWorker(JdbcTemplate db, InvestigationService reports, ProjectMetrics metrics,
                               AnomalyRecorder anomalies, AlertCorrelationQueue alerts) {
        this.alerts = alerts;
        this.metrics = metrics;
        this.anomalies = anomalies;
        this.db = db;
        this.reports = reports;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        executor.scheduleWithFixedDelay(this::scan, 30, 60, TimeUnit.SECONDS);
        executor.scheduleWithFixedDelay(this::poll, 5, 15, TimeUnit.SECONDS);
    }

    void scan() {
        try {
            var grouped = metrics.anomalies().stream()
                    .collect(java.util.stream.Collectors.groupingBy(MetricDetector.Finding::project));
            grouped.forEach((id, findings) -> {
                try {
                    anomalies.record(id, findings);
                } catch (RuntimeException ex) {
                    log.warn("Could not record metric findings for project {}",id,ex);
                }
            });
        } catch (RuntimeException ex) {
            log.debug("Prometheus anomaly scan unavailable",ex);
        }
    }

    void poll() {
        try {
            for (Long id : db.queryForList(
                    """
                    SELECT id FROM alerts WHERE correlation_pending = TRUE
                    ORDER BY correlation_failed_at NULLS FIRST, id LIMIT 20
                    """, Long.class)) {
                try {
                    alerts.consume(id);
                } catch (RuntimeException ex) {
                    // Put a failing row behind fresh work for the next poll.
                    db.update("UPDATE alerts SET correlation_failed_at = CURRENT_TIMESTAMP WHERE id = ? AND correlation_pending", id);
                    log.warn("Cannot correlate alert {}. Will retry.", id, ex);
                }
            }
        } catch (RuntimeException ex) {
            log.warn("Cannot read alert queue", ex);
        }

        try {
            var pending = db.queryForList("""
                    SELECT id FROM incidents WHERE investigation_pending = TRUE AND project_id IS NOT NULL
                    ORDER BY id LIMIT 20
                    """, Long.class);
            for (Long id : pending) {
                try {
                    reports.investigatePending(id);
                } catch (RuntimeException ex) {
                    log.warn("Automatic investigation of incident {} failed. Will retry.", id, ex);
                }
            }
        } catch (RuntimeException ex) {
            log.warn("Cannot read investigation queue", ex);
        }
    }

    @PreDestroy
    public void stop() { executor.shutdownNow(); }
}

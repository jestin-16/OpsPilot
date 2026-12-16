package com.opspilot.service;

import com.opspilot.notification.NotificationDispatcher;
import com.opspilot.repository.AlertRepository;
import com.opspilot.repository.ProjectRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AlertCorrelationQueue {
    private final JdbcTemplate db;
    private final AlertRepository alerts;
    private final ProjectRepository projects;
    private final IncidentCorrelationService correlation;
    private final NotificationDispatcher notifications;

    public AlertCorrelationQueue(JdbcTemplate db, AlertRepository alerts, ProjectRepository projects,
                                 IncidentCorrelationService correlation, NotificationDispatcher notifications) {
        this.db = db;
        this.alerts = alerts;
        this.projects = projects;
        this.correlation = correlation;
        this.notifications = notifications;
    }

    // Hold the claim through incident creation and inbox delivery. A rollback
    // leaves the row pending. Other workers can move on without waiting.
    @Transactional
    public void consume(long id) {
        if (db.queryForList("""
                SELECT id FROM alerts WHERE id = ? AND correlation_pending = TRUE
                FOR UPDATE SKIP LOCKED
                """, Long.class, id).isEmpty()) {
            return;
        }
        var alert = alerts.findById(id).orElseThrow();
        alert.setCorrelationPending(false);
        if (!"ACTIVE".equals(alert.getStatus()) || alert.getIncidentId() != null ||
                alert.getProjectId() == null || !projects.existsById(alert.getProjectId())) {
            return;
        }
        correlation.correlateAlertToIncident(alert);
        notifications.processInboxAlert(alert);
    }
}

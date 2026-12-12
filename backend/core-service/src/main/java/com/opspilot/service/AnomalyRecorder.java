package com.opspilot.service;

import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.ProjectRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
public class AnomalyRecorder {
    private final JdbcTemplate db;
    private final ProjectRepository projects;
    private final IncidentRepository incidents;
    private final ErrorNotificationAiService analysis;

    public AnomalyRecorder(JdbcTemplate db, ProjectRepository projects, IncidentRepository incidents,
                           ErrorNotificationAiService analysis) {
        this.db = db;
        this.projects = projects;
        this.incidents = incidents;
        this.analysis = analysis;
    }

    @Transactional
    public void record(long id, List<String> findings) {
        if (findings.isEmpty()) return;
        // Serialize across replicas, and keep one open capacity investigation per project.
        if (db.queryForList("SELECT id FROM projects WHERE id=? FOR UPDATE",Long.class,id).isEmpty()) return;
        String title = "Prometheus anomaly · project #" + id;
        if (!incidents.findActiveCorrelationIncidents(title,id,List.of("OPEN","INVESTIGATING","MITIGATED")).isEmpty()) return;
        var project = projects.findById(id).orElseThrow();
        String evidence = String.join(" ",findings);
        var incident = new Incident();
        incident.setProject(project);
        incident.setTitle(title);
        incident.setSeverity("MEDIUM");
        incident.setStatus("OPEN");
        incident.setDescription(evidence);
        incident.setStartedAt(LocalDateTime.now());
        incident.setAlertCount(findings.size());
        incidents.save(incident);

        var notice = new NotificationEntity();
        notice.setUser(project.getOwner());
        notice.setProjectId(id);
        notice.setIncidentId(incident.getId());
        notice.setType("METRIC_ANOMALY");
        notice.setSourceType("PROMETHEUS");
        notice.setTitle(title);
        notice.setMessage(evidence);
        analysis.enrichAndSaveNotification(notice,project.getProjectName(),"Prometheus",evidence);
    }
}

package com.opspilot.service;

import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.ProjectRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class AnomalyRecorder {
    static final int MAX_DESCRIPTION_LENGTH = 4000;
    static final int MAX_NOTIFICATION_MESSAGE_LENGTH = 1000;
    private static final List<String> ACTIVE_STATUSES = List.of("OPEN", "INVESTIGATING", "MITIGATED");
    private static final String TRUNCATED_PREFIX = "[earlier evidence truncated]\n";
    private static final Pattern LEGACY_SEGMENT_SPLIT = Pattern.compile(
            "(?=(?:" + MetricDetector.SIGNALS.values().stream()
                    .map(Pattern::quote)
                    .collect(Collectors.joining("|")) + ") is )");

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
    public void record(long id, List<MetricDetector.Finding> findings) {
        var collapsed = collapseFindings(id, findings);
        if (collapsed.isEmpty()) return;
        // Serialize across replicas, and keep one active anomaly investigation per project.
        if (db.queryForList("SELECT id FROM projects WHERE id=? FOR UPDATE", Long.class, id).isEmpty()) return;

        String title = "Prometheus anomaly · project #" + id;
        var active = incidents.findActiveCorrelationIncidents(title, id, ACTIVE_STATUSES);
        LocalDateTime now = LocalDateTime.now();

        if (active.isEmpty()) {
            var project = projects.findById(id).orElseThrow();
            String evidence = joinEvidence(collapsed);
            var incident = new Incident();
            incident.setProject(project);
            incident.setTitle(title);
            incident.setSeverity("MEDIUM");
            incident.setStatus("OPEN");
            incident.setDescription(appendBoundedEvidence(null, evidence));
            incident.setStartedAt(now);
            incident.setAlertCount(collapsed.size());
            Incident saved = incidents.save(incident);

            persistSignals(saved.getId(), id, collapsed, now);
            emitNotification(project, id, saved.getId(), title, evidence);
            return;
        }

        Incident incident = active.get(0);
        if (incident.getProject() != null && !Long.valueOf(id).equals(incident.getProject().getId())) {
            throw new IllegalStateException("Correlated incident does not belong to project " + id);
        }

        var recordedRanks = queryRecordedSignals(incident.getId(), id);
        Map<String, Integer> highestRank = new HashMap<>(recordedRanks);
        List<MetricDetector.Finding> legacySignals = List.of();
        if (recordedRanks.isEmpty()) {
            legacySignals = inferLegacySignals(id, incident.getDescription());
            for (var legacy : legacySignals) {
                highestRank.merge(legacy.signal(), legacy.condition().rank, Math::max);
            }
        }

        List<MetricDetector.Finding> novel = new ArrayList<>();
        for (var finding : collapsed) {
            int priorRank = highestRank.getOrDefault(finding.signal(), 0);
            if (finding.condition().rank > priorRank) {
                novel.add(finding);
                highestRank.put(finding.signal(), finding.condition().rank);
            }
        }
        if (novel.isEmpty()) return;

        if (!legacySignals.isEmpty()) {
            persistSignals(incident.getId(), id, legacySignals, now);
        }
        persistSignals(incident.getId(), id, novel, now);

        String newEvidence = joinEvidence(novel);
        incident.setDescription(appendBoundedEvidence(incident.getDescription(), newEvidence));
        int previousCount = incident.getAlertCount() != null ? incident.getAlertCount() : 0;
        incident.setAlertCount(previousCount + novel.size());
        Incident saved = incidents.save(incident);

        var project = saved.getProject() != null ? saved.getProject() : projects.findById(id).orElseThrow();
        emitNotification(project, id, saved.getId(), title, newEvidence);
    }

    private static List<MetricDetector.Finding> collapseFindings(long projectId, List<MetricDetector.Finding> findings) {
        if (findings == null || findings.isEmpty()) return List.of();
        Map<String, MetricDetector.Finding> bySignal = new LinkedHashMap<>();
        for (var finding : findings) {
            if (finding == null || finding.project() != projectId || finding.signal() == null
                    || finding.condition() == null || finding.detail() == null || finding.detail().isBlank()) {
                continue;
            }
            bySignal.merge(finding.signal(), finding, (existing, candidate) ->
                    candidate.condition().rank > existing.condition().rank ? candidate : existing);
        }
        return List.copyOf(bySignal.values());
    }

    private Map<String, Integer> queryRecordedSignals(Long incidentId, long projectId) {
        Map<String, Integer> ranks = new HashMap<>();
        db.query(
                "SELECT signal, condition FROM incident_anomaly_signals WHERE incident_id = ? AND project_id = ?",
                rs -> {
                    String signal = rs.getString(1);
                    var condition = MetricDetector.Condition.fromId(rs.getString(2));
                    if (signal != null && condition != null) {
                        ranks.merge(signal, condition.rank, Math::max);
                    }
                },
                incidentId, projectId);
        return ranks;
    }

    private void persistSignals(Long incidentId, long projectId, List<MetricDetector.Finding> findings, LocalDateTime now) {
        Timestamp timestamp = Timestamp.valueOf(now);
        for (var finding : findings) {
            db.update("""
                    INSERT INTO incident_anomaly_signals (incident_id, project_id, signal, condition, recorded_at)
                    VALUES (?, ?, ?, ?, ?)
                    """, incidentId, projectId, finding.signal(), finding.condition().id, timestamp);
        }
    }

    private static List<MetricDetector.Finding> inferLegacySignals(long projectId, String description) {
        if (description == null || description.isBlank()) return List.of();
        Map<String, MetricDetector.Condition> inferred = new LinkedHashMap<>();
        for (String rawSegment : LEGACY_SEGMENT_SPLIT.split(description)) {
            String segment = rawSegment.trim();
            if (segment.isEmpty()) continue;
            for (var entry : MetricDetector.SIGNALS.entrySet()) {
                if (!segment.startsWith(entry.getValue() + " is ")) continue;
                MetricDetector.Condition condition = null;
                if (segment.contains("At least 90% for five samples.")) {
                    condition = MetricDetector.Condition.SUSTAINED;
                } else if (segment.contains("reach 95% within ten minutes.")) {
                    condition = MetricDetector.Condition.FORECAST;
                } else if (segment.contains("Sustained deviation above the baseline.")) {
                    condition = MetricDetector.Condition.SPIKE;
                }
                if (condition != null) {
                    inferred.merge(entry.getKey(), condition, (a, b) -> b.rank > a.rank ? b : a);
                }
            }
        }
        return inferred.entrySet().stream()
                .map(e -> new MetricDetector.Finding(projectId, e.getKey(), e.getValue(), ""))
                .toList();
    }

    private void emitNotification(Project project, long projectId, Long incidentId, String title, String evidence) {
        var notice = new NotificationEntity();
        notice.setUser(project.getOwner());
        notice.setProjectId(projectId);
        notice.setIncidentId(incidentId);
        notice.setType("METRIC_ANOMALY");
        notice.setSourceType("PROMETHEUS");
        notice.setTitle(title);
        notice.setMessage(truncateTail(evidence, MAX_NOTIFICATION_MESSAGE_LENGTH));
        analysis.enrichAndSaveNotification(notice, project.getProjectName(), "Prometheus", evidence);
    }

    private static String joinEvidence(List<MetricDetector.Finding> findings) {
        return findings.stream()
                .map(f -> f.detail().trim())
                .collect(Collectors.joining("\n"));
    }

    static String appendBoundedEvidence(String existing, String addition) {
        String next = addition == null ? "" : addition.trim();
        if (existing == null || existing.isBlank()) {
            return truncateTail(next, MAX_DESCRIPTION_LENGTH);
        }
        if (next.isEmpty()) {
            return truncateTail(existing.trim(), MAX_DESCRIPTION_LENGTH);
        }
        String trimmedExisting = existing.stripTrailing();
        String combined = trimmedExisting + "\n" + next;
        if (combined.length() <= MAX_DESCRIPTION_LENGTH) {
            return combined;
        }
        if (TRUNCATED_PREFIX.length() + next.length() > MAX_DESCRIPTION_LENGTH) {
            return truncateTail(next, MAX_DESCRIPTION_LENGTH);
        }
        int budget = MAX_DESCRIPTION_LENGTH - TRUNCATED_PREFIX.length() - 1 - next.length();
        String[] existingLines = trimmedExisting.split("\\R");
        List<String> kept = new ArrayList<>();
        int used = 0;
        for (int i = existingLines.length - 1; i >= 0; i--) {
            String line = existingLines[i];
            int needed = kept.isEmpty() ? line.length() : line.length() + 1;
            if (used + needed > budget) break;
            kept.add(0, line);
            used += needed;
        }
        if (kept.isEmpty()) {
            return TRUNCATED_PREFIX + next;
        }
        return TRUNCATED_PREFIX + String.join("\n", kept) + "\n" + next;
    }

    private static String truncateTail(String text, int maxLength) {
        if (text == null || text.length() <= maxLength) return text == null ? "" : text;
        return text.substring(0, maxLength - 3) + "...";
    }
}

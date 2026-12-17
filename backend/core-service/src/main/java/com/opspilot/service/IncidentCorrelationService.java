package com.opspilot.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.entity.Alert;
import com.opspilot.entity.Incident;
import com.opspilot.entity.Project;
import com.opspilot.messaging.EventEnvelope;
import com.opspilot.messaging.EventSubscriber;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.ProjectRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.*;

@Service
public class IncidentCorrelationService implements EventSubscriber {

    private static final Logger log = LoggerFactory.getLogger(IncidentCorrelationService.class);
    private static final int DEFAULT_WINDOW_MINUTES = 15;
    private static final int DEFAULT_BLAST_WEIGHT = 2;
    private static final Set<String> CROSS_TOOL_EVENTS = Set.of(
            "POD_CRASHED", "OOMKILLED", "CRASHLOOPBACKOFF", "CONTAINER_EXITED",
            "HIGH_CPU", "HIGH_MEMORY", "HEALTH_CHECK_FAILURE", "BLACKBOX_DOWN",
            "HTTP_5XX", "DEPLOYMENT_FAILED", "PIPELINE_FAILED", "REPEATED_ERROR_LOGS",
            "METRIC_ANOMALY"
    );

    private final IncidentRepository incidentRepository;
    private final ProjectRepository projectRepository;
    private final ObjectMapper objectMapper;

    @Autowired(required = false)
    private JdbcTemplate db;

    @Autowired
    public IncidentCorrelationService(IncidentRepository incidentRepository, ProjectRepository projectRepository, ObjectMapper objectMapper) {
        this.incidentRepository = incidentRepository;
        this.projectRepository = projectRepository;
        this.objectMapper = objectMapper;
    }

    IncidentCorrelationService(IncidentRepository incidentRepository, ProjectRepository projectRepository, ObjectMapper objectMapper, JdbcTemplate db) {
        this.incidentRepository = incidentRepository;
        this.projectRepository = projectRepository;
        this.objectMapper = objectMapper;
        this.db = db;
    }

    public record CorrelationConfig(int windowMinutes, int blastRadiusWeight, List<String> criticalServices) {}

    @Override
    @EventListener
    @org.springframework.core.annotation.Order(0)
    public void onEvent(EventEnvelope event) {
        if ("ALERT_TRIGGERED".equals(event.getEventType().name()) && event.getPayload() instanceof Alert) {
            Alert alert = (Alert) event.getPayload();
            correlateAlertToIncident(alert);
        } else if ("ALERT_RESOLVED".equals(event.getEventType().name()) && event.getPayload() instanceof Alert) {
            Alert alert = (Alert) event.getPayload();
            resolveIncident(alert);
        }
    }

    public void correlateAlertToIncident(Alert alert) {
        String title = String.format("Alert: %s on %s", alert.getEventType(), alert.getResource());
        String env = normalize(alert.getEnvironment());
        String service = normalize(alert.getService() != null ? alert.getService() : alert.getResource());
        LocalDateTime alertTime = alert.getCreatedAt() != null ? alert.getCreatedAt() : LocalDateTime.now();
        CorrelationConfig config = loadConfig(alert.getProjectId());

        List<Incident> activeIncidents = incidentRepository.findActiveCorrelationIncidents(
                title,
                alert.getProjectId(),
                Arrays.asList("OPEN", "INVESTIGATING")
        );

        boolean exactMatch = !activeIncidents.isEmpty();
        Incident incident = exactMatch ? activeIncidents.get(0) : findCrossToolCandidate(alert, env, service, alertTime, config.windowMinutes());
        boolean createdNew = false;

        if (incident != null) {
            log.info("Correlating alert {} to existing incident {}", alert.getId(), incident.getId());
            int count = incident.getAlertCount() != null ? incident.getAlertCount() : 1;
            incident.setAlertCount(count + 1);
            if (env != null && (incident.getEnvironment() == null || incident.getEnvironment().isBlank())) {
                incident.setEnvironment(env);
            }
            if (service != null && (incident.getAffectedService() == null || incident.getAffectedService().isBlank())) {
                incident.setAffectedService(service);
            }
            if (!exactMatch) {
                incident.setAffectedResources(mergeResources(incident.getAffectedResources(), alert.getResource()));
                incident.setSeverity(maxSeverity(incident.getSeverity(), alert.getSeverity()));
                appendTimeline(incident, String.format("Correlated cross-tool alert [%s] on %s (%s)",
                        alert.getEventType(),
                        alert.getResource() != null ? alert.getResource() : "unknown",
                        env != null ? env : "default"));
            } else {
                appendTimeline(incident, String.format("Duplicate alert triggered at %s", LocalDateTime.now()));
            }
        } else {
            createdNew = true;
            log.info("Creating new incident for alert {}", alert.getId());
            incident = new Incident();
            incident.setTitle(title);
            incident.setDescription(alert.getMessage());
            incident.setSeverity(alert.getSeverity() != null ? alert.getSeverity() : "MEDIUM");
            incident.setStatus("OPEN");
            incident.setEnvironment(env);
            incident.setAffectedService(service);
            incident.setAffectedResources(alert.getResource());
            incident.setStartedAt(alertTime);
            incident.setAlertCount(1);
            incident.setCorrelationKey(buildCorrelationKey(alert.getProjectId(), env, service, alert.getEventType()));

            if (alert.getProjectId() != null) {
                Project project = projectRepository.findById(alert.getProjectId()).orElse(null);
                incident.setProject(project);
            }
            appendTimeline(incident, String.format("Incident automatically created from Alert %s", alert.getEventType()));
        }

        applyBlastRadius(incident, config, !exactMatch && !createdNew);
        incidentRepository.save(incident);
        alert.setIncidentId(incident.getId());
        recordRecurrence(alert, env, service, alertTime, createdNew);
    }

    private Incident findCrossToolCandidate(Alert alert, String env, String service, LocalDateTime alertTime, int windowMinutes) {
        if (alert.getProjectId() == null) {
            return null;
        }
        List<Incident> candidates = incidentRepository.findByProject_IdAndStatusInOrderByStartedAtDesc(
                alert.getProjectId(), Arrays.asList("OPEN", "INVESTIGATING"));
        if (candidates == null || candidates.isEmpty()) {
            return null;
        }
        boolean crossToolAllowed = alert.getEventType() != null && CROSS_TOOL_EVENTS.contains(alert.getEventType().toUpperCase(Locale.ROOT));
        for (Incident candidate : candidates) {
            boolean isAlertIncident = (candidate.getCorrelationKey() != null && !candidate.getCorrelationKey().isBlank())
                    || (candidate.getTitle() != null && candidate.getTitle().startsWith("Alert: "));
            if (!isAlertIncident) {
                continue;
            }
            LocalDateTime ref = candidate.getStartedAt() != null ? candidate.getStartedAt() : candidate.getCreatedAt();
            if (ref != null && Math.abs(Duration.between(ref, alertTime).toMinutes()) > windowMinutes) {
                continue;
            }
            String candEnv = normalize(candidate.getEnvironment());
            if (env != null && candEnv != null && !env.equalsIgnoreCase(candEnv)) {
                continue;
            }
            boolean sameTarget = isSameTarget(service, alert.getResource(), candidate);
            if (sameTarget) {
                return candidate;
            }
            // Cross-tool inference: group different failure signals in the same project & explicit environment within the window.
            if (crossToolAllowed && env != null && env.equalsIgnoreCase(candEnv)) {
                return candidate;
            }
        }
        return null;
    }

    private static boolean isSameTarget(String service, String resource, Incident candidate) {
        Set<String> incTokens = new HashSet<>();
        addTokens(incTokens, candidate.getAffectedService());
        addTokens(incTokens, candidate.getAffectedResources());
        if (service != null && incTokens.contains(service.toLowerCase(Locale.ROOT))) return true;
        return resource != null && incTokens.contains(resource.trim().toLowerCase(Locale.ROOT));
    }

    private static void addTokens(Set<String> target, String csv) {
        if (csv == null || csv.isBlank()) return;
        for (String part : csv.split(",")) {
            String trimmed = part.trim().toLowerCase(Locale.ROOT);
            if (!trimmed.isEmpty()) target.add(trimmed);
        }
    }

    private static String mergeResources(String existing, String addition) {
        LinkedHashSet<String> items = new LinkedHashSet<>();
        if (existing != null && !existing.isBlank()) {
            for (String s : existing.split(",")) {
                if (!s.isBlank()) items.add(s.trim());
            }
        }
        if (addition != null && !addition.isBlank()) {
            items.add(addition.trim());
        }
        String joined = String.join(", ", items);
        return joined.length() <= 255 ? joined : joined.substring(0, 255);
    }

    private void applyBlastRadius(Incident incident, CorrelationConfig config, boolean crossToolMerged) {
        int distinctResources = 1;
        if (incident.getAffectedResources() != null && !incident.getAffectedResources().isBlank()) {
            distinctResources = (int) Arrays.stream(incident.getAffectedResources().split(","))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .distinct()
                    .count();
            distinctResources = Math.max(1, distinctResources);
        }
        boolean criticalMatch = false;
        if (!config.criticalServices().isEmpty()) {
            Set<String> targets = new HashSet<>();
            addTokens(targets, incident.getAffectedService());
            addTokens(targets, incident.getAffectedResources());
            for (String critical : config.criticalServices()) {
                if (targets.contains(critical.toLowerCase(Locale.ROOT))) {
                    criticalMatch = true;
                    break;
                }
            }
        }
        int alertCount = incident.getAlertCount() != null ? incident.getAlertCount() : 1;
        int sevRank = severityRank(incident.getSeverity());
        String radius;
        if ((criticalMatch && (alertCount >= 2 || sevRank >= 3)) || distinctResources >= 3 || alertCount >= 5) {
            radius = "PROJECT_WIDE";
        } else if (crossToolMerged || distinctResources >= 2 || alertCount >= 3) {
            radius = "ENVIRONMENT";
        } else {
            radius = "SERVICE";
        }
        int score = (sevRank * 10) + (alertCount * config.blastRadiusWeight()) + (distinctResources * 5) + (criticalMatch ? 15 : 0);
        incident.setBlastRadius(radius);
        incident.setBlastRadiusScore(score);
    }

    private CorrelationConfig loadConfig(Long projectId) {
        if (db == null || projectId == null) {
            return new CorrelationConfig(DEFAULT_WINDOW_MINUTES, DEFAULT_BLAST_WEIGHT, List.of());
        }
        try {
            var rows = db.query("""
                    SELECT correlation_window_minutes, blast_radius_weight, critical_services
                    FROM alert_correlation_configs WHERE project_id = ?
                    """, (rs, n) -> {
                String raw = rs.getString(3);
                List<String> critical = raw == null || raw.isBlank() ? List.of() :
                        Arrays.stream(raw.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
                return new CorrelationConfig(Math.max(1, rs.getInt(1)), Math.max(1, rs.getInt(2)), critical);
            }, projectId);
            return rows.isEmpty() ? new CorrelationConfig(DEFAULT_WINDOW_MINUTES, DEFAULT_BLAST_WEIGHT, List.of()) : rows.get(0);
        } catch (RuntimeException ignored) {
            return new CorrelationConfig(DEFAULT_WINDOW_MINUTES, DEFAULT_BLAST_WEIGHT, List.of());
        }
    }

    private void recordRecurrence(Alert alert, String env, String service, LocalDateTime seenAt, boolean createdNew) {
        if (db == null || alert.getProjectId() == null) return;
        String envKey = env == null ? "" : truncate(env, 50);
        String target = truncate(service != null ? service : (alert.getResource() != null ? alert.getResource() : "unknown"), 255);
        String eventType = truncate(alert.getEventType() != null ? alert.getEventType() : "UNKNOWN", 100);
        Timestamp ts = Timestamp.valueOf(seenAt);
        try {
            int updated = db.update("""
                    UPDATE alert_recurrence_stats
                    SET occurrence_count = occurrence_count + 1,
                        incident_count = incident_count + ?,
                        last_seen_at = ?
                    WHERE project_id = ? AND environment = ? AND service_or_resource = ? AND event_type = ?
                    """, createdNew ? 1 : 0, ts, alert.getProjectId(), envKey, target, eventType);
            if (updated == 0) {
                db.update("""
                        INSERT INTO alert_recurrence_stats (
                            project_id, environment, service_or_resource, event_type, occurrence_count, incident_count, last_seen_at
                        ) VALUES (?, ?, ?, ?, 1, ?, ?)
                        """, alert.getProjectId(), envKey, target, eventType, createdNew ? 1 : 0, ts);
            }
        } catch (RuntimeException ex) {
            log.debug("Could not persist alert recurrence stat for project {}: {}", alert.getProjectId(), ex.getMessage());
        }
    }

    public void resolveIncident(Alert alert) {
        String title = String.format("Alert: %s on %s", alert.getEventType(), alert.getResource());

        List<Incident> activeIncidents = incidentRepository.findActiveCorrelationIncidents(
                title,
                alert.getProjectId(),
                Arrays.asList("OPEN", "INVESTIGATING", "MITIGATED")
        );

        for (Incident incident : activeIncidents) {
            incident.setStatus("RESOLVED");
            incident.setResolvedAt(LocalDateTime.now());
            appendTimeline(incident, "Incident resolved automatically by Alert Engine.");
            incidentRepository.save(incident);
        }
    }

    private void appendTimeline(Incident incident, String eventMsg) {
        try {
            List<String> timelineEvents;
            if (incident.getTimeline() == null || incident.getTimeline().equals("[]") || incident.getTimeline().trim().isEmpty()) {
                timelineEvents = new ArrayList<>();
            } else {
                timelineEvents = objectMapper.readValue(incident.getTimeline(), new TypeReference<List<String>>() {});
            }
            timelineEvents.add(eventMsg);
            incident.setTimeline(objectMapper.writeValueAsString(timelineEvents));
        } catch (Exception e) {
            log.error("Failed to append timeline event", e);
        }
    }

    private static int severityRank(String severity) {
        if (severity == null) return 2;
        return switch (severity.trim().toUpperCase(Locale.ROOT)) {
            case "CRITICAL" -> 4;
            case "HIGH", "ERROR" -> 3;
            case "WARNING", "MEDIUM" -> 2;
            default -> 1;
        };
    }

    private static String maxSeverity(String a, String b) {
        return severityRank(b) > severityRank(a) ? b : a;
    }

    private static String normalize(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }

    private static String buildCorrelationKey(Long projectId, String env, String service, String eventType) {
        return (projectId == null ? "global" : projectId) + "|" + (env == null ? "" : env) + "|" +
                (service == null ? "" : service) + "|" + (eventType == null ? "" : eventType);
    }
}

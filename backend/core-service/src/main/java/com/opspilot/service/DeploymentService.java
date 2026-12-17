package com.opspilot.service;

import com.opspilot.security.ProjectScope;
import com.opspilot.dto.DeploymentRequest;
import com.opspilot.dto.DeploymentResponse;
import com.opspilot.entity.*;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.Collectors;

/**
 * Deployments are records of deployments that happened elsewhere: recorded through the API (by a person or
 * a CI step) or reported by GitHub deployment webhooks. OpsPilot does not run deployments itself.
 */
@Service
public class DeploymentService {

    /** Project logs this long before and after a deployment are shown as its logs. */
    static final int LOG_WINDOW_BEFORE_MINUTES = 5;
    static final int LOG_WINDOW_AFTER_MINUTES = 15;
    static final int MAX_DEPLOYMENT_LOGS = 500;

    @Autowired
    private DeploymentRepository deploymentRepository;

    @Autowired
    private LogRepository logRepository;

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired(required = false)
    private ErrorNotificationAiService errorNotificationAiService;

    @Autowired
    private ProjectScope projectScope;

    @Autowired(required = false)
    private DeploymentRiskService deploymentRiskService;

    @Autowired(required = false)
    private JdbcTemplate db;

    public record LinkedRiskCheck(Long id, int score, String level, String strategy, LocalDateTime checkedAt) {}
    public record AttributedSloBreach(Long id, Long sloId, String sloName, String breachType, double observedValue,
                                      double targetValue, double burnRate, String attributionSummary, LocalDateTime detectedAt) {}
    public record LinkedIncident(Long id, String title, String severity, String status, String environment, String blastRadius) {}
    public record DeploymentInsights(LinkedRiskCheck riskCheck, List<AttributedSloBreach> sloBreaches, List<LinkedIncident> incidents) {}

    /** Records a deployment of the project, attributed to the caller (who must be able to see the project). */
    @Transactional
    public DeploymentResponse recordDeployment(Long projectId, DeploymentRequest request, User currentUser) {
        Project project = projectScope.require(projectId, currentUser);
        String status = normalizeStatus(request.getStatus());

        LocalDateTime now = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        Deployment deployment = new Deployment(project, currentUser, request.getVersion().trim(),
                request.getEnvironment().trim(), status);
        deployment.setService(blankToNull(request.getService()));
        deployment.setSource(Deployment.SOURCE_MANUAL);
        deployment.setUrl(blankToNull(request.getUrl()));
        deployment.setDeployedAt(now);
        deployment.setUpdatedAt(now);
        Deployment saved = deploymentRepository.save(deployment);
        if (deploymentRiskService != null
                && (Deployment.SUCCEEDED.equals(status) || Deployment.FAILED.equals(status))) {
            deploymentRiskService.linkLatestCheck(saved);
        }

        logRepository.save(new LogEntity(saved, "deployments", Deployment.FAILED.equals(status) ? "ERROR" : "INFO",
                "Deployment #" + saved.getId() + " of " + project.getProjectName() + " " + saved.getVersion()
                        + " to " + saved.getEnvironment() + " recorded as " + status + " by " + currentUser.getName()));

        if (Deployment.FAILED.equals(status) && project.getOwner() != null) {
            NotificationEntity notif = new NotificationEntity(project.getOwner(), saved,
                    "Deployment #" + saved.getId() + " (" + project.getProjectName() + " " + saved.getVersion() + ") failed on "
                            + saved.getEnvironment(), "DEPLOYMENT_FAILED");
            notif.setProjectId(project.getId());
            notif.setSourceType("DEPLOYMENT");
            notif.setTitle("Deployment Failed · " + project.getProjectName() + " (" + saved.getVersion() + ")");
            if (errorNotificationAiService != null) {
                errorNotificationAiService.enrichAndSaveNotification(notif, project.getProjectName(), saved.getEnvironment(), notif.getMessage());
            } else {
                notificationRepository.save(notif);
            }
        }
        return mapToResponse(saved);
    }

    static String normalizeStatus(String status) {
        return Deployment.normalizeStatus(status);
    }

    public List<DeploymentResponse> getDeploymentsForProject(Long projectId, User currentUser) {
        Project project = projectScope.require(projectId, currentUser);

        List<Deployment> deployments = deploymentRepository.findByProjectOrderByDeployedAtDesc(project);
        return deployments.stream()
                .map(this::mapToResponse)
                .collect(Collectors.toList());
    }

    public List<DeploymentResponse> getAllDeployments(User currentUser) {
        List<Deployment> deployments = projectScope.visibleProjectIds(currentUser)
                .map(ids -> ids.isEmpty() ? List.<Deployment>of() : deploymentRepository.findByProject_IdInOrderByDeployedAtDesc(ids))
                .orElseGet(deploymentRepository::findAllByOrderByDeployedAtDesc);
        return deployments.stream()
                .map(this::mapToResponse)
                .collect(Collectors.toList());
    }

    public DeploymentResponse getDeploymentById(Long id, User currentUser) {
        return mapToResponse(findVisibleDeployment(id, currentUser));
    }

    private Deployment findVisibleDeployment(Long id, User currentUser) {
        Deployment d = deploymentRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Deployment not found"));
        projectScope.requireAccess(d.getProject(), currentUser);
        return d;
    }

    /** The project's logs from just before the deployment until after its last status update, oldest first. */
    public List<LogEntity> getDeploymentLogs(Long id, User currentUser) {
        Deployment d = findVisibleDeployment(id, currentUser);
        LocalDateTime at = d.getDeployedAt();
        // Long deployments keep reporting status; follow them until their last update.
        LocalDateTime last = d.getUpdatedAt() != null && d.getUpdatedAt().isAfter(at) ? d.getUpdatedAt() : at;
        List<LogEntity> logs = new ArrayList<>(logRepository.findProjectLogsBetween(d.getProject().getId(),
                at.minusMinutes(LOG_WINDOW_BEFORE_MINUTES), last.plusMinutes(LOG_WINDOW_AFTER_MINUTES), false,
                PageRequest.of(0, MAX_DEPLOYMENT_LOGS)));
        Collections.reverse(logs);
        return logs;
    }

    public DeploymentInsights getDeploymentInsights(Long id, User currentUser) {
        Deployment d = findVisibleDeployment(id, currentUser);
        if (db == null) {
            return new DeploymentInsights(null, List.of(), List.of());
        }
        Long projectId = d.getProject().getId();
        List<LinkedRiskCheck> checks = db.query("""
                SELECT id, score, level, strategy, checked_at
                FROM deployment_risk_checks
                WHERE deployment_id = ? AND project_id = ?
                ORDER BY id DESC LIMIT 1
                """, (rs, n) -> new LinkedRiskCheck(
                rs.getLong(1), rs.getInt(2), rs.getString(3), rs.getString(4),
                rs.getTimestamp(5) != null ? rs.getTimestamp(5).toLocalDateTime() : null
        ), id, projectId);

        List<AttributedSloBreach> breaches = db.query("""
                SELECT b.id, b.slo_id, o.name, b.breach_type, b.observed_value, b.target_value, b.burn_rate, b.attribution_summary, b.detected_at
                FROM slo_breach_attributions b
                JOIN slo_objectives o ON o.id = b.slo_id
                WHERE b.attributed_deployment_id = ? AND b.project_id = ?
                ORDER BY b.id DESC LIMIT 10
                """, (rs, n) -> new AttributedSloBreach(
                rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                rs.getDouble(5), rs.getDouble(6), rs.getDouble(7), rs.getString(8),
                rs.getTimestamp(9) != null ? rs.getTimestamp(9).toLocalDateTime() : null
        ), id, projectId);

        List<LinkedIncident> linkedIncidents = db.query("""
                SELECT id, title, severity, status, environment, blast_radius
                FROM incidents
                WHERE deployment_id = ? AND project_id = ?
                ORDER BY id DESC LIMIT 10
                """, (rs, n) -> new LinkedIncident(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                rs.getString(5), rs.getString(6)
        ), id, projectId);

        return new DeploymentInsights(checks.isEmpty() ? null : checks.get(0), breaches, linkedIncidents);
    }

    private DeploymentResponse mapToResponse(Deployment deployment) {
        // Attribution is only ever the real deployer: an OpsPilot user, or the provider's actor.
        User by = deployment.getDeployedBy();
        DeploymentResponse response = new DeploymentResponse(
                deployment.getId(),
                deployment.getProject().getId(),
                deployment.getProject().getProjectName(),
                by != null ? by.getId() : null,
                by != null ? by.getName() : deployment.getActor(),
                deployment.getVersion(),
                deployment.getEnvironment(),
                deployment.getStatus(),
                deployment.getDeployedAt()
        );
        response.setService(deployment.getService());
        response.setSource(deployment.getSource());
        response.setUrl(deployment.getUrl());
        response.setActor(deployment.getActor());
        return response;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}

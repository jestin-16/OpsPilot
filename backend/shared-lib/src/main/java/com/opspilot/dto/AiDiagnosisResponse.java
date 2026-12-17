package com.opspilot.dto;

import com.opspilot.entity.LogEntity;

import java.util.List;
import java.util.Map;

public class AiDiagnosisResponse {
    public record DeepLink(String label, String path) {}
    public record AgentStep(String tool, String summary, boolean ok) {}
    public record ActionProposal(
            String proposalId,
            String actionKind,
            String title,
            String description,
            Long projectId,
            Long incidentId,
            Long pipelineRunId,
            Map<String, Object> payload,
            boolean requiresApproval
    ) {}

    private Long projectId;
    private Long incidentId;
    private Long pipelineRunId;
    private List<DeepLink> links;
    private List<AgentStep> agentSteps;
    private List<ActionProposal> actionProposals;
    public Long getProjectId() { return projectId; }
    public void setProjectId(Long id) { projectId = id; }
    public Long getIncidentId() { return incidentId; }
    public void setIncidentId(Long id) { incidentId = id; }
    public Long getPipelineRunId() { return pipelineRunId; }
    public void setPipelineRunId(Long id) { pipelineRunId = id; }
    public List<DeepLink> getLinks() { return links; }
    public void setLinks(List<DeepLink> links) { this.links = links; }
    public List<AgentStep> getAgentSteps() { return agentSteps; }
    public void setAgentSteps(List<AgentStep> agentSteps) { this.agentSteps = agentSteps; }
    public List<ActionProposal> getActionProposals() { return actionProposals; }
    public void setActionProposals(List<ActionProposal> actionProposals) { this.actionProposals = actionProposals; }

    private String query;
    private String rootCause;
    private String confidence;
    private String summary;
    private String suggestedRemediation;
    private Long correlatedDeploymentId;
    private String correlatedDeploymentVersion;
    private List<LogEntity> correlatedLogs;
    private String engineModel;
    private Integer inferenceLatencyMs;

    public AiDiagnosisResponse() {}

    public AiDiagnosisResponse(String query, String rootCause, String confidence, String summary, String suggestedRemediation, Long correlatedDeploymentId, String correlatedDeploymentVersion, List<LogEntity> correlatedLogs) {
        this(query, rootCause, confidence, summary, suggestedRemediation, correlatedDeploymentId, correlatedDeploymentVersion, correlatedLogs, "OpsPilot-RuleBased-Fallback", 0);
    }

    public AiDiagnosisResponse(String query, String rootCause, String confidence, String summary, String suggestedRemediation, Long correlatedDeploymentId, String correlatedDeploymentVersion, List<LogEntity> correlatedLogs, String engineModel, Integer inferenceLatencyMs) {
        this.query = query;
        this.rootCause = rootCause;
        this.confidence = confidence;
        this.summary = summary;
        this.suggestedRemediation = suggestedRemediation;
        this.correlatedDeploymentId = correlatedDeploymentId;
        this.correlatedDeploymentVersion = correlatedDeploymentVersion;
        this.correlatedLogs = correlatedLogs;
        this.engineModel = engineModel;
        this.inferenceLatencyMs = inferenceLatencyMs;
    }

    public String getQuery() {
        return query;
    }

    public void setQuery(String query) {
        this.query = query;
    }

    public String getRootCause() {
        return rootCause;
    }

    public void setRootCause(String rootCause) {
        this.rootCause = rootCause;
    }

    public String getConfidence() {
        return confidence;
    }

    public void setConfidence(String confidence) {
        this.confidence = confidence;
    }

    public String getSummary() {
        return summary;
    }

    public void setSummary(String summary) {
        this.summary = summary;
    }

    public String getSuggestedRemediation() {
        return suggestedRemediation;
    }

    public void setSuggestedRemediation(String suggestedRemediation) {
        this.suggestedRemediation = suggestedRemediation;
    }

    public Long getCorrelatedDeploymentId() {
        return correlatedDeploymentId;
    }

    public void setCorrelatedDeploymentId(Long correlatedDeploymentId) {
        this.correlatedDeploymentId = correlatedDeploymentId;
    }

    public String getCorrelatedDeploymentVersion() {
        return correlatedDeploymentVersion;
    }

    public void setCorrelatedDeploymentVersion(String correlatedDeploymentVersion) {
        this.correlatedDeploymentVersion = correlatedDeploymentVersion;
    }

    public List<LogEntity> getCorrelatedLogs() {
        return correlatedLogs;
    }

    public void setCorrelatedLogs(List<LogEntity> correlatedLogs) {
        this.correlatedLogs = correlatedLogs;
    }

    public String getEngineModel() {
        return engineModel;
    }

    public void setEngineModel(String engineModel) {
        this.engineModel = engineModel;
    }

    public Integer getInferenceLatencyMs() {
        return inferenceLatencyMs;
    }

    public void setInferenceLatencyMs(Integer inferenceLatencyMs) {
        this.inferenceLatencyMs = inferenceLatencyMs;
    }
}

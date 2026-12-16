package com.opspilot.dto;

public class AiQueryRequest {
    private String prompt;
    private Long deploymentId;
    private Long projectId;

    public AiQueryRequest() {}

    public AiQueryRequest(String prompt, Long deploymentId) {
        this.prompt = prompt;
        this.deploymentId = deploymentId;
    }

    public AiQueryRequest(String prompt, Long deploymentId, Long projectId) {
        this.prompt = prompt;
        this.deploymentId = deploymentId;
        this.projectId = projectId;
    }

    public String getPrompt() {
        return prompt;
    }

    public void setPrompt(String prompt) {
        this.prompt = prompt;
    }

    public Long getDeploymentId() {
        return deploymentId;
    }

    public void setDeploymentId(Long deploymentId) {
        this.deploymentId = deploymentId;
    }

    public Long getProjectId() {
        return projectId;
    }

    public void setProjectId(Long projectId) {
        this.projectId = projectId;
    }
}

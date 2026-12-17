package com.opspilot.dto;

import java.util.List;

public class AiQueryRequest {
    public static class HistoryItem {
        private String role;
        private String content;

        public HistoryItem() {}

        public HistoryItem(String role, String content) {
            this.role = role;
            this.content = content;
        }

        public String getRole() {
            return role;
        }

        public void setRole(String role) {
            this.role = role;
        }

        public String getContent() {
            return content;
        }

        public void setContent(String content) {
            this.content = content;
        }
    }

    private String prompt;
    private Long deploymentId;
    private Long projectId;
    private List<HistoryItem> history;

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

    public List<HistoryItem> getHistory() {
        return history;
    }

    public void setHistory(List<HistoryItem> history) {
        this.history = history;
    }
}

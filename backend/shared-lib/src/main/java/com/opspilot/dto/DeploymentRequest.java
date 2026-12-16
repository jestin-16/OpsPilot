package com.opspilot.dto;

import com.opspilot.validation.ValidationRules;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public class DeploymentRequest {

    @NotBlank(message = "Version is required")
    @Size(max = 100)
    @Pattern(regexp = ValidationRules.DEPLOYMENT_VERSION, message = "Use a valid version tag, build number or commit hash")
    private String version;

    @NotBlank(message = "Environment is required")
    @Pattern(regexp = ValidationRules.DEPLOYMENT_ENVIRONMENT, message = "Choose a valid deployment environment")
    private String environment; // Dev, Staging, Production

    /** Outcome being recorded: In progress, Succeeded (default), Failed or Inactive. */
    @Pattern(regexp = "In progress|Succeeded|Failed|Inactive", message = "Choose a valid deployment outcome")
    private String status;

    /** Where this deployment is reachable, if known. */
    @jakarta.validation.constraints.Size(max = 1024)
    private String url;

    /** Optional service within the project that this deployment targets. */
    @Size(max = 100, message = "Service name must be 100 characters or fewer")
    @Pattern(regexp = "^$|" + ValidationRules.RESOURCE_NAME, message = "Service name contains invalid characters")
    private String service;

    public DeploymentRequest() {
    }

    public DeploymentRequest(String version, String environment) {
        this.version = version;
        this.environment = environment;
    }

    public String getVersion() {
        return version;
    }

    public void setVersion(String version) {
        this.version = version;
    }

    public String getEnvironment() {
        return environment;
    }

    public void setEnvironment(String environment) {
        this.environment = environment;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getUrl() {
        return url;
    }

    public void setUrl(String url) {
        this.url = url;
    }

    public String getService() {
        return service;
    }

    public void setService(String service) {
        this.service = service == null || service.isBlank() ? null : service.trim();
    }
}

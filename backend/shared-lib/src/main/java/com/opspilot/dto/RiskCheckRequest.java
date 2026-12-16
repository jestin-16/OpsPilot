package com.opspilot.dto;

import com.opspilot.validation.ValidationRules;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Explicit pre-deployment risk check snapshot request. */
public class RiskCheckRequest {

    @NotBlank(message = "Version is required")
    @Size(max = 100, message = "Version must be 100 characters or fewer")
    @Pattern(regexp = ValidationRules.DEPLOYMENT_VERSION, message = "Use a valid version tag, build number or commit hash")
    private String version;

    @NotBlank(message = "Environment is required")
    @Pattern(regexp = ValidationRules.DEPLOYMENT_ENVIRONMENT, message = "Choose a valid deployment environment")
    private String environment;

    @Size(max = 100, message = "Service name must be 100 characters or fewer")
    @Pattern(regexp = "^$|" + ValidationRules.RESOURCE_NAME, message = "Service name contains invalid characters")
    private String service;

    public RiskCheckRequest() {
    }

    public RiskCheckRequest(String version, String environment) {
        setVersion(version);
        setEnvironment(environment);
    }

    public RiskCheckRequest(String version, String environment, String service) {
        setVersion(version);
        setEnvironment(environment);
        setService(service);
    }

    public String getVersion() {
        return version;
    }

    public void setVersion(String version) {
        this.version = version == null ? null : version.trim();
    }

    public String getEnvironment() {
        return environment;
    }

    public void setEnvironment(String environment) {
        this.environment = environment == null ? null : environment.trim();
    }

    public String getService() {
        return service;
    }

    public void setService(String service) {
        this.service = service == null || service.isBlank() ? null : service.trim();
    }
}

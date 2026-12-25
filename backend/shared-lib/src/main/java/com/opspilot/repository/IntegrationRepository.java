package com.opspilot.repository;

import com.opspilot.entity.Integration;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface IntegrationRepository extends JpaRepository<Integration, Long> {
    List<Integration> findByProjectId(Long projectId);

    List<Integration> findByProjectIdAndProvider(Long projectId, com.opspilot.enums.ProviderType provider);

    java.util.Optional<Integration> findByIdAndProjectId(Long id, Long projectId);

    java.util.Optional<Integration> findByIngestTokenHash(String ingestTokenHash);

    List<Integration> findByStatus(com.opspilot.enums.IntegrationStatus status);

    @org.springframework.data.jpa.repository.Query(
            "SELECT i FROM Integration i JOIN FETCH i.project " +
            "WHERE i.provider = com.opspilot.enums.ProviderType.KUBERNETES " +
            "AND i.status = com.opspilot.enums.IntegrationStatus.CONNECTED")
    List<Integration> findActiveKubernetesIntegrationsWithProject();
}

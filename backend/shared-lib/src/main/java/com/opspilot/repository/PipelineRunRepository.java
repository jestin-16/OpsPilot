package com.opspilot.repository;

import com.opspilot.entity.PipelineRunEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface PipelineRunRepository extends JpaRepository<PipelineRunEntity, Long> {
    List<PipelineRunEntity> findAllByOrderByCreatedAtDesc();
    List<PipelineRunEntity> findByProject_IdOrderByCreatedAtDesc(Long projectId);
    void deleteByProject_Id(Long projectId);
    java.util.Optional<PipelineRunEntity> findByExternalRunId(String externalRunId);
    java.util.Optional<PipelineRunEntity> findFirstBySource_IdAndExternalRunId(Long sourceId, String externalRunId);
    java.util.Optional<PipelineRunEntity> findFirstByProject_IdAndEventTypeAndRepoUrlAndExternalRunIdOrderByRunIdDesc(
            Long projectId, String eventType, String repoUrl, String externalRunId);
    java.util.Optional<PipelineRunEntity> findFirstBySource_IdOrderByCreatedAtDesc(Long sourceId);

    // Scoped list for non-privileged users (ProjectScope.visibleProjectIds).
    List<PipelineRunEntity> findByProject_IdInOrderByCreatedAtDesc(java.util.Collection<Long> projectIds);
}

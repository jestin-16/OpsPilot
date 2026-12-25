package com.opspilot.repository;

import com.opspilot.entity.LogSourceEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface LogSourceRepository extends JpaRepository<LogSourceEntity, Long> {
    List<LogSourceEntity> findByProject_Id(Long projectId);
    List<LogSourceEntity> findByIngestionModeAndIsActiveTrue(String ingestionMode);

    @Query("SELECT s FROM LogSourceEntity s JOIN FETCH s.project " +
           "WHERE UPPER(s.ingestionMode) = 'WEBHOOK' AND s.isActive = true")
    List<LogSourceEntity> findActiveWebhookSourcesWithProject();

    java.util.Optional<LogSourceEntity> findByPublicId(String publicId);
    void deleteByProject_Id(Long projectId);
}

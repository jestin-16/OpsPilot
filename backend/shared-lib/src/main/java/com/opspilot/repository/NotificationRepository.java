package com.opspilot.repository;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import java.time.LocalDateTime;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface NotificationRepository extends JpaRepository<NotificationEntity, Long> {
    List<NotificationEntity> findByUserIdOrderByCreatedAtDesc(Long userId);
    List<NotificationEntity> findByUserIdOrUserIsNullOrderByCreatedAtDesc(Long userId);
    List<NotificationEntity> findAllByOrderByCreatedAtDesc();
    boolean existsByIncidentIdAndTypeAndUser(Long incidentId, String type, User user);
    boolean existsByIncidentIdAndTypeAndCreatedAtAfter(Long incidentId, String type, LocalDateTime after);
    boolean existsByPipelineRunIdAndType(Long pipelineRunId, String type);
}

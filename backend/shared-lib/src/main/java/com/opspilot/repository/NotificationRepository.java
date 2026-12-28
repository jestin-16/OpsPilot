package com.opspilot.repository;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.User;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Repository
public interface NotificationRepository extends JpaRepository<NotificationEntity, Long> {
    List<NotificationEntity> findByUserIdOrderByCreatedAtDesc(Long userId);
    List<NotificationEntity> findByUserIdOrUserIsNullOrderByCreatedAtDesc(Long userId);
    List<NotificationEntity> findAllByOrderByCreatedAtDesc();
    boolean existsByIncidentIdAndTypeAndUser(Long incidentId, String type, User user);
    boolean existsByIncidentIdAndTypeAndCreatedAtAfter(Long incidentId, String type, LocalDateTime after);
    boolean existsByPipelineRunIdAndType(Long pipelineRunId, String type);

    @Query("""
            SELECT n FROM NotificationEntity n
            LEFT JOIN FETCH n.user
            LEFT JOIN FETCH n.deployment
            WHERE (n.user.id = :userId OR n.user IS NULL)
              AND (n.projectId IS NULL OR n.projectId = :projectId)
            ORDER BY n.createdAt DESC, n.notificationId DESC
            """)
    List<NotificationEntity> findVisibleForProject(@Param("userId") Long userId, @Param("projectId") Long projectId);

    @Query("""
            SELECT n FROM NotificationEntity n
            LEFT JOIN FETCH n.user
            LEFT JOIN FETCH n.deployment
            WHERE (n.user.id = :userId OR n.user IS NULL)
            ORDER BY n.createdAt DESC, n.notificationId DESC
            """)
    List<NotificationEntity> findVisibleForPrivilegedUser(@Param("userId") Long userId);

    @Query("""
            SELECT n FROM NotificationEntity n
            LEFT JOIN FETCH n.user
            LEFT JOIN FETCH n.deployment
            WHERE (n.user.id = :userId OR n.user IS NULL)
              AND (n.projectId IS NULL OR n.projectId IN (SELECT p.id FROM Project p WHERE p.owner.id = :userId))
            ORDER BY n.createdAt DESC, n.notificationId DESC
            """)
    List<NotificationEntity> findVisibleForOwner(@Param("userId") Long userId);

    @Transactional
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("UPDATE NotificationEntity n SET n.isRead = true WHERE n.user.id = :userId AND n.isRead = false AND n.notificationId IN :notificationIds")
    int markPrivateAsReadByIds(@Param("userId") Long userId, @Param("notificationIds") Collection<Long> notificationIds);

    @Transactional
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("UPDATE NotificationEntity n SET n.sourceType = :sourceType, n.title = :title, n.aiExplanation = :aiExplanation, n.aiRemediation = :aiRemediation WHERE n.notificationId = :notificationId")
    int updateAiAnalysis(@Param("notificationId") Long notificationId,
                         @Param("sourceType") String sourceType,
                         @Param("title") String title,
                         @Param("aiExplanation") String aiExplanation,
                         @Param("aiRemediation") String aiRemediation);

    @Query("SELECT n.isRead FROM NotificationEntity n WHERE n.notificationId = :notificationId")
    Optional<Boolean> findIsReadById(@Param("notificationId") Long notificationId);
}

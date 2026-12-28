package com.opspilot.repository;

import com.opspilot.entity.NotificationReadReceipt;
import com.opspilot.entity.NotificationReadReceiptId;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.Set;

@Repository
public interface NotificationReadReceiptRepository extends JpaRepository<NotificationReadReceipt, NotificationReadReceiptId> {

    @Query("SELECT r.notificationId FROM NotificationReadReceipt r WHERE r.userId = :userId AND r.notificationId IN :notificationIds")
    Set<Long> findReadNotificationIds(@Param("userId") Long userId, @Param("notificationIds") Collection<Long> notificationIds);

    boolean existsByNotificationIdAndUserId(Long notificationId, Long userId);

    @Transactional
    @Modifying(flushAutomatically = true)
    @Query(value = """
            INSERT INTO notification_read_receipts (notification_id, user_id, read_at)
            SELECT n.notification_id, :userId, :readAt
            FROM notifications n
            WHERE n.notification_id = :notificationId
              AND n.user_id IS NULL
            ON CONFLICT DO NOTHING
            """, nativeQuery = true)
    int insertIgnore(@Param("notificationId") Long notificationId,
                     @Param("userId") Long userId,
                     @Param("readAt") LocalDateTime readAt);

    @Transactional
    @Modifying(flushAutomatically = true)
    @Query(value = """
            INSERT INTO notification_read_receipts (notification_id, user_id, read_at)
            SELECT n.notification_id, :userId, :readAt
            FROM notifications n
            WHERE n.notification_id IN (:notificationIds)
              AND n.user_id IS NULL
              AND NOT EXISTS (
                  SELECT 1
                  FROM notification_read_receipts r
                  WHERE r.notification_id = n.notification_id
                    AND r.user_id = :userId
              )
            ON CONFLICT DO NOTHING
            """, nativeQuery = true)
    int insertIgnoreBatch(@Param("userId") Long userId,
                          @Param("notificationIds") Collection<Long> notificationIds,
                          @Param("readAt") LocalDateTime readAt);
}

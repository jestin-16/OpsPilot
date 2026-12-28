package com.opspilot.entity;

import jakarta.persistence.*;
import java.time.LocalDateTime;

@Entity
@Table(name = "notification_read_receipts")
@IdClass(NotificationReadReceiptId.class)
public class NotificationReadReceipt {

    @Id
    @Column(name = "notification_id", nullable = false)
    private Long notificationId;

    @Id
    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "read_at", nullable = false)
    private LocalDateTime readAt;

    public NotificationReadReceipt() {
        this.readAt = LocalDateTime.now();
    }

    public NotificationReadReceipt(Long notificationId, Long userId, LocalDateTime readAt) {
        this.notificationId = notificationId;
        this.userId = userId;
        this.readAt = readAt != null ? readAt : LocalDateTime.now();
    }

    public Long getNotificationId() {
        return notificationId;
    }

    public void setNotificationId(Long notificationId) {
        this.notificationId = notificationId;
    }

    public Long getUserId() {
        return userId;
    }

    public void setUserId(Long userId) {
        this.userId = userId;
    }

    public LocalDateTime getReadAt() {
        return readAt;
    }

    public void setReadAt(LocalDateTime readAt) {
        this.readAt = readAt;
    }
}

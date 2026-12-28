package com.opspilot.entity;

import java.io.Serializable;
import java.util.Objects;

public class NotificationReadReceiptId implements Serializable {

    private Long notificationId;
    private Long userId;

    public NotificationReadReceiptId() {
    }

    public NotificationReadReceiptId(Long notificationId, Long userId) {
        this.notificationId = notificationId;
        this.userId = userId;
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

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof NotificationReadReceiptId that)) return false;
        return Objects.equals(notificationId, that.notificationId)
                && Objects.equals(userId, that.userId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(notificationId, userId);
    }
}

package com.opspilot.notification;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;

/**
 * Optional extension for channels that support structured retry classification and
 * delivery-scoped idempotency keys without breaking legacy NotificationChannel mocks.
 */
public interface DeliveryAwareNotificationChannel extends NotificationChannel {
    ChannelDeliveryResult deliverAttempt(
            NotificationDelivery delivery,
            NotificationPolicy policy,
            Object context) throws Exception;
}

package com.opspilot.notification;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import org.springframework.http.HttpStatusCode;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;

/**
 * Shared HTTP response/exception classification and safe idempotency key derivation
 * for external notification channels. Never embeds webhook URLs, secrets, or provider
 * response bodies in stored error messages or logs.
 */
final class ChannelDeliveryHelper {

    private ChannelDeliveryHelper() {
    }

    static ChannelDeliveryResult classifyHttpStatus(String channelName, HttpStatusCode statusCode) {
        if (statusCode.is2xxSuccessful()) {
            return ChannelDeliveryResult.ok();
        }
        int code = statusCode.value();
        if (code == 408 || code == 429 || statusCode.is5xxServerError()) {
            return ChannelDeliveryResult.retryableFailure(channelName + " returned HTTP " + code);
        }
        return ChannelDeliveryResult.permanentFailure(
                channelName + " returned non-retryable HTTP " + code);
    }

    static ChannelDeliveryResult classifyException(String channelName, Exception e) {
        if (e instanceof RestClientResponseException rcre) {
            return classifyHttpStatus(channelName, rcre.getStatusCode());
        }
        if (e instanceof ResourceAccessException) {
            return ChannelDeliveryResult.retryableFailure(
                    channelName + " transport timeout or connection error");
        }
        if (e instanceof IllegalArgumentException) {
            return ChannelDeliveryResult.permanentFailure(
                    channelName + " invalid endpoint configuration");
        }
        return ChannelDeliveryResult.retryableFailure(
                channelName + " delivery failed (" + e.getClass().getSimpleName() + ")");
    }

    static String idempotencyKey(NotificationDelivery delivery, NotificationPolicy policy) {
        if (delivery != null && delivery.getId() != null) {
            return "opspilot-delivery-" + delivery.getId();
        }
        if (delivery != null && delivery.getEventId() != null && !delivery.getEventId().isBlank()) {
            String policyPart = policy != null && policy.getId() != null ? String.valueOf(policy.getId()) : "0";
            return "opspilot-" + policyPart + "-" + delivery.getEventId();
        }
        return null;
    }
}

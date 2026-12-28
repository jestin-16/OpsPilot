package com.opspilot.notification;

import com.opspilot.security.credential.CredentialMasker;

/**
 * Outcome of a single notification delivery attempt with redacted diagnostics and
 * explicit retryability classification.
 */
public record ChannelDeliveryResult(boolean delivered, boolean retryable, String errorMessage) {
    private static final int MAX_ERROR_LENGTH = 500;

    public static ChannelDeliveryResult ok() {
        return new ChannelDeliveryResult(true, false, null);
    }

    public static ChannelDeliveryResult retryableFailure(String errorMessage) {
        return new ChannelDeliveryResult(false, true, sanitize(errorMessage, "Retryable delivery failure"));
    }

    public static ChannelDeliveryResult permanentFailure(String errorMessage) {
        return new ChannelDeliveryResult(false, false, sanitize(errorMessage, "Permanent delivery failure"));
    }

    public static String sanitize(String message, String fallback) {
        if (message == null || message.isBlank()) {
            return fallback;
        }
        String masked = CredentialMasker.mask(message).trim();
        if (masked.isEmpty()) {
            return fallback;
        }
        return masked.length() <= MAX_ERROR_LENGTH
                ? masked
                : masked.substring(0, MAX_ERROR_LENGTH - 3) + "...";
    }
}

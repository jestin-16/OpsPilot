package com.opspilot.util;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Base64;

/**
 * Encodes and validates opaque keyset cursors ordered by (created_at DESC, notification_id DESC).
 * Format before Base64URL encoding: v1|{i|g}|{ISO_LOCAL_DATE_TIME}|{notificationId}
 */
public final class NotificationCursor {

    private static final String VERSION = "v1";
    private static final int MAX_ENCODED_LENGTH = 128;
    private static final DateTimeFormatter FORMATTER = DateTimeFormatter.ISO_LOCAL_DATE_TIME;

    private NotificationCursor() {
    }

    public record Parsed(LocalDateTime createdAt, long notificationId, boolean grouped) {}

    public static String encode(LocalDateTime createdAt, long notificationId, boolean grouped) {
        if (createdAt == null || notificationId <= 0) {
            throw new IllegalArgumentException("Cannot encode invalid cursor position");
        }
        String mode = grouped ? "g" : "i";
        String raw = VERSION + "|" + mode + "|" + FORMATTER.format(createdAt) + "|" + notificationId;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    public static Parsed decode(String encoded, boolean expectedGrouped) {
        if (encoded == null || encoded.isBlank()) {
            return null;
        }
        String trimmed = encoded.trim();
        if (trimmed.length() > MAX_ENCODED_LENGTH || !trimmed.matches("[A-Za-z0-9_-]+")) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        final String decoded;
        try {
            decoded = new String(Base64.getUrlDecoder().decode(trimmed), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        String[] parts = decoded.split("\\|", -1);
        if (parts.length != 4 || !VERSION.equals(parts[0])) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        boolean grouped;
        if ("g".equals(parts[1])) {
            grouped = true;
        } else if ("i".equals(parts[1])) {
            grouped = false;
        } else {
            throw new IllegalArgumentException("Invalid cursor");
        }
        if (grouped != expectedGrouped) {
            throw new IllegalArgumentException("Cursor mode does not match groupByIncident parameter");
        }
        final LocalDateTime createdAt;
        try {
            createdAt = LocalDateTime.parse(parts[2], FORMATTER);
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        final long notificationId;
        try {
            notificationId = Long.parseLong(parts[3]);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        if (notificationId <= 0) {
            throw new IllegalArgumentException("Invalid cursor");
        }
        return new Parsed(createdAt, notificationId, grouped);
    }
}

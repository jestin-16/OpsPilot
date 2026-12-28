package com.opspilot.util;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;

class NotificationCursorTest {

    @Test
    void roundTripsMicrosecondTimestampsAndMode() {
        LocalDateTime ts = LocalDateTime.of(2026, 12, 28, 11, 45, 1, 123456000);
        String ungrouped = NotificationCursor.encode(ts, 42L, false);
        NotificationCursor.Parsed parsed = NotificationCursor.decode(ungrouped, false);
        assertNotNull(parsed);
        assertEquals(ts, parsed.createdAt());
        assertEquals(42L, parsed.notificationId());
        assertFalse(parsed.grouped());

        String grouped = NotificationCursor.encode(ts, 99L, true);
        NotificationCursor.Parsed parsedGrouped = NotificationCursor.decode(grouped, true);
        assertEquals(ts, parsedGrouped.createdAt());
        assertEquals(99L, parsedGrouped.notificationId());
        assertTrue(parsedGrouped.grouped());
    }

    @Test
    void rejectsMalformedWrongVersionWrongModeAndInvalidValues() {
        assertNull(NotificationCursor.decode(null, false));
        assertNull(NotificationCursor.decode("", false));

        LocalDateTime ts = LocalDateTime.of(2026, 12, 28, 12, 0, 0);
        String grouped = NotificationCursor.encode(ts, 10L, true);
        assertThrows(IllegalArgumentException.class, () -> NotificationCursor.decode(grouped, false));

        assertThrows(IllegalArgumentException.class, () -> NotificationCursor.decode("not!base64", false));
        assertThrows(IllegalArgumentException.class, () -> NotificationCursor.decode("a".repeat(200), false));

        for (String badRaw : new String[]{
                "v2|i|2026-12-28T12:00:00|10",
                "v1|x|2026-12-28T12:00:00|10",
                "v1|i|bad-date|10",
                "v1|i|2026-12-28T12:00:00|0",
                "v1|i|2026-12-28T12:00:00|-5",
                "v1|i|2026-12-28T12:00:00|abc",
                "v1|i|2026-12-28T12:00:00",
        }) {
            String enc = Base64.getUrlEncoder().withoutPadding().encodeToString(badRaw.getBytes(StandardCharsets.UTF_8));
            assertThrows(IllegalArgumentException.class, () -> NotificationCursor.decode(enc, false), badRaw);
        }
    }
}

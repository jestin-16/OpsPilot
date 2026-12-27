package com.opspilot.controller;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class MetricsIngestControllerTest {

    @Test
    void sanitizeServiceStripsInvalidCharsAndCapsLength() {
        assertEquals("unknown", MetricsIngestController.sanitizeService(null));
        assertEquals("unknown", MetricsIngestController.sanitizeService("   "));
        assertEquals("checkout_api.v1-prod", MetricsIngestController.sanitizeService("checkout api.v1-prod"));
        String longName = "a".repeat(120);
        assertEquals(64, MetricsIngestController.sanitizeService(longName).length());
    }
}

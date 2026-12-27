package com.opspilot.logwatcher.service;

import com.opspilot.logwatcher.model.ParsedLogLine;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PodLogBufferManagerTest {

    @Test
    void evictsOldestPodBufferWhenMaxPodsExceededAndCleansOnRemove() {
        PodLogBufferManager manager = new PodLogBufferManager(10, 2);
        ParsedLogLine line = new ParsedLogLine();
        line.setTimestamp(Instant.now().toString());
        line.setLevel("INFO");
        line.setContainer("app");
        line.setMessage("hello");

        manager.appendLog("default", "pod-a", line);
        manager.appendLog("default", "pod-b", line);
        manager.appendLog("default", "pod-c", line);

        assertEquals(2, manager.getAllBuffers().size());
        assertEquals(0, manager.getBufferSize("default", "pod-a"));
        assertEquals(1, manager.getBufferSize("default", "pod-b"));
        assertEquals(1, manager.getBufferSize("default", "pod-c"));

        manager.removePod("default", "pod-b");
        assertEquals(1, manager.getAllBuffers().size());
        manager.clearAll();
        assertTrue(manager.getAllBuffers().isEmpty());
    }
}

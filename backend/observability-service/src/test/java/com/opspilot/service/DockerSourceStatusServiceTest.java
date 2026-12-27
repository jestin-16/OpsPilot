package com.opspilot.service;

import com.opspilot.repository.DockerLogSourceRepository;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class DockerSourceStatusServiceTest {

    @Test
    void sweepStalePrunesExpiredTrackedEntries() {
        DockerLogSourceRepository repo = mock(DockerLogSourceRepository.class);
        DockerSourceStatusService service = new DockerSourceStatusService(repo, Duration.ofMillis(1));
        UUID id = UUID.randomUUID();

        service.touch(id);
        assertEquals(1, service.trackedSources());

        try {
            Thread.sleep(10);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        service.sweepStale();
        assertEquals(0, service.trackedSources());
        verify(repo).markStale(any());
    }
}

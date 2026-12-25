package com.opspilot.scheduler;

import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.service.FieldMappingService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

class GenericPollingSchedulerTest {

    @Test
    void executePoll_rejectsPrivateAndMetadataUrls() {
        GenericPollingScheduler scheduler = new GenericPollingScheduler();
        LogSourceEntity source = new LogSourceEntity();
        source.setSourceId(1L);
        source.setAuthMethod("NONE");

        source.setPollEndpointUrl("http://127.0.0.1:8082/actuator/env");
        assertThrows(IllegalArgumentException.class, () -> scheduler.executePoll(source));

        source.setPollEndpointUrl("http://169.254.169.254/latest/meta-data/");
        assertThrows(IllegalArgumentException.class, () -> scheduler.executePoll(source));
    }

    @Test
    void pollLogSources_skipsUnscopedOrBlankUrlAndIsolatesFailures() {
        GenericPollingScheduler scheduler = new GenericPollingScheduler();
        LogSourceRepository sourceRepo = mock(LogSourceRepository.class);
        LogRepository logRepo = mock(LogRepository.class);
        FieldMappingService mapping = mock(FieldMappingService.class);
        ReflectionTestUtils.setField(scheduler, "logSourceRepository", sourceRepo);
        ReflectionTestUtils.setField(scheduler, "logRepository", logRepo);
        ReflectionTestUtils.setField(scheduler, "fieldMappingService", mapping);

        LogSourceEntity unscoped = new LogSourceEntity();
        unscoped.setSourceId(1L);
        unscoped.setPollEndpointUrl("http://127.0.0.1:8082/logs");

        Project proj = new Project();
        proj.setId(5L);
        LogSourceEntity ssrf = new LogSourceEntity();
        ssrf.setSourceId(2L);
        ssrf.setProject(proj);
        ssrf.setAuthMethod("NONE");
        ssrf.setPollEndpointUrl("http://127.0.0.1:8082/logs");

        when(sourceRepo.findByIngestionModeAndIsActiveTrue("POLL")).thenReturn(List.of(unscoped, ssrf));

        scheduler.pollLogSources();

        verifyNoInteractions(logRepo, mapping);
        verify(sourceRepo, never()).save(any());
    }
}

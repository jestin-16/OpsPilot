package com.opspilot.controller;

import com.opspilot.entity.LogEntity;
import com.opspilot.entity.LogSourceEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.repository.LogRepository;
import com.opspilot.repository.LogSourceRepository;
import com.opspilot.repository.ProjectRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class LogSourceControllerTest {

    private LogSourceRepository logSourceRepository;
    private ProjectRepository projectRepository;
    private LogRepository logRepository;
    private LogSourceController controller;
    private User owner;
    private Project project;

    @BeforeEach
    void setUp() {
        logSourceRepository = mock(LogSourceRepository.class);
        projectRepository = mock(ProjectRepository.class);
        logRepository = mock(LogRepository.class);
        controller = new LogSourceController();
        ReflectionTestUtils.setField(controller, "logSourceRepository", logSourceRepository);
        ReflectionTestUtils.setField(controller, "projectRepository", projectRepository);
        ReflectionTestUtils.setField(controller, "logRepository", logRepository);

        owner = new User();
        owner.setId(10L);
        owner.setRoles(Set.of());
        project = new Project();
        project.setId(7L);
        project.setOwner(owner);
        when(projectRepository.findById(7L)).thenReturn(Optional.of(project));
    }

    @Test
    void getLogSourceStatus_scopesLookupToSourceProject() {
        LogSourceEntity source = new LogSourceEntity();
        source.setSourceId(3L);
        source.setSourceName("shared-api");
        source.setProject(project);
        when(logSourceRepository.findById(3L)).thenReturn(Optional.of(source));

        LogEntity row = new LogEntity();
        row.setTimestamp(LocalDateTime.of(2026, 12, 24, 10, 0));
        when(logRepository.findFirstByProject_IdAndSourceServiceOrderByTimestampDesc(7L, "shared-api"))
                .thenReturn(Optional.of(row));

        ResponseEntity<?> resp = controller.getLogSourceStatus(3L, owner);
        assertEquals(200, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals(Boolean.TRUE, body.get("hasReceivedFirstEvent"));
        verify(logRepository, never()).findFirstBySourceServiceOrderByTimestampDesc(anyString());
        verify(logRepository).findFirstByProject_IdAndSourceServiceOrderByTimestampDesc(7L, "shared-api");
    }

    @Test
    void createLogSource_rejectsPrivatePollUrlAndMissingSourceReturns404() {
        LogSourceEntity poll = new LogSourceEntity();
        poll.setSourceName("bad-poll");
        poll.setIngestionMode("POLL");
        poll.setPollEndpointUrl("http://127.0.0.1:9000/logs");
        assertThrows(IllegalArgumentException.class, () -> controller.createLogSource(7L, poll, owner));

        when(logSourceRepository.findById(999L)).thenReturn(Optional.empty());
        assertThrows(ResourceNotFoundException.class, () -> controller.getLogSourceStatus(999L, owner));
    }
}

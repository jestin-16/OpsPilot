package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.opspilot.entity.Incident;
import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.ProjectRepository;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MetricDetectorTest {
    private final ArrayNode series = new ObjectMapper().createArrayNode();

    private void add(String project, String signal, int count, double baseline, double... last) {
        var row = series.addObject();
        row.putObject("metric").put("project",project).put("signal",signal);
        var values = row.putArray("values");
        for (int i=0; i<count; i++) values.addArray().add(i*60).add(baseline);
        for (int i=0; i<last.length; i++) values.addArray().add(3360+i*60).add(last[i]);
    }

    @Test
    void skipsSparseStaleUnscopedAndSingleSpikes() {
        add("5","memory",5,10,90,90,90,90,90);
        add("5","errors",50,0,0,0,0,0,90);
        add("5","cpu",50,20,90,90,90,90);
        add("","memory",50,10,90,90,90,90,90);
        assertTrue(MetricDetector.detect(series,3600).isEmpty());
    }

    @Test
    void detectsSustainedSpikesAndRisingCapacity() {
        add("5","latency",50,140,150,160,500,600,540);
        add("6","memory",50,78,77,79,81,83,85);
        add("7","errors",50,0,0,0,3,4,5);
        var findings = MetricDetector.detect(series,3600);
        assertEquals(3,findings.size());
        assertEquals(6L,findings.get(1).project());
        assertTrue(findings.get(1).detail().contains("ten minutes"));
    }

    @Test
    void linksTheNoticeAndSuppressesRepeatIncidents() {
        var db = mock(JdbcTemplate.class);
        var projects = mock(ProjectRepository.class);
        var incidents = mock(IncidentRepository.class);
        var analysis = mock(ErrorNotificationAiService.class);
        var recorder = new AnomalyRecorder(db,projects,incidents,analysis);
        var project = new Project();
        project.setId(5L);
        project.setProjectName("Store");
        when(db.queryForList(anyString(),eq(Long.class),eq(5L))).thenReturn(List.of(5L));
        when(projects.findById(5L)).thenReturn(Optional.of(project));
        when(incidents.findActiveCorrelationIncidents(anyString(),eq(5L),anyList()))
                .thenReturn(List.of()).thenReturn(List.of(new Incident()));
        when(incidents.save(any(Incident.class))).thenAnswer(call -> {
            Incident i = call.getArgument(0);
            i.setId(18L);
            return i;
        });
        recorder.record(5L,List.of("CPU high"));
        recorder.record(5L,List.of("CPU high"));
        verify(incidents).save(any(Incident.class));
        verify(analysis).enrichAndSaveNotification(argThat((NotificationEntity n) ->
                n.getIncidentId()==18L && n.getProjectId()==5L),eq("Store"),eq("Prometheus"),eq("CPU high"));
    }
}

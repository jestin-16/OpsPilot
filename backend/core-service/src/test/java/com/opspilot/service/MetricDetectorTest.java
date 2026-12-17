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
        row.putObject("metric").put("project", project).put("signal", signal);
        var values = row.putArray("values");
        for (int i = 0; i < count; i++) values.addArray().add(i * 60).add(baseline);
        for (int i = 0; i < last.length; i++) values.addArray().add(3360 + i * 60).add(last[i]);
    }

    private void addRaw(String project, String signal, double[] timestamps, double[] points) {
        var row = series.addObject();
        row.putObject("metric").put("project", project).put("signal", signal);
        var values = row.putArray("values");
        for (int i = 0; i < timestamps.length; i++) {
            values.addArray().add(timestamps[i]).add(points[i]);
        }
    }

    @Test
    void skipsSparseStaleUnscopedAndSingleSpikes() {
        add("5", "memory", 5, 10, 90, 90, 90, 90, 90);
        add("5", "errors", 50, 0, 0, 0, 0, 0, 90);
        add("5", "cpu", 50, 20, 90, 90, 90, 90);
        add("", "memory", 50, 10, 90, 90, 90, 90, 90);
        assertTrue(MetricDetector.detect(series, 3600).isEmpty());
    }

    @Test
    void detectsSustainedSpikesAndRisingCapacity() {
        add("5", "latency", 50, 140, 150, 160, 500, 600, 540);
        add("6", "memory", 50, 78, 77, 79, 81, 83, 85);
        add("7", "errors", 50, 0, 0, 0, 3, 4, 5);
        var findings = MetricDetector.detect(series, 3600);
        assertEquals(3, findings.size());
        assertEquals(MetricDetector.Condition.SPIKE, findings.get(0).condition());
        assertEquals(6L, findings.get(1).project());
        assertEquals(MetricDetector.Condition.FORECAST, findings.get(1).condition());
        assertTrue(findings.get(1).detail().contains("ten minutes"));
        assertEquals(MetricDetector.Condition.SPIKE, findings.get(2).condition());
    }

    @Test
    void validatesForecastAndConditionsAcrossAllFiveMetrics() {
        add("1", "cpu", 50, 78, 77, 79, 81, 83, 85);
        add("2", "memory", 50, 70, 90, 91, 92, 93, 94);
        add("3", "egress", 50, 75, 76, 78, 80, 82, 84);
        add("4", "errors", 50, 0, 0, 0, 3, 4, 5);
        add("5", "latency", 50, 100, 110, 120, 260, 270, 280);
        // Non-capacity metrics do not emit capacity forecasts or sustained >=90% alarms when within baseline delta.
        add("6", "errors", 50, 89, 90, 90, 90, 90, 90);
        add("7", "latency", 50, 75, 76, 78, 80, 82, 84);

        var findings = MetricDetector.detect(series, 3600);
        assertEquals(5, findings.size());
        assertEquals(new MetricDetector.Finding(1L, "cpu", MetricDetector.Condition.FORECAST, findings.get(0).detail()), findings.get(0));
        assertEquals(new MetricDetector.Finding(2L, "memory", MetricDetector.Condition.SUSTAINED, findings.get(1).detail()), findings.get(1));
        assertEquals(new MetricDetector.Finding(3L, "egress", MetricDetector.Condition.FORECAST, findings.get(2).detail()), findings.get(2));
        assertEquals(new MetricDetector.Finding(4L, "errors", MetricDetector.Condition.SPIKE, findings.get(3).detail()), findings.get(3));
        assertEquals(new MetricDetector.Finding(5L, "latency", MetricDetector.Condition.SPIKE, findings.get(4).detail()), findings.get(4));
        assertTrue(findings.get(4).detail().contains(" ms "));
    }

    @Test
    void suppressesNoisyFlatAndSlowRisingFalseAlarms() {
        // Noisy baseline (mean 50, std 10 -> threshold 80) with oscillating recent values below threshold.
        double[] noisyTs = new double[55];
        double[] noisyVal = new double[55];
        for (int i = 0; i < 50; i++) {
            noisyTs[i] = i * 60;
            noisyVal[i] = (i % 2 == 0) ? 40 : 60;
        }
        double[] recentNoisy = {55, 70, 60, 75, 65};
        for (int i = 0; i < 5; i++) {
            noisyTs[50 + i] = 3360 + i * 60;
            noisyVal[50 + i] = recentNoisy[i];
        }
        addRaw("1", "cpu", noisyTs, noisyVal);

        // Flat high capacity (< 90%, zero slope).
        add("2", "cpu", 50, 78, 85, 85, 85, 85, 85);
        // Non-monotonic noisy rising series (dips at 3480).
        add("3", "memory", 50, 78, 77, 82, 80, 83, 85);
        // Slow rise that stays below 95% over the 10-minute horizon.
        add("4", "egress", 50, 75, 76, 76.5, 77, 77.5, 78);
        // Rising but still below the 75% forecast floor.
        add("5", "cpu", 50, 70, 60, 64, 68, 72, 74);

        assertTrue(MetricDetector.detect(series, 3600).isEmpty());
    }

    @Test
    void requiresDistinctMinuteAlignedObservationsAndHandlesGapsAndDuplicates() {
        // 1) Recent window has a gap at 3480 replaced by an off-minute sample at 3510.
        double[] gapRecentTs = new double[55];
        double[] gapRecentVal = new double[55];
        for (int i = 0; i < 50; i++) {
            gapRecentTs[i] = i * 60;
            gapRecentVal[i] = 78;
        }
        double[] badRecentTs = {3360, 3420, 3510, 3540, 3600};
        double[] riseVal = {77, 79, 81, 83, 85};
        for (int i = 0; i < 5; i++) {
            gapRecentTs[50 + i] = badRecentTs[i];
            gapRecentVal[50 + i] = riseVal[i];
        }
        addRaw("1", "cpu", gapRecentTs, gapRecentVal);

        // 2) Baseline has 50 points across only 10 distinct minute timestamps (duplicates).
        double[] dupBaseTs = new double[55];
        double[] dupBaseVal = new double[55];
        for (int i = 0; i < 50; i++) {
            dupBaseTs[i] = (i % 10) * 60;
            dupBaseVal[i] = 78;
        }
        for (int i = 0; i < 5; i++) {
            dupBaseTs[50 + i] = 3360 + i * 60;
            dupBaseVal[50 + i] = riseVal[i];
        }
        addRaw("2", "memory", dupBaseTs, dupBaseVal);

        // 3) Baseline has 45 off-minute points (10s spacing).
        double[] subMinTs = new double[50];
        double[] subMinVal = new double[50];
        for (int i = 0; i < 45; i++) {
            subMinTs[i] = 2400 + i * 10;
            subMinVal[i] = 78;
        }
        for (int i = 0; i < 5; i++) {
            subMinTs[45 + i] = 3360 + i * 60;
            subMinVal[45 + i] = riseVal[i];
        }
        addRaw("3", "egress", subMinTs, subMinVal);

        // 4) Fractional timestamp in recent window is rejected.
        double[] fracTs = new double[55];
        double[] fracVal = new double[55];
        for (int i = 0; i < 50; i++) {
            fracTs[i] = i * 60;
            fracVal[i] = 78;
        }
        for (int i = 0; i < 5; i++) {
            fracTs[50 + i] = (i == 3) ? 3540.5 : 3360 + i * 60;
            fracVal[50 + i] = riseVal[i];
        }
        addRaw("4", "cpu", fracTs, fracVal);

        // 5) Valid 45 distinct baseline minutes + duplicates + 5 distinct recent minutes + duplicate detects once.
        double[] validDupTs = new double[62];
        double[] validDupVal = new double[62];
        for (int i = 0; i < 45; i++) {
            validDupTs[i] = i * 60;
            validDupVal[i] = 78;
        }
        for (int i = 0; i < 10; i++) {
            validDupTs[45 + i] = i * 60;
            validDupVal[45 + i] = 78;
        }
        for (int i = 0; i < 5; i++) {
            validDupTs[55 + i] = 3360 + i * 60;
            validDupVal[55 + i] = riseVal[i];
        }
        validDupTs[60] = 3600;
        validDupVal[60] = 85;
        validDupTs[61] = 3540;
        validDupVal[61] = 83;
        addRaw("5", "cpu", validDupTs, validDupVal);

        var findings = MetricDetector.detect(series, 3600);
        assertEquals(1, findings.size());
        assertEquals(5L, findings.get(0).project());
        assertEquals(MetricDetector.Condition.FORECAST, findings.get(0).condition());
    }

    @Test
    void linksTheNoticeAndSuppressesRepeatIncidents() {
        var db = mock(JdbcTemplate.class);
        var projects = mock(ProjectRepository.class);
        var incidents = mock(IncidentRepository.class);
        var analysis = mock(ErrorNotificationAiService.class);
        var recorder = new AnomalyRecorder(db, projects, incidents, analysis);
        var project = new Project();
        project.setId(5L);
        project.setProjectName("Store");
        when(db.queryForList(anyString(), eq(Long.class), eq(5L))).thenReturn(List.of(5L));
        when(projects.findById(5L)).thenReturn(Optional.of(project));
        var existing = new Incident();
        existing.setId(18L);
        existing.setProject(project);
        existing.setStatus("OPEN");
        existing.setAlertCount(1);
        existing.setDescription("CPU is 45.0% versus a 10.0% baseline. Sustained deviation above the baseline.");
        when(incidents.findActiveCorrelationIncidents(anyString(), eq(5L), anyList()))
                .thenReturn(List.of()).thenReturn(List.of(existing));
        when(incidents.save(any(Incident.class))).thenAnswer(call -> {
            Incident i = call.getArgument(0);
            i.setId(18L);
            return i;
        });

        var finding = new MetricDetector.Finding(5L, "cpu", MetricDetector.Condition.SPIKE,
                "CPU is 45.0% versus a 10.0% baseline. Sustained deviation above the baseline.");
        recorder.record(5L, List.of(finding));
        recorder.record(5L, List.of(finding));

        verify(incidents, times(1)).save(any(Incident.class));
        verify(db, times(1)).update(contains("INSERT INTO incident_anomaly_signals"),
                eq(18L), eq(5L), eq("cpu"), eq("spike"), any());
        verify(analysis, times(1)).enrichAndSaveNotification(argThat((NotificationEntity n) ->
                n.getIncidentId() == 18L && n.getProjectId() == 5L), eq("Store"), eq("Prometheus"),
                eq(finding.detail()));
    }

    @Test
    void inspectsProjectSignalsWithLearnedBaselinesAndSaturationEta() {
        add("8", "memory", 50, 70.0, 76.0, 78.0, 80.0, 82.0, 84.0);
        add("8", "cpu", 50, 25.0, 24.0, 25.0, 25.0, 26.0, 25.0);
        add("9", "cpu", 50, 95.0, 96.0, 96.0, 96.0, 96.0, 96.0);

        var snapshots = MetricDetector.inspect(series, 3600, 8L);
        assertEquals(2, snapshots.size());
        var mem = snapshots.get(0);
        assertEquals("memory", mem.signal());
        assertEquals(84.0, mem.current());
        assertEquals(70.0, mem.baselineMean());
        assertEquals(80.0, mem.threshold());
        assertEquals(2.0, mem.slopePerMin());
        assertEquals(5.5, mem.etaToSaturationMinutes());
        assertEquals(MetricDetector.Condition.FORECAST, mem.activeCondition());

        var cpu = snapshots.get(1);
        assertEquals("cpu", cpu.signal());
        assertNull(cpu.activeCondition());
        assertNull(cpu.etaToSaturationMinutes());
    }
}
